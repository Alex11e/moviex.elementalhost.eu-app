mod native_api;

use serde::Deserialize;
use tauri::Manager;
#[cfg(mobile)]
use tauri_plugin_opener::OpenerExt;
#[cfg(target_os = "ios")]
use url::Url;

const MOVIEX_RELEASES_API: &str =
    "https://api.github.com/repos/Alex11e/moviex.elementalhost.eu-app/releases/latest";

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    assets: Vec<GithubAsset>,
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

fn version_parts(version: &str) -> Option<(u64, u64, u64)> {
    let normalized = version.trim().trim_start_matches('v');
    let core = normalized.split('-').next()?;
    let mut parts = core.split('.');
    Some((
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
    ))
}

fn is_newer(latest: &str, current: &str) -> bool {
    match (version_parts(latest), version_parts(current)) {
        (Some(latest), Some(current)) => latest > current,
        _ => false,
    }
}

fn select_update_asset(release: &GithubRelease) -> Option<&GithubAsset> {
    #[cfg(target_os = "windows")]
    {
        release
            .assets
            .iter()
            .find(|asset| {
                asset.name.to_ascii_lowercase().contains("-setup.exe")
                    || asset.name.to_ascii_lowercase().ends_with("-setup.exe")
            })
            .or_else(|| {
                release
                    .assets
                    .iter()
                    .find(|asset| asset.name.to_ascii_lowercase().ends_with(".exe"))
            })
    }
    #[cfg(target_os = "macos")]
    {
        release
            .assets
            .iter()
            .find(|asset| {
                let name = asset.name.to_ascii_lowercase();
                name.ends_with(".dmg")
                    && (std::env::consts::ARCH == "aarch64" && name.contains("aarch64")
                        || std::env::consts::ARCH == "x86_64"
                            && (name.contains("x64") || name.contains("x86_64")))
            })
            .or_else(|| {
                release
                    .assets
                    .iter()
                    .find(|asset| asset.name.to_ascii_lowercase().ends_with(".dmg"))
            })
    }
    #[cfg(target_os = "linux")]
    {
        release.assets.iter().find(|asset| {
            let name = asset.name.to_ascii_lowercase();
            name.ends_with(".appimage")
        })
    }
    #[cfg(target_os = "android")]
    {
        release
            .assets
            .iter()
            .find(|asset| {
                asset.name.to_ascii_lowercase().ends_with(".apk")
                    && !asset.name.to_ascii_lowercase().contains("universal")
            })
            .or_else(|| {
                release
                    .assets
                    .iter()
                    .find(|asset| asset.name.to_ascii_lowercase().ends_with(".apk"))
            })
    }
    #[cfg(target_os = "ios")]
    {
        release
            .assets
            .iter()
            .find(|asset| asset.name.to_ascii_lowercase().ends_with(".ipa"))
    }
}

#[cfg(target_os = "ios")]
fn select_update_manifest(release: &GithubRelease) -> Option<&GithubAsset> {
    release
        .assets
        .iter()
        .find(|asset| asset.name.eq_ignore_ascii_case("moviex-connect-ios.plist"))
}

