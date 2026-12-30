#[cfg(not(target_os = "android"))]
use keyring::{Entry, Error as KeyringError};
use reqwest::{header, Client, Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::State;
use url::Url;

const DEFAULT_API_BASE_URL: &str = "https://moviex.elementalhost.eu";
const API_CONFIG_FILE: &str = "api-config.json";
const SESSION_SERVICE: &str = "eu.elementalhost.moviex.connect";
const SESSION_ACCOUNT: &str = "native-session";
const SESSION_COOKIE: &str = "moviex.sid";

#[cfg(target_os = "android")]
static ANDROID_SESSION: std::sync::OnceLock<Mutex<Option<String>>> = std::sync::OnceLock::new();

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum DeviceProfile {
    Desktop,
    PhoneTablet,
    Tv,
    StreamingDevice,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppConfig {
    base_url: Option<String>,
    device_profile: Option<DeviceProfile>,
}

pub(crate) struct ApiState {
    client: Client,
    base_url: Mutex<String>,
    config: Mutex<AppConfig>,
    config_path: PathBuf,
}

impl ApiState {
    pub(crate) fn new(config_directory: PathBuf) -> Result<Self, String> {
        let config_path = config_directory.join(API_CONFIG_FILE);
        let config = match std::fs::read_to_string(&config_path) {
            Ok(contents) => serde_json::from_str::<AppConfig>(&contents)
                .map_err(|error| format!("Az API-beállítás fájlja hibás: {error}"))?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => AppConfig::default(),
            Err(error) => {
                return Err(format!("Az API-beállítás fájlja nem olvasható: {error}"));
            }
        };
        let environment_url = match std::env::var("MOVIEX_API_BASE_URL") {
            Ok(value) if !value.trim().is_empty() => Some(value),
            Ok(_) | Err(std::env::VarError::NotPresent) => None,
            Err(std::env::VarError::NotUnicode(_)) => {
                return Err(
                    "A MOVIEX_API_BASE_URL környezeti változó nem érvényes szöveg.".to_owned(),
                );
            }
        };
        let configured_url = match environment_url {
            Some(value) => value,
            None => config
                .base_url
                .clone()
                .unwrap_or_else(|| DEFAULT_API_BASE_URL.to_owned()),
        };
        let base_url = normalize_api_base_url(&configured_url)?;
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(concat!("MovieX-Connect/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|error| format!("Az API-kliens nem indítható el: {error}"))?;
        Ok(Self {
            client,
            base_url: Mutex::new(base_url),
            config: Mutex::new(config),
            config_path,
        })
    }

    fn base_url(&self) -> Result<String, String> {
        self.base_url
            .lock()
            .map(|value| value.clone())
            .map_err(|_| "Az API-beállítások nem olvashatók.".to_owned())
    }

    fn persist_config(&self, updated: AppConfig) -> Result<(), String> {
        let contents = serde_json::to_vec_pretty(&updated)
            .map_err(|error| format!("Az alkalmazásbeállítás nem kódolható: {error}"))?;
        if let Some(directory) = self.config_path.parent() {
            std::fs::create_dir_all(directory)
                .map_err(|error| format!("A beállítások mappája nem hozható létre: {error}"))?;
        }
        std::fs::write(&self.config_path, contents)
            .map_err(|error| format!("Az alkalmazásbeállítás nem menthető: {error}"))?;
        *self
            .config
            .lock()
            .map_err(|_| "Az alkalmazásbeállítás nem módosítható.".to_owned())? = updated;
        Ok(())
    }
}

fn normalize_api_base_url(value: &str) -> Result<String, String> {
    let trimmed = value.trim().trim_end_matches('/');
    let url = Url::parse(trimmed).map_err(|_| "Adj meg érvényes API-alapcímet.".to_owned())?;
    let local_http = url.scheme() == "http"
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if url.scheme() != "https" && !local_http {
        return Err(
            "Az API-cím HTTPS-t használjon; HTTP csak helyi fejlesztői szerveren engedélyezett."
                .to_owned(),
        );
    }
    if url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Az API-alapcím csak protokollt, hostot és opcionális útvonalat tartalmazhat."
                .to_owned(),
        );
    }
    Ok(trimmed.to_owned())
}

#[cfg(not(target_os = "android"))]
fn session_entry() -> Result<Entry, String> {
    Entry::new(SESSION_SERVICE, SESSION_ACCOUNT)
        .map_err(|error| format!("A rendszer hitelesítési tárhelye nem érhető el: {error}"))
}

#[cfg(target_os = "android")]
fn android_session() -> &'static Mutex<Option<String>> {
    ANDROID_SESSION.get_or_init(|| Mutex::new(None))
}

fn read_session() -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        return android_session()
            .lock()
            .map(|token| token.clone())
            .map_err(|_| "A munkamenet nem olvasható.".to_owned());
    }
    #[cfg(not(target_os = "android"))]
    {
        match session_entry()?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(KeyringError::NoEntry) => Ok(None),
            Err(error) => Err(format!("A mentett munkamenet nem olvasható: {error}")),
        }
    }
}

