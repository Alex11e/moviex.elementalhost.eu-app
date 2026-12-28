# MovieX Connect

MovieX Connect opens the existing MovieX website in a native WebView. It adds no separate account system or local backend; website sign-in, playback, and TV pairing remain managed by MovieX.

## Pages

- Windows and Linux desktop start at `https://moviex.elementalhost.eu/`.
- Android TV and Google TV browsers are routed to `/tv` for first-time pairing. Google TV/Chromecast with Google TV detection uses the same TV route, and the launcher and website show a custom on-screen cursor for mouse, touch, and remote-control navigation. The native browser cursor is hidden, and the web app offers a Settings switch for the PWA install button. Once paired, the website remembers the device session; later launches reuse it when the WebView retains its site data.
- Android phones and iPhones start at the regular website.
- On desktop, use the application menu's **TV párosítás** item to open `https://moviex.elementalhost.eu/tv` in its own window, or **MovieX filmek és sorozatok** to focus or reopen the main page.
- The desktop windows only navigate to HTTPS pages on `moviex.elementalhost.eu`.
- In the series player, choose a paired, online TV and send the selected episode. The existing device panel remains available for playback controls. Cross-origin embedded players may not support seeking or play/pause.

The website's existing sign-in and TV-pairing flow remains responsible for account authentication and pairing. Pair the TV from the TV window using the website's normal instructions.

## Build on Windows

Install Rust with the MSVC toolchain, Microsoft C++ Build Tools, and the Microsoft Edge WebView2 Runtime. Then run:

```powershell
cargo test --manifest-path E:\film\APP\Cargo.toml
cargo run --manifest-path E:\film\APP\Cargo.toml
cargo build --release --manifest-path E:\film\APP\Cargo.toml
```

The executable is written to `APP\target\release\moviex-connect.exe`.

## Build packages

Install the Tauri v2 CLI (`cargo install tauri-cli --version "^2" --locked`) and the platform toolchains:

- Windows: Rust MSVC, Visual Studio C++ Build Tools, WebView2, and the Tauri CLI. The bundler can download WiX/NSIS when needed.
- Android and Android TV: Android Studio, Android SDK/NDK, Java, and the Android target. Run `cargo tauri android init` once, then `.\scripts\enable-android-tv.ps1` to add the Leanback launcher category and TV banner.
- Linux: the GTK/WebKitGTK development libraries for the distribution used to build.
- iOS: macOS with Xcode; signing and device/App Store distribution also require Apple provisioning.

Build from this directory with `cargo tauri build`. Android builds use `cargo tauri android build`; iOS builds use `cargo tauri ios build` on a Mac after `cargo tauri ios init`. Android TV uses the Android package with the TV launcher category enabled.

This Windows workspace produces the MSI and NSIS installers under `target\release\bundle\`. The installers built here are unsigned. Android/Linux packages still require their platform toolchains, and an iOS package requires macOS/Xcode and signing. Do not treat an unsigned/debug package as a store-ready release.

Run the launcher-routing tests with `node --test tests/launch.test.js`.

## GitHub releases

The workflow in `.github/workflows/release.yml` validates a release tag and publishes Windows, Linux, and macOS installers. To release from Windows, first commit the workflow and release scripts, make sure `origin` points to the GitHub repository, then double-click `APP\release.bat` and enter a version such as `v1.2.3`, or run it with the version as an argument:

```bat
APP\release.bat v1.2.3
```

The script checks for Git, Rust/Cargo, Node.js, and Windows PowerShell; updates the Cargo manifest, lockfile, and Tauri config versions; runs the Rust and launcher tests; builds the Windows MSI/NSIS installers; commits all existing working-tree changes and version changes, then replaces an existing local or remote tag with the new release tag and pushes it. GitHub Actions builds and publishes the platform installers to the matching GitHub Release. Do not create the tag manually before running the script.

Android and Android TV builds are opt-in. Set the repository variable `MOVIEX_ANDROID_RELEASE` to `true`, and add the repository secrets `ANDROID_KEY_BASE64`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`; `ANDROID_STORE_PASSWORD` is optional and defaults to the key password. The workflow creates a signed APK, enables the Android TV launcher, and sets the Android version name from the tag. It does not create an AAB or submit to Google Play.

iPhone builds are also opt-in. Set `MOVIEX_IOS_RELEASE` to `true` and configure `IOS_CERTIFICATE`, `IOS_CERTIFICATE_PASSWORD`, and `IOS_MOBILE_PROVISION` repository secrets for an Ad Hoc provisioning profile matching the app's bundle identifier and containing the target devices' UDIDs. The workflow attaches the signed IPA to GitHub Releases; it does not submit it to App Store Connect. An IPA without a matching signing certificate and provisioning profile cannot be installed on a normal iPhone. To add an IPA to an existing release without rebuilding desktop packages, manually run the workflow with the release tag and `ios_only` enabled.

The release script requires Windows, Rust with the MSVC toolchain, Node.js, Git, and a configured GitHub `origin`. GitHub Actions requires Actions to be enabled and the repository's `GITHUB_TOKEN` to have permission to create releases.

## Automatic updates

MovieX Connect checks the latest GitHub release at startup and downloads a compatible package automatically. Windows starts the setup executable, macOS opens the DMG, Linux opens the AppImage, and Android opens the compatible APK download in the system browser for installation. iPhone builds use an `itms-services` install manifest generated by the release workflow so the signed Ad Hoc IPA can be installed through the system prompt. The mobile app keeps the existing launcher WebView, which opens the full MovieX website after platform detection.