async fn check_and_download_update(_app: &tauri::AppHandle) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent("MovieX-Connect")
        .build()
        .map_err(|error| error.to_string())?;
    let release: GithubRelease = client
        .get(MOVIEX_RELEASES_API)
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?
        .json()
        .await
        .map_err(|error| error.to_string())?;
    if !is_newer(&release.tag_name, env!("CARGO_PKG_VERSION")) {
        return Ok(());
    }
    let asset = select_update_asset(&release)
        .ok_or_else(|| "No compatible release asset found.".to_string())?;

    #[cfg(target_os = "android")]
    {
        _app.opener()
            .open_url(asset.browser_download_url.clone(), None::<&str>)
            .map_err(|error| error.to_string())?;
        return Ok(());
    }

    #[cfg(target_os = "ios")]
    {
        let manifest = select_update_manifest(&release)
            .ok_or_else(|| "No iOS install manifest found.".to_string())?;
        let manifest_url =
            Url::parse(&manifest.browser_download_url).map_err(|error| error.to_string())?;
        let install_url = format!(
            "itms-services://?action=download-manifest&url={}",
            manifest_url
        );
        _app.opener()
            .open_url(install_url, None::<&str>)
            .map_err(|error| error.to_string())?;
        return Ok(());
    }

    #[cfg(not(mobile))]
    {
        let bytes = client
            .get(&asset.browser_download_url)
            .send()
            .await
            .map_err(|error| error.to_string())?
            .error_for_status()
            .map_err(|error| error.to_string())?
            .bytes()
            .await
            .map_err(|error| error.to_string())?;
        let path = std::env::temp_dir().join(&asset.name);
        std::fs::write(&path, bytes).map_err(|error| error.to_string())?;

        #[cfg(target_os = "windows")]
        std::process::Command::new(&path)
            .arg(&path)
            .spawn()
            .map_err(|error| error.to_string())?;
        #[cfg(target_os = "macos")]
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|error| error.to_string())?;
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = std::fs::metadata(&path)
                .map_err(|error| error.to_string())?
                .permissions();
            permissions.set_mode(permissions.mode() | 0o111);
            std::fs::set_permissions(&path, permissions).map_err(|error| error.to_string())?;
            std::process::Command::new("xdg-open")
                .arg(&path)
                .spawn()
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            native_api::api_get_base_url,
            native_api::api_set_base_url,
            native_api::api_get_device_profile,
            native_api::api_set_device_profile,
            native_api::api_get_session_storage,
            native_api::api_get_session,
            native_api::api_login,
            native_api::api_register,
            native_api::api_request_password_reset,
            native_api::api_get_public_config,
            native_api::api_logout,
            native_api::api_get_home,
            native_api::api_search,
            native_api::api_get_catalog,
            native_api::api_get_providers,
            native_api::api_get_provider_titles,
            native_api::api_get_details,
            native_api::api_get_season,
            native_api::api_get_video_links,
            native_api::api_get_added_catalog,
            native_api::api_get_watch_state,
            native_api::api_save_watch_progress,
            native_api::api_delete_watch_progress,
            native_api::api_clear_watch_progress,
            native_api::api_set_watched_episode,
            native_api::api_get_favorites,
            native_api::api_get_shared_list,
            native_api::api_create_shared_list,
            native_api::api_delete_shared_list,
            native_api::api_get_shared_titles,
            native_api::api_search_message_users,
            native_api::api_get_message_conversations,
            native_api::api_get_messages,
            native_api::api_mark_messages_read,
            native_api::api_send_message,
            native_api::api_add_favorite,
            native_api::api_delete_favorite,
            native_api::api_get_title_reviews,
            native_api::api_get_my_reviews,
            native_api::api_save_review,
            native_api::api_delete_review,
            native_api::api_update_account,
            native_api::api_change_password,
            native_api::api_create_playback,
            native_api::api_refresh_playback,
            native_api::api_delete_playback,
            native_api::api_claim_tv,
            native_api::api_create_pairing,
            native_api::api_get_pairing_status,
            native_api::api_create_room,
            native_api::api_join_room,
            native_api::api_create_stream,
            native_api::api_close_stream
        ])
        .setup(|app| {
            let config_directory = app.path().app_config_dir()?;
            let api_state =
                native_api::ApiState::new(config_directory).map_err(std::io::Error::other)?;
            app.manage(api_state);
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = check_and_download_update(&app_handle).await {
                    eprintln!("MovieX update check failed: {error}");
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("A MovieX Connect alkalmazás nem indítható el.");
}

#[cfg(all(test, not(mobile)))]
mod tests {
    use super::is_newer;

    #[test]
    fn update_versions_are_compared_semantically() {
        assert!(is_newer("v1.0.4", "1.0.3"));
        assert!(is_newer("1.2.0", "1.1.9"));
        assert!(!is_newer("v1.0.3", "1.0.3"));
        assert!(!is_newer("invalid", "1.0.3"));
    }
}