fn save_session(token: &str) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        *android_session()
            .lock()
            .map_err(|_| "A munkamenet nem menthető.".to_owned())? = Some(token.to_owned());
        return Ok(());
    }
    #[cfg(not(target_os = "android"))]
    {
        session_entry()?.set_password(token).map_err(|error| {
            format!("A munkamenet nem menthető a rendszer biztonságos tárhelyére: {error}")
        })
    }
}

fn clear_session() -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        *android_session()
            .lock()
            .map_err(|_| "A munkamenet nem törölhető.".to_owned())? = None;
        return Ok(());
    }
    #[cfg(not(target_os = "android"))]
    {
        match session_entry()?.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(format!("A mentett munkamenet nem törölhető: {error}")),
        }
    }
}

#[tauri::command]
pub(crate) fn api_get_session_storage() -> &'static str {
    if cfg!(target_os = "android") {
        "memory"
    } else {
        "system_credential_vault"
    }
}

fn session_cookie(headers: &header::HeaderMap) -> Option<String> {
    headers
        .get_all(header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .find_map(|value| {
            let cookie = value.strip_prefix(&format!("{SESSION_COOKIE}="))?;
            let token = cookie.split(';').next()?.trim();
            (token.len() == 43
                && token
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'))
            .then(|| token.to_owned())
        })
}

async fn request_json(
    state: &ApiState,
    method: Method,
    route: &str,
    body: Option<Value>,
    token: Option<&str>,
) -> Result<(Value, Option<String>), String> {
    let route_path = route.split('?').next().unwrap_or(route);
    if !route_path.starts_with("/api/")
        || route_path
            .split('/')
            .any(|segment| segment == "." || segment == "..")
    {
        return Err("Az API-útvonal érvénytelen.".to_owned());
    }
    let base_url = state.base_url()?;
    let url = format!("{base_url}{route}");
    let retryable = method == Method::GET;
    let mut last_error = None;

    for attempt in 0..if retryable { 3 } else { 1 } {
        let mut request = state.client.request(method.clone(), &url);
        if let Some(token) = token {
            request = request.header(header::COOKIE, format!("{SESSION_COOKIE}={token}"));
        }
        if let Some(body) = body.as_ref() {
            request = request.json(body);
        }

        match request.send().await {
            Ok(response) => {
                let status = response.status();
                let refreshed_token = session_cookie(response.headers());
                let response_text = response
                    .text()
                    .await
                    .map_err(|error| format!("Az API-válasz nem olvasható: {error}"))?;
                let payload = if response_text.is_empty() {
                    Value::Null
                } else {
                    match serde_json::from_str::<Value>(&response_text) {
                        Ok(payload) => payload,
                        Err(error) if status.is_success() => {
                            return Err(format!(
                                "Az API érvénytelen JSON-választ küldött: {error}"
                            ));
                        }
                        Err(_) => Value::Null,
                    }
                };
                if status.is_success() {
                    return Ok((payload, refreshed_token));
                }
                let message = payload
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("A szerver nem fogadta el a kérést.");
                let error = format!("HTTP {}: {message}", status.as_u16());
                if retryable && is_transient_status(status) && attempt < 2 {
                    last_error = Some(error);
                } else {
                    return Err(error);
                }
            }
            Err(error) if retryable && attempt < 2 => {
                last_error = Some(format!("A MovieX API nem érhető el: {error}"));
            }
            Err(error) => return Err(format!("A MovieX API nem érhető el: {error}")),
        }

        tokio::time::sleep(Duration::from_millis(250_u64 << attempt)).await;
    }

    Err(last_error.unwrap_or_else(|| "A MovieX API-kérés sikertelen.".to_owned()))
}

fn is_transient_status(status: StatusCode) -> bool {
    status == StatusCode::REQUEST_TIMEOUT
        || status == StatusCode::TOO_MANY_REQUESTS
        || status.is_server_error()
}

fn is_uuid_v4(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && [8, 13, 18, 23].iter().all(|index| bytes[*index] == b'-')
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| [8, 13, 18, 23].contains(&index) || byte.is_ascii_hexdigit())
        && bytes[14] == b'4'
        && matches!(bytes[19].to_ascii_lowercase(), b'8' | b'9' | b'a' | b'b')
}

fn validate_stream_response(state: &ApiState, payload: &Value) -> Result<(), String> {
    let stream_id = payload
        .get("streamId")
        .and_then(Value::as_str)
        .ok_or_else(|| "A signaling szerver nem adott stream-azonosítót.".to_owned())?;
    let token = payload
        .get("signalingToken")
        .and_then(Value::as_str)
        .ok_or_else(|| "A signaling szerver nem adott belépési tokent.".to_owned())?;
    let expires_at = payload
        .get("tokenExpiresAt")
        .and_then(Value::as_u64)
        .ok_or_else(|| "A signaling szerver nem adott lejárati időt.".to_owned())?;
    if !is_uuid_v4(stream_id)
        || token.len() != 43
        || !token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err("A signaling szerver érvénytelen belépési adatokat küldött.".to_owned());
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("A rendszeridő nem olvasható: {error}"))?
        .as_millis() as u64;
    if expires_at <= now || expires_at > now.saturating_add(60_000) {
        return Err("A signaling belépési token lejárt vagy túl sokáig érvényes.".to_owned());
    }

    let api_url = Url::parse(&state.base_url()?)
        .map_err(|error| format!("Az API-alapcím nem érvényes: {error}"))?;
    let signaling_url = payload
        .get("signalingUrl")
        .and_then(Value::as_str)
        .and_then(|value| Url::parse(value).ok())
        .ok_or_else(|| "A signaling szerver címe érvénytelen.".to_owned())?;
    let expected_scheme = if api_url.scheme() == "https" {
        "wss"
    } else {
        "ws"
    };
    if signaling_url.scheme() != expected_scheme
        || signaling_url.host_str() != api_url.host_str()
        || signaling_url.port_or_known_default() != api_url.port_or_known_default()
        || signaling_url.path() != "/ws/signaling"
        || !signaling_url.username().is_empty()
        || signaling_url.password().is_some()
        || signaling_url.query().is_some()
        || signaling_url.fragment().is_some()
    {
        return Err("A signaling cím nem egyezik a beállított MovieX API-val.".to_owned());
    }
    Ok(())
}

