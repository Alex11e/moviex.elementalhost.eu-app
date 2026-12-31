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
const TV_SESSION_COOKIE: &str = "moviex.tvsid";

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
            let cookie = value
                .strip_prefix(&format!("{SESSION_COOKIE}="))
                .or_else(|| value.strip_prefix(&format!("{TV_SESSION_COOKIE}=")))?;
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
pub(crate) async fn api_register(
    state: State<'_, ApiState>,
    email: String,
    password: String,
    turnstile_token: Option<String>,
) -> Result<Value, String> {
    if email.trim().is_empty() || !(12..=128).contains(&password.encode_utf16().count()) {
        return Err("Adj meg érvényes e-mail-címet és 12–128 karakteres jelszót.".to_owned());
    }
    let (payload, token) = request_json(
        &state,
        Method::POST,
        "/api/auth/register",
        Some(json!({
            "email": email.trim(),
            "password": password,
            "turnstileToken": turnstile_token
        })),
        None,
    )
    .await?;
    let token = token.ok_or_else(|| {
        "A regisztráció sikerült, de a szerver nem adott munkamenet-cookie-t.".to_owned()
    })?;
    save_session(&token)?;
    Ok(payload)
}

#[tauri::command]
pub(crate) async fn api_request_password_reset(
    state: State<'_, ApiState>,
    email: String,
    turnstile_token: Option<String>,
) -> Result<Value, String> {
    request_json(
        &state,
        Method::POST,
        "/api/auth/password-reset/request",
        Some(json!({
            "email": email.trim(),
            "turnstileToken": turnstile_token
        })),
        None,
    )
    .await
    .map(|(payload, _)| payload)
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
pub(crate) async fn api_search(
    state: State<'_, ApiState>,
    query: String,
    page: Option<u32>,
) -> Result<Value, String> {
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 80 {
        return Err("Adj meg egy legfeljebb 80 karakteres keresőkifejezést.".to_owned());
    }
    let page = page.unwrap_or(1);
    if !(1..=500).contains(&page) {
        return Err("A keresés oldalszáma érvénytelen.".to_owned());
    }
    let encoded = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("query", query)
        .append_pair("page", &page.to_string())
        .finish();
    request_json(
        &state,
        Method::GET,
        &format!("/api/search?{encoded}"),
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
pub(crate) async fn api_get_providers(
    state: State<'_, ApiState>,
    media_type: Option<String>,
) -> Result<Value, String> {
    let media_type = media_type.unwrap_or_else(|| "all".to_owned());
    if !matches!(media_type.as_str(), "all" | "movie" | "tv") {
        return Err("Érvénytelen szolgáltatói médiatípus.".to_owned());
    }
    request_json(
        &state,
        Method::GET,
        &format!("/api/providers?type={media_type}"),
        None,
        None,
    )
    .await
    .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_get_provider_titles(
    state: State<'_, ApiState>,
    provider_id: u64,
    media_type: Option<String>,
    page: Option<u32>,
) -> Result<Value, String> {
    if !(1..=1_000_000).contains(&provider_id) {
        return Err("Érvénytelen streaming-szolgáltató.".to_owned());
    }
    let media_type = media_type.unwrap_or_else(|| "all".to_owned());
    if !matches!(media_type.as_str(), "all" | "movie" | "tv") {
        return Err("Érvénytelen szolgáltatói médiatípus.".to_owned());
    }
    let page = page.unwrap_or(1);
    if !(1..=500).contains(&page) {
        return Err("A szolgáltatói katalógus oldalszáma érvénytelen.".to_owned());
    }
    request_json(
        &state,
        Method::GET,
        &format!("/api/providers/{provider_id}/titles?page={page}&type={media_type}"),
        None,
        None,
    )
    .await
    .map(|(payload, _)| payload)
}

fn local_player_video_id(raw_url: &str) -> Option<String> {
    let base = Url::parse("https://moviex.invalid").ok()?;
    let parsed = base.join(raw_url).ok()?;
    if parsed.host_str() != Some("moviex.invalid") || parsed.path() != "/player" {
        return None;
    }
    parsed
        .query_pairs()
        .find(|(key, _)| key == "v")
        .map(|(_, value)| value.into_owned())
        .filter(|value| is_uuid_v4(value))
}

fn resolve_media_url(base_url: &str, raw_url: &str) -> Result<String, String> {
    let base = Url::parse(base_url).map_err(|_| "Az API-alapcím nem érvényes.".to_owned())?;
    let resolved = base
        .join(raw_url.trim())
        .map_err(|_| "Érvénytelen videólink.".to_owned())?;
    let local_http = resolved.scheme() == "http"
        && matches!(
            resolved.host_str(),
            Some("localhost" | "127.0.0.1" | "[::1]")
        );
    if (resolved.scheme() != "https" && !local_http)
        || resolved.host_str().is_none()
        || !resolved.username().is_empty()
        || resolved.password().is_some()
    {
        return Err("A lejátszáshoz biztonságos HTTPS-link szükséges.".to_owned());
    }
    Ok(resolved.to_string())
}

fn validate_media_reference(media_type: &str, tmdb_id: u64) -> Result<(), String> {
    if !matches!(media_type, "movie" | "tv") || tmdb_id == 0 {
        return Err("Érvénytelen film- vagy sorozatazonosító.".to_owned());
    }
    Ok(())
}

fn validate_episode_reference(
    media_type: &str,
    season_number: Option<i64>,
    episode_number: Option<i64>,
) -> Result<(), String> {
    match (season_number, episode_number) {
        (None, None) => Ok(()),
        (Some(season), Some(episode))
            if media_type == "tv"
                && (0..=1000).contains(&season)
                && (1..=10000).contains(&episode) =>
        {
            Ok(())
        }
        _ => Err("Érvénytelen évad- vagy epizódszám.".to_owned()),
    }
}

#[tauri::command]
pub(crate) async fn api_get_details(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    request_json(
        &state,
        Method::GET,
        &format!("/api/details/{media_type}/{tmdb_id}"),
        None,
        None,
    )
    .await
    .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_get_season(
    state: State<'_, ApiState>,
    tmdb_id: u64,
    season_number: i64,
) -> Result<Value, String> {
    validate_media_reference("tv", tmdb_id)?;
    if !(0..=1000).contains(&season_number) {
        return Err("Érvénytelen évadszám.".to_owned());
    }
    request_json(
        &state,
        Method::GET,
        &format!("/api/details/tv/{tmdb_id}/seasons/{season_number}"),
        None,
        None,
    )
    .await
    .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_get_video_links(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
    season_number: Option<i64>,
    episode_number: Option<i64>,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    validate_episode_reference(&media_type, season_number, episode_number)?;
    let mut route = format!("/api/video-links/{media_type}/{tmdb_id}");
    if let (Some(season), Some(episode)) = (season_number, episode_number) {
        route.push_str(&format!("?seasonNumber={season}&episodeNumber={episode}"));
    } else if media_type == "tv" {
        route.push_str("?scope=title");
    }
    let mut payload = authenticated_request(&state, Method::GET, &route, None).await?;
    let base_url = state.base_url()?;
    let count = payload
        .get("links")
        .and_then(Value::as_array)
        .map(Vec::len)
        .ok_or_else(|| "A szerver érvénytelen videóforrás-listát küldött.".to_owned())?;
    for index in 0..count {
        let raw_url = payload
            .get("links")
            .and_then(Value::as_array)
            .and_then(|links| links.get(index))
            .and_then(|link| link.get("url"))
            .and_then(Value::as_str)
            .map(str::to_owned);
        let Some(raw_url) = raw_url else { continue };
        let resolved = if let Some(video_id) = local_player_video_id(&raw_url) {
            let ticket = authenticated_request(
                &state,
                Method::POST,
                &format!("/api/local-videos/{video_id}/playback-ticket"),
                Some(json!({})),
            )
            .await?;
            let player_path = ticket
                .get("playerPath")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    "A szerver nem adott lejátszási jegyet a helyi videóhoz.".to_owned()
                })?;
            resolve_media_url(&base_url, player_path)?
        } else {
            resolve_media_url(&base_url, &raw_url)?
        };
        if let Some(object) = payload
            .get_mut("links")
            .and_then(Value::as_array_mut)
            .and_then(|links| links.get_mut(index))
            .and_then(Value::as_object_mut)
        {
            object.insert("url".to_owned(), Value::String(resolved));
            if let Some(player_type) = object
                .get("player_type")
                .and_then(Value::as_str)
                .map(str::to_owned)
            {
                object.insert("playerType".to_owned(), Value::String(player_type));
            }
            if let Some(adblock_mode) = object
                .get("adblock_mode")
                .and_then(Value::as_str)
                .map(str::to_owned)
            {
                object.insert("adblockMode".to_owned(), Value::String(adblock_mode));
            }
        }
    }
    Ok(payload)
}

#[tauri::command]
pub(crate) async fn api_get_added_catalog(state: State<'_, ApiState>) -> Result<Value, String> {
    request_json(&state, Method::GET, "/api/catalog/added", None, None)
        .await
        .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_get_watch_state(state: State<'_, ApiState>) -> Result<Value, String> {
    authenticated_request(&state, Method::GET, "/api/watch-state", None).await
}

#[tauri::command]
pub(crate) async fn api_save_watch_progress(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
    season_number: Option<i64>,
    episode_number: Option<i64>,
    position_seconds: u64,
    record: Value,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    validate_episode_reference(&media_type, season_number, episode_number)?;
    if position_seconds > 604_800 {
        return Err("Érvénytelen lejátszási pozíció.".to_owned());
    }
    let title = record
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if title.is_empty() || title.chars().count() > 300 {
        return Err("Érvénytelen cím a megtekintési állapothoz.".to_owned());
    }
    authenticated_request(
        &state,
        Method::POST,
        "/api/watch-progress",
        Some(json!({
            "mediaType": media_type,
            "tmdbId": tmdb_id,
            "seasonNumber": season_number,
            "episodeNumber": episode_number,
            "positionSeconds": position_seconds,
            "record": record
        })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_delete_watch_progress(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    authenticated_request(
        &state,
        Method::DELETE,
        &format!("/api/watch-progress/{media_type}/{tmdb_id}"),
        None,
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_clear_watch_progress(state: State<'_, ApiState>) -> Result<Value, String> {
    authenticated_request(&state, Method::DELETE, "/api/watch-progress", None).await
}

#[tauri::command]
pub(crate) async fn api_set_watched_episode(
    state: State<'_, ApiState>,
    tmdb_id: u64,
    season_number: i64,
    episode_number: i64,
    watched: bool,
) -> Result<Value, String> {
    validate_media_reference("tv", tmdb_id)?;
    if !(0..=1000).contains(&season_number) || !(1..=10000).contains(&episode_number) {
        return Err("Érvénytelen évad- vagy epizódszám.".to_owned());
    }
    authenticated_request(
        &state,
        Method::PUT,
        "/api/watched-episodes",
        Some(json!({
            "tmdbId": tmdb_id,
            "seasonNumber": season_number,
            "episodeNumber": episode_number,
            "watched": watched
        })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_get_favorites(state: State<'_, ApiState>) -> Result<Value, String> {
    authenticated_request(&state, Method::GET, "/api/favorites", None).await
}

#[tauri::command]
pub(crate) async fn api_get_shared_list(state: State<'_, ApiState>) -> Result<Value, String> {
    authenticated_request(&state, Method::GET, "/api/shared-list", None).await
}

#[tauri::command]
pub(crate) async fn api_create_shared_list(state: State<'_, ApiState>) -> Result<Value, String> {
    authenticated_request(&state, Method::POST, "/api/shared-list", Some(json!({}))).await
}

#[tauri::command]
pub(crate) async fn api_delete_shared_list(state: State<'_, ApiState>) -> Result<Value, String> {
    authenticated_request(&state, Method::DELETE, "/api/shared-list", None).await
}

#[tauri::command]
pub(crate) async fn api_get_shared_titles(
    state: State<'_, ApiState>,
    token: String,
) -> Result<Value, String> {
    let token = token.to_ascii_lowercase();
    if token.len() != 32 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("A megosztott lista hivatkozása érvénytelen.".to_owned());
    }
    request_json(
        &state,
        Method::GET,
        &format!("/api/shared-list/{token}"),
        None,
        None,
    )
    .await
    .map(|(payload, _)| payload)
}

#[tauri::command]
pub(crate) async fn api_search_message_users(
    state: State<'_, ApiState>,
    query: String,
) -> Result<Value, String> {
    let query = query.trim();
    if !(2..=40).contains(&query.encode_utf16().count()) {
        return Err("Adj meg legalább két karaktert a név kereséséhez.".to_owned());
    }
    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    serializer.append_pair("q", query);
    let encoded_query = serializer.finish();
    authenticated_request(
        &state,
        Method::GET,
        &format!("/api/messages/users?{encoded_query}"),
        None,
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_get_message_conversations(
    state: State<'_, ApiState>,
) -> Result<Value, String> {
    authenticated_request(&state, Method::GET, "/api/messages/conversations", None).await
}

#[tauri::command]
pub(crate) async fn api_get_messages(
    state: State<'_, ApiState>,
    peer_id: u64,
    before: Option<u64>,
) -> Result<Value, String> {
    if peer_id == 0
        || peer_id > 9_007_199_254_740_991
        || before.is_some_and(|value| value == 0 || value > 9_007_199_254_740_991)
    {
        return Err("Érvénytelen beszélgetés.".to_owned());
    }
    let mut route = format!("/api/messages/{peer_id}");
    if let Some(before) = before {
        route.push_str(&format!("?before={before}"));
    }
    authenticated_request(&state, Method::GET, &route, None).await
}

#[tauri::command]
pub(crate) async fn api_mark_messages_read(
    state: State<'_, ApiState>,
    peer_id: u64,
    through: u64,
) -> Result<Value, String> {
    if peer_id == 0
        || peer_id > 9_007_199_254_740_991
        || through == 0
        || through > 9_007_199_254_740_991
    {
        return Err("Érvénytelen olvasási állapot.".to_owned());
    }
    authenticated_request(
        &state,
        Method::POST,
        &format!("/api/messages/{peer_id}/read"),
        Some(json!({ "through": through })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_send_message(
    state: State<'_, ApiState>,
    peer_id: u64,
    body: String,
) -> Result<Value, String> {
    let body = body.trim();
    if peer_id == 0
        || peer_id > 9_007_199_254_740_991
        || body.is_empty()
        || body.encode_utf16().count() > 2000
        || body
            .chars()
            .any(|character| matches!(character as u32, 0..=8 | 11..=12 | 14..=31 | 127))
    {
        return Err("Adj meg egy érvényes, legfeljebb 2000 karakteres üzenetet.".to_owned());
    }
    authenticated_request(
        &state,
        Method::POST,
        &format!("/api/messages/{peer_id}"),
        Some(json!({ "body": body })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_add_favorite(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
    record: Value,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    authenticated_request(
        &state,
        Method::POST,
        "/api/favorites",
        Some(json!({
            "mediaType": media_type,
            "tmdbId": tmdb_id,
            "record": record
        })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_delete_favorite(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    authenticated_request(
        &state,
        Method::DELETE,
        &format!("/api/favorites/{media_type}/{tmdb_id}"),
        None,
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_get_title_reviews(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    let route = format!("/api/reviews/{media_type}/{tmdb_id}");
    if read_session()?.is_some() {
        authenticated_request(&state, Method::GET, &route, None).await
    } else {
        request_json(&state, Method::GET, &route, None, None)
            .await
            .map(|(payload, _)| payload)
    }
}

#[tauri::command]
pub(crate) async fn api_get_my_reviews(state: State<'_, ApiState>) -> Result<Value, String> {
    authenticated_request(&state, Method::GET, "/api/reviews/mine", None).await
}

#[tauri::command]
pub(crate) async fn api_save_review(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
    title: String,
    rating: u8,
    comment: String,
    record: Value,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    let title = title.trim();
    let comment = comment.trim();
    if title.is_empty()
        || title.chars().count() > 300
        || title.chars().any(char::is_control)
        || !(1..=10).contains(&rating)
        || comment.chars().count() > 1000
        || comment
            .chars()
            .any(|character| character.is_control() && !matches!(character, '\n' | '\t' | '\r'))
    {
        return Err("Ellenőrizd az értékelést: 1–10 pont és legfeljebb 1000 karakteres hozzászólás adható meg.".to_owned());
    }
    authenticated_request(
        &state,
        Method::PUT,
        &format!("/api/reviews/{media_type}/{tmdb_id}"),
        Some(json!({
            "title": title,
            "rating": rating,
            "comment": comment,
            "record": record
        })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_delete_review(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    authenticated_request(
        &state,
        Method::DELETE,
        &format!("/api/reviews/{media_type}/{tmdb_id}"),
        None,
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_update_account(
    state: State<'_, ApiState>,
    display_name: String,
    email_notifications: bool,
) -> Result<Value, String> {
    let display_name = display_name.trim();
    if !(2..=40).contains(&display_name.chars().count())
        || display_name.chars().any(char::is_control)
    {
        return Err("A megjelenített név 2–40 karakter legyen.".to_owned());
    }
    authenticated_request(
        &state,
        Method::PATCH,
        "/api/auth/me",
        Some(json!({
            "displayName": display_name,
            "emailNotifications": email_notifications
        })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_change_password(
    state: State<'_, ApiState>,
    current_password: String,
    new_password: String,
) -> Result<Value, String> {
    if current_password.is_empty() || !(12..=128).contains(&new_password.chars().count()) {
        return Err(
            "A jelenlegi jelszó megadása kötelező; az új jelszó 12–128 karakter legyen.".to_owned(),
        );
    }
    authenticated_request(
        &state,
        Method::POST,
        "/api/auth/change-password",
        Some(json!({
            "currentPassword": current_password,
            "newPassword": new_password
        })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_create_playback(
    state: State<'_, ApiState>,
    media_type: String,
    tmdb_id: u64,
    season_number: Option<i64>,
    episode_number: Option<i64>,
) -> Result<Value, String> {
    validate_media_reference(&media_type, tmdb_id)?;
    validate_episode_reference(&media_type, season_number, episode_number)?;
    authenticated_request(
        &state,
        Method::POST,
        "/api/playbacks",
        Some(json!({
            "mediaType": media_type,
            "tmdbId": tmdb_id,
            "seasonNumber": season_number,
            "episodeNumber": episode_number
        })),
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_refresh_playback(
    state: State<'_, ApiState>,
    playback_id: String,
) -> Result<Value, String> {
    if !is_uuid_v4(&playback_id) {
        return Err("Érvénytelen lejátszási azonosító.".to_owned());
    }
    authenticated_request(
        &state,
        Method::PATCH,
        &format!("/api/playbacks/{playback_id}"),
        None,
    )
    .await
}

#[tauri::command]
pub(crate) async fn api_delete_playback(
    state: State<'_, ApiState>,
    playback_id: String,
) -> Result<Value, String> {
    if !is_uuid_v4(&playback_id) {
        return Err("Érvénytelen lejátszási azonosító.".to_owned());
    }
    authenticated_request(
        &state,
        Method::DELETE,
        &format!("/api/playbacks/{playback_id}"),
        None,
    )
    .await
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
        is_uuid_v4, local_player_video_id, normalize_api_base_url, resolve_media_url,
        session_cookie, validate_episode_reference, validate_media_reference,
        validate_stream_response, ApiState, AppConfig, DeviceProfile, SESSION_COOKIE,
        TV_SESSION_COOKIE,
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
        assert_eq!(session_cookie(&headers), Some(token.clone()));

        headers.insert(
            SET_COOKIE,
            HeaderValue::from_static("moviex.sid=short; Path=/"),
        );
        assert_eq!(session_cookie(&headers), None);

        let mut tv_headers = HeaderMap::new();
        tv_headers.append(
            SET_COOKIE,
            HeaderValue::from_str(&format!("{TV_SESSION_COOKIE}={token}; Path=/; HttpOnly"))
                .unwrap(),
        );
        assert_eq!(session_cookie(&tv_headers), Some(token.clone()));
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
    fn local_player_links_are_resolved_without_weakening_https() {
        let video_id = "a6934f6e-09c8-4ed1-8a77-7ce15a68d032";
        assert_eq!(
            local_player_video_id(&format!("/player?v={video_id}")),
            Some(video_id.to_owned())
        );
        assert_eq!(local_player_video_id("/player?v=invalid"), None);
        assert_eq!(
            resolve_media_url("https://moviex.example", &format!("/player?v={video_id}")).unwrap(),
            format!("https://moviex.example/player?v={video_id}")
        );
        assert!(resolve_media_url(
            "https://moviex.example",
            "http://attacker.example/video.mp4"
        )
        .is_err());
        assert!(resolve_media_url("http://localhost:5173", "/player?v=x")
            .unwrap()
            .starts_with("http://localhost:5173/"));
        assert!(validate_media_reference("movie", 550).is_ok());
        assert!(validate_media_reference("book", 550).is_err());
        assert!(validate_media_reference("movie", 0).is_err());
        assert!(validate_episode_reference("tv", Some(1), Some(2)).is_ok());
        assert!(validate_episode_reference("movie", Some(1), Some(2)).is_err());
        assert!(validate_episode_reference("tv", Some(1), None).is_err());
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
