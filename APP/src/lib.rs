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
                let quit = MenuItem::with_id(app, "quit", "Kilépés", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&open_home, &open_tv, &quit])?;
                app.set_menu(menu)?;
                open_site_window(app.handle(), SitePage::Home).map_err(std::io::Error::other)?;
                Ok(())
            })
            .on_menu_event(|app, event| {
                let result = match event.id().as_ref() {
                    "open-home" => open_site_window(app, SitePage::Home),
                    "open-tv" => open_site_window(app, SitePage::TvPairing),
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
