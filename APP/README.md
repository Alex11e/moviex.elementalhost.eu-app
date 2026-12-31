# MovieX Connect

MovieX Connect is a locally bundled Tauri v2 application. Its frontend is the app in `ui/`; it does not navigate to or embed `moviex.elementalhost.eu`. Rust owns REST requests and retries transient catalog reads. The app reads catalog metadata through the MovieX API (which keeps the TMDB token server-side). The base URL can be changed in **Settings** or with `MOVIEX_API_BASE_URL` (the environment variable takes precedence).

## Device profiles and account

- First launch detects a likely form factor and asks the user to confirm or choose **desktop**, **phone/tablet**, **smart TV**, or **streaming box**. The selection is saved and can be changed in Settings.
- TV and streaming-box profiles use larger controls and directional-key navigation. Their pairing screen can request a short-lived code and wait for approval; a phone/desktop can sign in and enter that TV code. Direct e-mail/password login is also available on the TV.
- The native Rust API client uses the existing auth, home/catalog/search, provider, title/season details, review, watch-progress, favorites, video-source, playback-ticket, and pairing endpoints. Login and registration honor the server's optional Cloudflare Turnstile verification.
- The app has separate home, movie, series, added-title, and personal-library views. It supports title search, series seasons and episodes, saved-list status, watched episodes, and account-backed continue-watching progress.
- The personal library can create and revoke a public shared-list link, copy it, and open another user's list from either its link or 32-character key. Viewing shared lists does not require signing in; the list owner can revoke access at any time.
- Signed-in users can export the native library to the same JSON backup format used by the website and import a validated backup. Import updates existing titles and adds new ones, with per-batch progress and visible partial failures.
- Signed-in users can search for MovieX members, open paged private conversations, send messages, and mark incoming messages as read. The unread badge polls while the app is visible and resets on account changes.
- Movie and series results can be paged through the MovieX API. Genre, year, minimum-rating, and sorting filters work on results already loaded in the app. The **Szolgáltatók** view lists the configured watch region's providers and pages through each provider's movies and series.
- Title details include cast, crew, official trailers, region-specific streaming availability, community reviews, and per-episode playback sources. Signed-in users can read, create, update, and delete their own reviews.
- From a title or episode, users can play its configured YouTube source, HTTPS video file (MP4/WebM), or external player page in the app. Self-hosted videos use short-lived server playback tickets. Protected sources require sign-in; third-party sites can refuse embedding, and their own browser/player limitations still apply.
- The account dialog supports registration, login, password-reset email requests, display-name and notification-preference updates, password changes, review history, and logout. Password-reset links are completed on the MovieX website.
- Authenticated requests refresh the session through `POST /api/auth/refresh`. On Windows the session is stored in the OS credential vault. **Android currently holds the session only in native process memory**; restarting the app requires signing in or pairing again. Persistent Android Keystore integration remains to be done.
- API failures remain in the app and offer retry instead of showing a browser error page.

The server and Tauri UI implement screen-share room creation/joining, stream registration, and room-scoped WebSocket signaling. Room state is currently in memory on one server instance; restarting that process invalidates active rooms, and multi-instance deployment needs shared signaling state. Signaling credentials are single-use and short-lived; account session tokens are not sent over the WebSocket. Screen capture and WebRTC currently use the local WebView media APIs, not Rust-native Windows Graphics Capture/DXGI or Android MediaProjection; native capture, Android screen sending, and simultaneous two-way publishing remain unimplemented. The app's playback uses the WebView video element and embedded player pages rather than a Rust-native media engine; provider compatibility depends on the platform WebView and the source site's embedding policy. Existing website screen sharing is not used by the Tauri app. The API contracts describe the implemented server endpoints and signaling messages:

- [REST contract](./api/openapi.yaml)
- [WebSocket signaling contract](./api/signaling-asyncapi.yaml)

## Structure and dependencies

- `src/lib.rs`: Tauri v2 startup and native command registration.
- `src/native_api.rs`: HTTPS REST client, retry policy, API URL settings, OS credential-vault session storage, and authenticated room/stream commands.
- `../room-signaling.js`: room/stream REST routes and the WebSocket signaling service.
- `ui/index.html`, `ui/app.css`, `ui/app.js`: bundled native-app interface; no remote MovieX page is loaded.
- `api/openapi.yaml`, `api/signaling-asyncapi.yaml`: REST and WebSocket contracts for the server's room/stream signaling MVP.
- `Cargo.toml`: `tauri`, `reqwest` (Rustls + JSON), `serde`, `serde_json`, `tokio` timers, `keyring`, and the existing opener plugin.

Native WebRTC and Windows capture dependencies are intentionally not added until their platform pipelines are implemented and validated.

## Build on Windows

Install Rust with the MSVC toolchain, Microsoft C++ Build Tools, and the Microsoft Edge WebView2 Runtime. From the `APP` directory:

```powershell
cargo test
cargo tauri dev
cargo tauri build
```

If `cargo tauri` is unavailable, install the Tauri v2 CLI:

```powershell
cargo install tauri-cli --version "^2" --locked
```

The release executable and MSI/NSIS packages are under `target\release\` and `target\release\bundle\`.

To use a local API server, set the environment variable before launching the app:

```powershell
$env:MOVIEX_API_BASE_URL = "http://localhost:3000"
cargo tauri dev
```

HTTP is accepted only for loopback development hosts. The same value can be set in the app's Settings dialog; it is saved under Tauri's application config directory.

## Android and TV builds

Install Android Studio, the Android SDK/NDK, Java, and the Android Rust target. From `APP`, initialize once if needed, then build:

```powershell
cargo tauri android init
.\scripts\enable-android-tv.ps1
cargo tauri android build
```

The Android TV script adds the Leanback launcher entry and banner so the same APK can appear in TV launchers. Test on both a touchscreen device and a TV/streaming device before release. Linux requires the distribution's GTK/WebKitGTK development libraries; iOS builds require macOS, Xcode, and signing.

## Tests

From the repository root:

```powershell
npm run build
npm test
```

From `APP`:

```powershell
cargo test
```

## GitHub releases

The workflow in `.github/workflows/release.yml` publishes platform installers for release tags. From a clean branch tracking `origin` that is not behind it, run `APP\release.bat v1.2.3` to validate, build, create a version-only commit if needed and a new tag, then push both atomically. Any existing local commits ahead of `origin` are included in that push. It never stages unrelated files or replaces existing tags. Review the displayed actions and confirm before the commit and push.

To rebuild assets for an existing release without changing its tag, run `APP\release.bat --rebuild-assets v1.0.7`. This requires an authenticated GitHub CLI session, confirms before dispatch, and replaces only release assets with matching names.

Both macOS DMG architectures are built sequentially in one GitHub Actions job on the `macos-15-intel` runner, avoiding separate queued macOS jobs.

Android builds are opt-in via the `MOVIEX_ANDROID_RELEASE` repository variable and Android signing secrets. iOS builds are opt-in via `MOVIEX_IOS_RELEASE` and Apple signing/provisioning secrets. Store submission is not automated.

## Automatic updates

MovieX Connect checks the latest GitHub release at startup and opens a compatible installer or package. A release must be signed and verified before distributing an auto-installing update to end users.
