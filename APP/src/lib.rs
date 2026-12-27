#[cfg(not(mobile))]
use serde::Deserialize;
#[cfg(not(mobile))]
use tauri::{
    menu::{Menu, MenuItem},
    Manager, WebviewUrl, WebviewWindowBuilder,
};
#[cfg(not(mobile))]
use url::Url;

#[cfg(not(mobile))]
const MOVIEX_ORIGIN: &str = "https://moviex.elementalhost.eu";
#[cfg(not(mobile))]
const MOVIEX_RELEASES_API: &str =
    "https://api.github.com/repos/Alex11e/moviex.elementalhost.eu-app/releases/latest";

#[cfg(not(mobile))]
#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    assets: Vec<GithubAsset>,
}

#[cfg(not(mobile))]
#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[cfg(not(mobile))]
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

#[cfg(not(mobile))]
fn is_newer(latest: &str, current: &str) -> bool {
    match (version_parts(latest), version_parts(current)) {
        (Some(latest), Some(current)) => latest > current,
        _ => false,
    }
}

#[cfg(not(mobile))]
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
}

#[cfg(not(mobile))]
async fn check_and_download_update() -> Result<(), String> {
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
    Ok(())
}

#[cfg(not(mobile))]
#[derive(Clone, Copy)]
enum SitePage {
    Home,
    TvPairing,
}

#[cfg(not(mobile))]
impl SitePage {
    fn window_label(self) -> &'static str {
        match self {
            Self::Home => "moviex-home",
            Self::TvPairing => "moviex-tv",
        }
    }

    fn title(self) -> &'static str {
        match self {
            Self::Home => "MovieX",
            Self::TvPairing => "MovieX TV párosítás",
        }
    }

    fn path(self) -> &'static str {
        match self {
            Self::Home => "/",
            Self::TvPairing => "/tv",
        }
    }

    fn size(self) -> (f64, f64) {
        match self {
            Self::Home => (1360.0, 860.0),
            Self::TvPairing => (1280.0, 720.0),
        }
    }
}

#[cfg(not(mobile))]
fn is_allowed_navigation(destination: &Url) -> bool {
    destination.scheme() == "https" && destination.host_str() == Some("moviex.elementalhost.eu")
}

#[cfg(not(mobile))]
fn open_site_window(app: &tauri::AppHandle, page: SitePage) -> Result<(), String> {
    let label = page.window_label();
    if let Some(window) = app.get_webview_window(label) {
        return window.set_focus().map_err(|error| error.to_string());
    }

    let url = Url::parse(&format!("{MOVIEX_ORIGIN}{}", page.path()))
        .map_err(|error| format!("Érvénytelen MovieX URL: {error}"))?;
    let (width, height) = page.size();

    WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title(page.title())
        .inner_size(width, height)
        .min_inner_size(640.0, 480.0)
        .center()
        .resizable(true)
        .on_navigation(is_allowed_navigation)
        .build()
        .map(|_| ())
        .map_err(|error| format!("A MovieX oldal nem nyitható meg: {error}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(not(mobile))]
    {
        tauri::Builder::default()
            .setup(|app| {
                if let Some(launcher) = app.get_webview_window("mobile-launcher") {
                    launcher.close()?;
                }
                let open_home = MenuItem::with_id(
                    app,
                    "open-home",
                    "MovieX filmek és sorozatok",
                    true,
                    None::<&str>,
                )?;
                let open_tv =
                    MenuItem::with_id(app, "open-tv", "TV párosítás", true, None::<&str>)?;
                let check_update = MenuItem::with_id(
                    app,
                    "check-update",
                    "Frissítés keresése",
                    true,
                    None::<&str>,
                )?;
                let quit = MenuItem::with_id(app, "quit", "Kilépés", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&open_home, &open_tv, &check_update, &quit])?;
                app.set_menu(menu)?;
                open_site_window(app.handle(), SitePage::Home).map_err(std::io::Error::other)?;
                tauri::async_runtime::spawn(async {
                    if let Err(error) = check_and_download_update().await {
                        eprintln!("MovieX update check failed: {error}");
                    }
                });
                Ok(())
            })
            .on_menu_event(|app, event| {
                let result = match event.id().as_ref() {
                    "open-home" => open_site_window(app, SitePage::Home),
                    "open-tv" => open_site_window(app, SitePage::TvPairing),
                    "check-update" => {
                        tauri::async_runtime::spawn(async {
                            if let Err(error) = check_and_download_update().await {
                                eprintln!("MovieX update check failed: {error}");
                            }
                        });
                        Ok(())
                    }
                    "quit" => {
                        app.exit(0);
                        return;
                    }
                    _ => return,
                };
                if let Err(error) = result {
                    eprintln!("{error}");
                }
            })
            .run(tauri::generate_context!())
            .expect("A MovieX Connect alkalmazás nem indítható el.");
    }

    #[cfg(mobile)]
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("A MovieX Connect alkalmazás nem indítható el.");
}

#[cfg(all(test, not(mobile)))]
mod tests {
    use super::{is_allowed_navigation, SitePage, MOVIEX_ORIGIN};
    use url::Url;

    #[test]
    fn pages_use_the_expected_moviex_routes() {
        assert_eq!(
            format!("{MOVIEX_ORIGIN}{}", SitePage::Home.path()),
            "https://moviex.elementalhost.eu/"
        );
        assert_eq!(
            format!("{MOVIEX_ORIGIN}{}", SitePage::TvPairing.path()),
            "https://moviex.elementalhost.eu/tv"
        );
        assert_ne!(
            SitePage::Home.window_label(),
            SitePage::TvPairing.window_label()
        );
    }

    #[test]
    fn navigation_is_limited_to_the_moviex_https_origin() {
        for address in [
            "https://moviex.elementalhost.eu/",
            "https://moviex.elementalhost.eu/tv",
        ] {
            assert!(is_allowed_navigation(&Url::parse(address).unwrap()));
        }
        for address in [
            "http://moviex.elementalhost.eu/",
            "https://example.com/",
            "https://moviex.elementalhost.eu.example.com/",
        ] {
            assert!(!is_allowed_navigation(&Url::parse(address).unwrap()));
        }
    }
}