async fn authenticated_request(
    state: &ApiState,
    method: Method,
    route: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    let token = read_session()?.ok_or_else(|| "Jelentkezz be a folytatáshoz.".to_owned())?;
    let refresh = request_json(
        state,
        Method::POST,
        "/api/auth/refresh",
        Some(json!({})),
        Some(&token),
    )
    .await;
    let (_, refreshed_token) = match refresh {
        Ok(response) => response,
        Err(error) if error.starts_with("HTTP 401:") => {
            clear_session()?;
            return Err("A munkamenet lejárt. Jelentkezz be újra.".to_owned());
        }
        Err(error) => return Err(error),
    };
    let token = refreshed_token
        .ok_or_else(|| "A szerver nem frissítette a munkamenet-cookie-t.".to_owned())?;
    save_session(&token)?;
    request_json(state, method, route, body, Some(&token))
        .await
        .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) fn api_get_base_url(state: State<'_, ApiState>) -> Result<String, String> {
    state.base_url()
}

#[tauri::command]
pub(crate) fn api_set_base_url(
    state: State<'_, ApiState>,
    base_url: String,
) -> Result<String, String> {
    let normalized = normalize_api_base_url(&base_url)?;
    let mut config = state
        .config
        .lock()
        .map_err(|_| "Az alkalmazásbeállítás nem módosítható.".to_owned())?
        .clone();
    config.base_url = Some(normalized.clone());
    state.persist_config(config)?;
    *state
        .base_url
        .lock()
        .map_err(|_| "Az API-beállítások nem módosíthatók.".to_owned())? = normalized.clone();
    Ok(normalized)
}

#[tauri::command]
pub(crate) fn api_get_device_profile(
    state: State<'_, ApiState>,
) -> Result<Option<DeviceProfile>, String> {
    state
        .config
        .lock()
        .map(|config| config.device_profile)
        .map_err(|_| "Az eszközbeállítás nem olvasható.".to_owned())
}

#[tauri::command]
pub(crate) fn api_set_device_profile(
    state: State<'_, ApiState>,
    profile: DeviceProfile,
) -> Result<DeviceProfile, String> {
    let mut config = state
        .config
        .lock()
        .map_err(|_| "Az eszközbeállítás nem módosítható.".to_owned())?
        .clone();
    config.device_profile = Some(profile);
    state.persist_config(config)?;
    Ok(profile)
}

#[tauri::command]
pub(crate) async fn api_get_session(state: State<'_, ApiState>) -> Result<Value, String> {
    let Some(token) = read_session()? else {
        return Ok(json!({ "user": null }));
    };
    match request_json(
        &state,
        Method::POST,
        "/api/auth/refresh",
        Some(json!({})),
        Some(&token),
    )
    .await
    {
        Ok((payload, refreshed_token)) => {
            let refreshed_token = refreshed_token
                .ok_or_else(|| "A szerver nem frissítette a munkamenet-cookie-t.".to_owned())?;
            save_session(&refreshed_token)?;
            Ok(payload)
        }
        Err(error) if error.starts_with("HTTP 401:") => {
            clear_session()?;
            Ok(json!({ "user": null }))
        }
        Err(error) => Err(error),
    }
}

#[tauri::command]
pub(crate) async fn api_login(
    state: State<'_, ApiState>,
    email: String,
    password: String,
    turnstile_token: Option<String>,
) -> Result<Value, String> {
    if email.trim().is_empty() || password.is_empty() {
        return Err("Add meg az e-mail-címedet és a jelszavadat.".to_owned());
    }
    let (payload, token) = request_json(
        &state,
        Method::POST,
        "/api/auth/login",
        Some(json!({
            "email": email.trim(),
            "password": password,
            "turnstileToken": turnstile_token
        })),
        None,
    )
    .await?;
    let token = token.ok_or_else(|| {
        "A bejelentkezés sikerült, de a szerver nem adott munkamenet-cookie-t.".to_owned()
    })?;
    save_session(&token)?;
    Ok(payload)
}

#[tauri::command]
pub(crate) async fn api_get_public_config(state: State<'_, ApiState>) -> Result<Value, String> {
    request_json(&state, Method::GET, "/api/public-config", None, None)
        .await
        .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_logout(state: State<'_, ApiState>) -> Result<(), String> {
    let token = read_session()?;
    let response = match token.as_deref() {
        Some(token) => request_json(
            &state,
            Method::POST,
            "/api/auth/logout",
            Some(json!({})),
            Some(token),
        )
        .await
        .map(|_| ()),
        None => Ok(()),
    };
    clear_session()?;
    response
}

#[tauri::command]
pub(crate) async fn api_get_home(state: State<'_, ApiState>) -> Result<Value, String> {
    request_json(&state, Method::GET, "/api/home", None, None)
        .await
        .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_search(state: State<'_, ApiState>, query: String) -> Result<Value, String> {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("query", query.trim())
        .finish();
    request_json(
        &state,
        Method::GET,
        &format!("/api/search?{query}"),
        None,
        None,
    )
    .await
    .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_get_catalog(
    state: State<'_, ApiState>,
    media_type: String,
    page: u32,
) -> Result<Value, String> {
    if !matches!(media_type.as_str(), "movie" | "tv") || !(1..=500).contains(&page) {
        return Err("A katalógus típusa vagy oldalszáma érvénytelen.".to_owned());
    }
    request_json(
        &state,
        Method::GET,
        &format!("/api/catalog?type={media_type}&page={page}"),
        None,
        None,
    )
    .await
    .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_claim_tv(
    state: State<'_, ApiState>,
    code: String,
) -> Result<Value, String> {
    let code = code
        .chars()
        .filter(|character| !character.is_whitespace())
        .collect::<String>();
    if code.len() != 10 || !code.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Írd be a TV-n látható 10 karakteres párosítási kódot.".to_owned());
    }
    authenticated_request(
        &state,
        Method::POST,
        "/api/devices/pairing/claim",
        Some(json!({ "code": code.to_ascii_uppercase() })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_create_pairing(state: State<'_, ApiState>) -> Result<Value, String> {
    request_json(
        &state,
        Method::POST,
        "/api/devices/pairing",
        Some(json!({})),
        None,
    )
    .await
    .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_get_pairing_status(
    state: State<'_, ApiState>,
    poll_token: String,
) -> Result<Value, String> {
    if poll_token.len() != 43
        || !poll_token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err("Érvénytelen TV-párosítási azonosító.".to_owned());
    }
    let (payload, session) = request_json(
        &state,
        Method::GET,
        &format!("/api/devices/pairing/status/{poll_token}"),
        None,
        None,
    )
    .await?;
    match payload.get("status").and_then(Value::as_str) {
        Some("pending") => Ok(payload),
        Some("paired") => {
            let session = session.ok_or_else(|| {
                "A TV-párosítás sikerült, de a szerver nem adott munkamenetet.".to_owned()
            })?;
            save_session(&session)?;
            Ok(payload)
        }
        _ => Err("A szerver érvénytelen párosítási állapotot küldött.".to_owned()),
    }
}

#[tauri::command]
pub(crate) async fn api_create_room(
    state: State<'_, ApiState>,
    mode: String,
    media_type: Option<String>,
    tmdb_id: Option<u64>,
) -> Result<Value, String> {
    if !matches!(mode.as_str(), "watch-party" | "screen-share") {
        return Err("Érvénytelen szobatípus.".to_owned());
    }
    let media = match (media_type, tmdb_id) {
        (Some(media_type), Some(tmdb_id))
            if matches!(media_type.as_str(), "movie" | "tv") && tmdb_id > 0 =>
        {
            json!({ "mediaType": media_type, "tmdbId": tmdb_id })
        }
        (None, None) if mode == "screen-share" => Value::Null,
        _ => {
            return Err(
                "A watch partyhoz érvényes film- vagy sorozatazonosító szükséges.".to_owned(),
            )
        }
    };
    authenticated_request(
        &state,
        Method::POST,
        "/api/rooms",
        Some(json!({ "mode": mode, "media": media })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_join_room(
    state: State<'_, ApiState>,
    join_code: String,
) -> Result<Value, String> {
    let join_code = join_code.trim().to_ascii_uppercase();
    if join_code.len() != 8
        || !join_code
            .bytes()
            .all(|byte| b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ".contains(&byte))
    {
        return Err("Írd be a szobán látható 8 karakteres kódot.".to_owned());
    }
    authenticated_request(
        &state,
        Method::POST,
        "/api/rooms/join",
        Some(json!({ "joinCode": join_code })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_create_stream(
    state: State<'_, ApiState>,
    room_id: String,
    direction: String,
    kind: String,
    client_id: String,
) -> Result<Value, String> {
    if !is_uuid_v4(&room_id)
        || !is_uuid_v4(&client_id)
        || !matches!(direction.as_str(), "publish" | "subscribe")
        || !matches!(kind.as_str(), "screen" | "video")
    {
        return Err("Érvénytelen stream-beállítás.".to_owned());
    }
    let payload = authenticated_request(
        &state,
        Method::POST,
        &format!("/api/rooms/{room_id}/streams"),
        Some(json!({ "direction": direction, "kind": kind, "clientId": client_id })),
    )
    .await?;
    validate_stream_response(&state, &payload)?;
    Ok(payload)
}

#[tauri::command]
pub(crate) async fn api_close_stream(
    state: State<'_, ApiState>,
    stream_id: String,
) -> Result<(), String> {
    if !is_uuid_v4(&stream_id) {
        return Err("Érvénytelen stream-azonosító.".to_owned());
    }
    authenticated_request(
        &state,
        Method::DELETE,
        &format!("/api/streams/{stream_id}"),
        None,
    )
    .await
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::{
        is_uuid_v4, normalize_api_base_url, session_cookie, validate_stream_response, ApiState,
        AppConfig, DeviceProfile, SESSION_COOKIE,
    };
    use reqwest::header::{HeaderMap, HeaderValue, SET_COOKIE};
    use std::{
        path::PathBuf,
        sync::Mutex,
        time::{SystemTime, UNIX_EPOCH},
    };

    #[test]
    fn api_base_url_requires_https_except_for_loopback() {
        assert_eq!(
            normalize_api_base_url("https://api.example.test/").unwrap(),
            "https://api.example.test"
        );
        assert_eq!(
            normalize_api_base_url("http://localhost:3000").unwrap(),
            "http://localhost:3000"
        );
        assert!(normalize_api_base_url("http://api.example.test").is_err());
        assert!(normalize_api_base_url("https://user:pass@example.test").is_err());
        assert!(normalize_api_base_url("https://api.example.test?token=x").is_err());
    }

    #[test]
    fn only_valid_session_cookies_are_extracted() {
        let token = "A".repeat(43);
        let mut headers = HeaderMap::new();
        headers.append(
            SET_COOKIE,
            HeaderValue::from_str(&format!("{SESSION_COOKIE}={token}; Path=/; HttpOnly")).unwrap(),
        );
        assert_eq!(session_cookie(&headers), Some(token));

        headers.insert(
            SET_COOKIE,
            HeaderValue::from_static("moviex.sid=short; Path=/"),
        );
        assert_eq!(session_cookie(&headers), None);
    }

    #[test]
    fn device_profiles_round_trip_in_the_settings_format() {
        let config = super::AppConfig {
            base_url: Some("https://api.example.test".to_owned()),
            device_profile: Some(DeviceProfile::StreamingDevice),
        };
        let serialized = serde_json::to_string(&config).unwrap();
        assert!(serialized.contains("\"deviceProfile\":\"streaming_device\""));
        let parsed: super::AppConfig = serde_json::from_str(&serialized).unwrap();
        assert_eq!(parsed.device_profile, Some(DeviceProfile::StreamingDevice));
    }

    #[test]
    fn room_ids_must_be_uuid_v4_values() {
        assert!(is_uuid_v4("f47ac10b-58cc-4372-a567-0e02b2c3d479"));
        assert!(!is_uuid_v4("f47ac10b-58cc-1372-a567-0e02b2c3d479"));
        assert!(!is_uuid_v4("not-a-uuid"));
    }

    #[test]
    fn stream_signaling_must_be_short_lived_and_same_origin() {
        let state = ApiState {
            client: reqwest::Client::new(),
            base_url: Mutex::new("https://moviex.example.test".to_owned()),
            config: Mutex::new(AppConfig::default()),
            config_path: PathBuf::new(),
        };
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        let response = serde_json::json!({
            "streamId": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
            "signalingToken": "A".repeat(43),
            "tokenExpiresAt": now + 30_000,
            "signalingUrl": "wss://moviex.example.test/ws/signaling"
        });
        assert!(validate_stream_response(&state, &response).is_ok());

        let wrong_host = serde_json::json!({
            "streamId": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
            "signalingToken": "A".repeat(43),
            "tokenExpiresAt": now + 30_000,
            "signalingUrl": "wss://attacker.example.test/ws/signaling"
        });
        assert!(validate_stream_response(&state, &wrong_host).is_err());
    }
}
