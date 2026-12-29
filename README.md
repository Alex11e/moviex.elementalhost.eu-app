# MovieX




MovieX is an Express.js movie and TV catalog. TMDB supplies catalog metadata and artwork; SQLite or MySQL stores accounts, sessions, saved favorites, admin-added shared catalog titles, and admin-managed media links. It can embed official YouTube trailers, play externally hosted rights-cleared sources, and serve videos uploaded by an admin.

## Run locally

Requirements: Node.js 22 or newer.

1. Get a TMDB **API Read Access Token (v4)** from [themoviedb.org](https://www.themoviedb.org/).
2. Set `TMDB_ACCESS_TOKEN` in `.env`.
3. Set `ADMIN_PASSWORD` in `.env` to a unique password with at least 12 characters. The admin email defaults to `kellacsati@gmail.com`; it can also be set with `ADMIN_EMAIL`.
4. From PowerShell in this project directory, run:

   ```powershell
   npm install
   npm start
   ```

5. Open `http://localhost:5173`.

The `.env` file is ignored by Git. Never commit it or share the admin password or TMDB token. `ADMIN_PASSWORD` bootstraps the admin account only the first time; later changes to that environment value do not overwrite the password stored in the database. For an intentional one-time reset, set `ADMIN_PASSWORD_RESET_TOKEN` to a new random value of 32–256 characters and deploy/restart. The configured `ADMIN_PASSWORD` is applied once per reset token, and existing admin sessions are revoked. The token is recorded as a hash in the database, so restarting with the same token will not reset the password again; use a new token for another reset. Remove the reset-token environment variable after the reset. Admin passwords are stored as scrypt hashes, never as cookies. After admin login, MovieX keeps an opaque, HTTP-only session cookie for up to one year and renews it during active use; regular user sessions last seven days. Logging out or deleting the session invalidates the cookie.

The server console emits one-line JSON events for startup, admin initialization, API writes/errors/slow requests, and Videa import progress. API request logs include a request ID, method, path, status, and duration; query strings, request bodies, cookies, and tokens are not logged.

## Email and admin center

Activity sharing is enabled by default for signed-in accounts and displayed in a persistent notice. Users can turn it off in **Beállítások → Fiók**; disabling it deletes their collected activity events and shared playback details. While enabled, administrators can view opened catalog views and title pages, submitted catalog searches, list and watched-status changes, and active playback details in **Admin → Aktivitás**, with a user filter for both active playback and event history. Events remain until sharing is disabled or the account is deleted. This does not collect screen contents, passwords, or private message bodies. Playback entries represent an open playback session, not proof the video is playing; exact playback position is unavailable for most external embedded players. Playback information is refreshed approximately every 30 seconds and stale sessions expire after two minutes.

Admins can request screen sharing from a selected account in **Admin → Aktivitás**. The account receives a request and must actively approve it, then choose a screen, window or tab in the browser's own prompt; either participant can stop sharing. If a request arrives while the visible MovieX tab is using browser fullscreen, MovieX attempts to exit fullscreen so the request is visible; if the browser refuses, the request appears after the user exits fullscreen. MovieX cannot show a prompt over a separate browser tab or external player window. The sharing participant sees an in-app indicator and the browser's own sharing controls. The site does not capture audio or record the stream. Screen-sharing requests can be disabled in **Beállítások → Fiók**; this also ends an active share. Both parties must keep the app open, and screen capture requires HTTPS or localhost. Direct WebRTC is used without STUN or TURN; peers can see each other's network addresses and some networks cannot connect. Signaling is held temporarily in one server process, so a restart or use of different backend instances ends or prevents a session. Browser/native fullscreen may cover the in-app indicator; the browser's sharing controls remain available.

Configure outbound email with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, and optionally `SMTP_FROM_NAME` (default `MovieX`). SMTP is optional: password reset, welcome, and security notifications are skipped and logged when it is not configured, while the rest of the site keeps working. Emails use a branded HTML and plain-text MovieX template.

For Mailjet, set `SMTP_HOST=in-v3.mailjet.com`, `SMTP_PORT=587`, and `SMTP_SECURE=false` (STARTTLS). Set `SMTP_USER` and `SMTP_PASS` to the credentials from the [Mailjet SMTP settings](https://app.mailjet.com/account/relay), and `SMTP_FROM` to a sender verified in Mailjet. Configure these separately in the local `.env` and the production host's secret environment settings, then restart each server. Never commit or share the credentials. Use the admin center's test email and delivery log to verify sending; the configured status alone does not verify connectivity or credentials.

When SMTP is configured, new registrations receive a welcome email, password changes and resets send a security notice, and password-reset links are delivered by email. Users can turn newsletter and product-update emails on or off in **Beállítások → Fiók**; security emails such as password resets are always sent. The admin panel has an **E-mail központ** tab to check SMTP status, send a test email, send a Hungarian-language broadcast to all opted-in accounts, regular users, or admins, and inspect the recent delivery log. Broadcasts exclude accounts that opted out and are capped at 500 recipients per send, processed in batches of five.

Admin actions such as role changes, forced sign-outs, account deletion, review deletion, test emails, password-reset emails, and broadcasts are recorded in `admin_audit_log` and shown in the **Admin napló** tab. Delivery attempts (sent, failed, or skipped) are stored in `email_log`. Neither log stores message bodies or SMTP credentials.

## Database and accounts

SQLite is the default and creates `data/moviex.sqlite` automatically. To use MySQL, first create a database and a dedicated user with permission to create and modify tables in that database. Then set these values in `.env`:

```env
DB_DRIVER=mysql
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=moviex
MYSQL_PASSWORD=your-database-password
MYSQL_DATABASE=moviex
```

Open `/tv` in any browser to show a pairing code; opening the route does not require a MovieX login or a TV-specific browser. Sign in on a phone or computer and enter the code from the account menu to connect the device. The code renews automatically if it expires.

Restart MovieX; it creates the required tables on startup. The MySQL database must already exist, and its user needs access to it. To switch back to SQLite, set `DB_DRIVER=sqlite`. SQLite and MySQL maintain separate data; changing the driver does not migrate existing accounts or favorites.

Both databases store user records with scrypt password hashes, optional display names, hashed session tokens, saved favorites, community reviews, shared-list tokens, shared catalog titles, admin-managed media links, account-scoped watch progress, watched episodes, paired TV sessions and their short-lived remote commands, and temporary playback leases. Keep database credentials private and never put database files in a public static folder.

After pairing a TV, use **TV-k és vezérlés** in the account menu or **Lejátszás TV-n** in a title/episode view to send playback to an online TV. The device list also offers 10-second seeking, mute, previous/next episode, play/pause, and disconnect actions. Seeking, mute, and play/pause work with MovieX's native video element; third-party embedded players must be controlled with their own controls.

The personal list supports **to watch**, **started**, and **watched** statuses, with status filtering and sorting. On the home page, recommendations use genres from saved titles, browsing history, and playback progress against titles already loaded in the catalog. The **Ízlés** settings tab lets you pick favorite genres manually; these carry extra weight in recommendations, the movie picker, and match percentages. The appearance settings include a higher-contrast mode and animation reduction is enabled by default for a calmer, faster interface. The **Data** settings tab exports the personal list to a JSON backup and restores it later; signed-in imports are saved to the account, while guest imports stay on the device.

Search remembers recent queries on the device: focusing the empty search box shows them, matching history is suggested while typing, and individual entries or the whole list can be cleared. The continue-watching row has an **Összes törlése** action that removes all saved playback positions for the signed-in account, and each continue-watching card has its own removal button. When watching a series, the episode sidebar can mark an entire season as watched or unwatched in one step, and the command palette supports Arrow Up/Down selection in addition to Enter.

The profile menu includes a **2026 Recap**, one-click current-page link copying, settings reset, and a summary of local browsing history, saved titles, continued playback entries, saved playback minutes, film/series counts, the most frequent genre, the latest opened title, and a visual genre breakdown map.

The **Fiók** settings tab (also reachable as **Fiók és biztonság** in the profile menu) lets signed-in users set a 2–40 character display name shown on community reviews, change their password (which signs out other sessions), and sign out all other devices. The **Adatok** tab can create, copy, or revoke a public read-only link for the current personal list; opening that link shows the owner's up-to-date saved titles in a read-only dialog. The link can be revoked at any time and no private account data is included.

Each title detail dialog has a community rating and review section. Signed-in users can rate a title from 1 to 10 and leave an optional comment, update or delete their own review, while every visitor can read the average score and reviews. The profile menu's **Értékeléseim** dialog lists the signed-in user's reviews with average score, search filtering, a jump to the title page, and one-click deletion. Reviews with many ratings feed the **Közösségi kedvencek** home row. Guests can browse reviews but are prompted to sign in before posting.

Catalog discovery also supports title-type, minimum-rating, and release-year filters, match-percentage sorting, a surprise pick from the current results, and one-click resume buttons on cards with saved playback progress. Six **mood filters** (such as tense, funny, adventurous, thoughtful, romantic, or family) combine genres with a minimum rating to narrow the catalog. Active filters appear as removable chips below the browse bar, with a single button to clear them all. The current combination of view, search, filters, mood, and sorting can be saved as a named filter preset and reapplied later on the same device, or copied as a shareable link that restores the same filtered view when opened. These filters and random picks use the titles currently loaded in the browser. The history view includes a button to clear the saved browsing history.

The home page includes more genre chips and genre-specific rows. A ranked **Top 10 ezen a héten** row highlights the most popular titles with large rank numbers. Each title detail dialog shows a personal match percentage based on favorite genres, a **Szereplők és alkotók** row (cast, director, writer, and creator credits from TMDB), plus a **Hasonló címek** row for quickly jumping to related movies and series. Titles with saved playback progress show a continue button right in the detail dialog. The detail dialog also shows **Hol nézhető?** streaming, rental, and purchase availability for the Hungarian region from TMDB / JustWatch data when available. The home page also offers a daily **A nap ajánlata neked** spotlight, a **Neked, még nem látottakból** row that suggests unwatched titles based on personal taste, a **Nézd meg újra** row for titles marked watched on the personal list, and a **Mert ezt nézted** row of similar titles based on the latest browsed or saved title. The **Saját listám** view shows a status summary with a watched-progress bar and clickable counts for to-watch, started, and watched titles. The **Ma estére** picker (also available from the command palette or the M key) combines type, mood, minimum rating, an optional saved-list-only filter, and an optional unseen-only filter to suggest a title, with an **Új ötlet** reroll button. Saved titles can change status directly from the detail dialog. **Összes film** and **Összes sorozat** show their respective TMDB catalogs separately, with numbered page navigation; saved custom catalog titles are included on the first page.

To keep browsing responsive, MovieX coalesces in-flight TMDB requests, keeps an in-memory LRU-style cache with a stale fallback when TMDB is temporarily unavailable, and reuses short-lived public catalog, search, home, details, and artwork responses on the client and in the browser cache. Hovering or focusing a title card prefetches its detail data during idle time so the dialog opens faster. Playback source responses require sign-in and are not cached.

The Films and Series pages use numbered TMDB pagination, and search results load more pages when requested. TMDB limits browsing to 500 pages per query; this is a catalog of available metadata, not every film ever made. MovieX uses a title's poster first, falls back to its backdrop if needed, and requests additional artwork metadata from TMDB when both are missing. If TMDB has no usable image, MovieX displays a branded placeholder.

When an admin loads a movie or series from its TMDB-backed detail-page URL in the media manager, MovieX saves or updates that metadata in the shared database. Saved titles appear in the common catalog, movie/series lists, and title search for every visitor; per-user favorites remain separate.

Users can register and sign in from the page, save favorites, and submit film or series requests. Users can review their request status; admins can accept, reject, or mark a request available from the admin panel. Each account can have up to 20 pending requests, and duplicate pending requests for the same title are blocked.

Signed-in users can add a passkey from the profile menu and use it for passwordless sign-in from the login dialog. Passkey challenges are one-time, expire after five minutes, and are stored server-side; public-key credentials and counters are saved in SQLite or MySQL.

The admin panel is organized into tabs for overview, accounts, reviews, requests, e-mail center, catalog/sources, and admin audit log. It lists accounts with display names, activity counts (saved list entries, watch progress entries, reviews, paired TVs), active session counts, and e-mail notification preference, allows role changes and filtering, can send a password-reset email, can sign a user out of all sessions, and can permanently delete another account. Admins cannot delete their own account from this panel and the last admin account is protected; deleting a user cascades their favorites, watch state, reviews, and shared-list token. Admins can also search, open, and delete community reviews and see review, session, and e-mail counts in the dashboard statistics. The admin panel can associate HTTPS YouTube, MP4, WebM, or external webpage sources with TMDB movies. For TV series, admins can select a TMDB season and episode and save a separate external webpage URL for that episode. Episode webpages are embedded in a restricted sandbox; many websites prohibit iframe embedding, which MovieX cannot override. These source URLs are visible to visitors, so do not save private or temporary signed URLs. Only add media for which you hold distribution rights. The last admin cannot be demoted. Login, registration, and request submissions are rate limited.

Admins can browse and search the shared catalog from the admin panel, select a saved title without importing its link again, and edit its metadata and source links. The duplicate-merge tool can search TMDB for image-bearing movies and series that have not yet been added to the catalog, then keep that image-backed record while merging a saved duplicate into it. Its automatic merge button starts a server-side job immediately, without a second confirmation; the browser can be closed while the server is running. The admin can request cancellation; an operation already in progress may finish and completed merges remain saved. It normalizes titles and release labels, searches up to three TMDB result pages, and requires a complete title match or a one-character typo supported by the same year. Ambiguous, unmatched, and unverified episodes are skipped. Numbered and named episodes are checked against the series' seasons. The admin panel displays progress and the latest 100 detailed events; events are also written to the server console and, while the panel is open, the browser console. One job can run at a time per server process. Job status is kept in memory: a server restart or shutdown interrupts it and clears its status; already completed transactional merges remain saved, and the job can be started again. The manual merge tool also allows selecting a series as the target for a custom movie video. Links, favorites, watch progress, and playback references are preserved. If a selected saved record is missing artwork, its TMDB artwork can be fetched during the merge. Links, seasons/episodes, favorites, watch progress, watched episodes, active playbacks, and queued TV commands are carried over in one transaction before the duplicate record is removed. They can also paste up to 50 TMDB-backed movie or series detail links, one per line, or create a custom film or series without a TMDB page. Custom series episodes are entered one per line as `season|episode|title`. The Videa channel importer accepts public `https://videa.hu/tagok/...` channel URLs and reads up to 500 public video entries per batch. It matches titles to saved catalog records, creates custom records for new titles, and offers a continuation button when more channel pages remain. Hungarian episode labels such as `2. évad 20. rész`, underscored labels such as `..._119_resz`, Roman seasons such as `III. évad 67`, and `S01E02`/`1x02` labels are grouped into seasons; channel-name prefixes in video titles are removed when they match the uploader's name, and duplicate playback links are skipped. It saves Videa's public player URLs and does not download or proxy video files. Videa sources automatically use adblock/popup restrictions in both movie and episode playback; VOE sources always have adblock disabled so their popup controls remain available. Review the import result for skipped items, and only import content for which you hold distribution rights. Signed-in users can mark episodes as watched, filter/search the episode list, and continue from their saved episode or supported native-video timestamp. Episode share links open the selected episode in MovieX. A TV browser can display a short-lived pairing code for a same account signed-in computer to connect the TV. Each account can have up to three active playback sessions; inactive leases expire automatically.

### Self-hosted videos

Admins can upload MP4, WebM, MKV, and MOV files under **Admin → Saját videók**, search and sort the library, copy a `/player?v=…` link, attach a video to a saved movie or TV episode, and delete it after removing its catalog links. To attach a video, first select the title and, for a series, its season and episode under **Források és katalógus**, then return to **Saját videók**. Opening a movie or watching a TV season requires sign-in; a signed-in user with a local player link can watch or download that video. Guests can browse the catalog and view series details. Third-party providers control access to their own URLs, including links previously shared outside MovieX. Only upload content you are authorized to distribute. Uploads are limited to 10 GiB per file. The upload page must remain open until the upload finishes, and interrupted uploads cannot be resumed.

MKV playback is converted on demand into short H.264/AAC HLS segments in memory; no converted movie file is saved and the original stays unchanged. The server must have `ffmpeg` and `ffprobe` on its PATH, with the seekable `fd` protocol, `libx264`, and the AAC encoder available. Install npm dependencies as well, including the locally served `hls.js` player. Playback requires a browser supporting H.264/AAC and Media Source Extensions or native HLS; MOV playback still depends on browser codec support. The first video and audio tracks are used; embedded subtitles and track selection are not supported. Output is limited to 1080p, and seeking starts conversion at the selected segment. Conversion can delay playback and consume significant CPU: at most two segments are transcoded simultaneously per server process, with a temporary error when the limit is reached. Damaged files, unsupported input codecs, missing tools or encoders, and insufficient server resources can still prevent playback; check the visible error and server logs.

Signed-in users can exchange private messages via **Üzenetek**; admins can also start a conversation from **Admin → Fiókok**. Users can be found by their display name, without exposing email addresses; set a display name to be discoverable. Messages are stored indefinitely in the database, including after an account is deleted, and remain visible to the other participant as messages from a deleted user. Back up the database accordingly. While a MovieX playback is active, a new message opens a dismissible chat; browser or third-party player fullscreen can prevent overlays until fullscreen is exited. Messages received while signed out are shown after signing in.

If an incoming private message arrives during an active playback and the browser is in fullscreen, MovieX exits fullscreen before opening the chat. If the browser refuses to exit fullscreen, the chat remains closed and the user is shown an instruction to exit manually. The fullscreen request is attempted once per pending message cycle.

The admin activity view receives live playback positions only from sources MovieX can measure. Native/self-hosted local-video players report their current time; third-party iframe players may deliberately block access, so those entries can remain “idő nem elérhető” until a measurable local source is used.

Files are streamed to `data/films` by default; `LOCAL_VIDEO_DIRECTORY` can select a persistent server-side directory and `LOCAL_VIDEO_MAX_BYTES` can lower the limit. Back up this directory together with the database, make it writable only by the application, and keep it outside public static directories and version control. The hosting platform and any reverse proxy must permit the chosen file size and long uploads, provide sufficient disk space and bandwidth, and pass HTTP Range requests for seeking. A server crash can leave an unreferenced `.upload`, `.uploading` marker, or video file; inspect and remove such files only after verifying they are not in use. A remaining `.uploading` marker prevents its corresponding UUID-named file from being scanned until the marker is removed.

The server also scans `data/films` and its subdirectories every 10 seconds, including while the admin page is closed. By default it scans the configured `LOCAL_VIDEO_DIRECTORY`; use `LOCAL_VIDEO_IMPORT_DIRECTORY` to select a different server directory, such as `/data/films` when that is an absolute path on the server. The admin video page displays the actual server path and offers a manual scan. Copy authorized MP4, WebM, MKV or MOV files there on the server; files changed within the last 10 seconds are deferred until a later scan. Only the file signature is checked, not whether its codec is playable. Matching to a movie or episode is done manually by an admin. Folder videos keep their original path and are never moved or deleted by MovieX; manage those files on the server. Missing or changing files are marked unavailable and existing links remain, becoming usable again if a valid file returns to the same path. Renaming or moving a file creates a new entry and link. Changing the configured import root also creates new entries rather than redirecting old links to different files. If an earlier installation used the previous default `data/film-import`, set `LOCAL_VIDEO_IMPORT_DIRECTORY` to that directory to keep its existing folder-video links available.

Keep the video directories private, persistent, and writable only by trusted server administrators. They must not be public static directories. Symbolic links inside the import directory are not followed. MovieX skips its own managed uploads when scanning the same directory; do not overwrite or replace their UUID-named files, because deleting a managed upload deletes its file. The application needs read access to imported files and directory traversal permission. Changes by other programs can interrupt active playback; do not modify files while they are being viewed. The stability delay cannot guarantee that a paused copy is complete, so copy files under an unsupported temporary extension and rename them after the copy completes. Back up the video directories and the database together. As with uploaded videos, anyone signed in who has a player link can watch or download a folder video.

The upload indicator reports the bytes sent by the browser and warns after 30 seconds without progress. A proxy may buffer those bytes, so 100% is not confirmation of server-side storage; wait for the successful upload message.

## Android and Android TV

Android TV browsers use the TV-specific low-power layout: fewer catalog groups and at most twelve cards per group, no custom cursor overlay, no reveal animations or expensive backdrop effects, and native remote-focus navigation. A touchless large Android browser is also treated as TV. The app still downloads the normal MovieX shell and poster images, so slow Wi-Fi or a weak device can remain a bottleneck; close unused TV apps and use a stable local or fast server connection for the best result.

Chromecast with Google TV and Chromecast browser identifiers such as `CrKey` or `GCast` are explicitly detected as Google TV devices, even when the user agent does not contain the full “Chromecast with Google TV” label.

MovieX is a responsive web app and installable PWA, not a native Android APK. Deploy it at an HTTPS address, then open that address on an Android device in a browser that supports PWA installation. Use the browser menu's **Install app** or **Add to Home screen** action. The service worker caches the app shell; browsing the catalog, signing in, and loading media still require a network connection.

On Android TV and Google TV, open the same HTTPS address in a compatible TV browser. Google TV, Chromecast with Google TV, Android TV, and streaming-box user agents are detected automatically. TV mode enables a custom on-screen cursor, remote-control navigation, and low-power rendering that disables nonessential animations for faster browsing. The custom cursor is always enabled on desktop, phone, and TV platforms, and the native browser cursor is hidden. Browser install prompts are disabled so the browser address-bar install icon does not appear. Browser support and PWA installation options vary by TV model; MovieX does not currently include a separate Android TV app.

## Environment variables

| Variable | Purpose | Default |
|---|---|---|
| `TMDB_ACCESS_TOKEN` | TMDB API v4 read token | unset |
| `PUBLIC_BASE_URL` | Public HTTP(S) origin used for shareable episode links | unset |
| `ADMIN_EMAIL` | Bootstrap admin account | `kellacsati@gmail.com` |
| `ADMIN_PASSWORD` | Bootstrap admin password; 12–128 characters | unset |
| `ADMIN_PASSWORD_RESET_TOKEN` | Optional single-use token to reset the admin password intentionally; 32–256 characters | unset |
| `DB_DRIVER` | Database engine: `sqlite` or `mysql` | `sqlite` |
| `DATABASE_PATH` | SQLite database file path | `data/moviex.sqlite` |
| `MYSQL_HOST` | MySQL server host | `127.0.0.1` |
| `MYSQL_PORT` | MySQL server port | `3306` |
| `MYSQL_USER` | MySQL username | unset |
| `MYSQL_PASSWORD` | MySQL password | unset |
| `MYSQL_DATABASE` | Existing MySQL database name | unset |
| `SMTP_HOST` | SMTP server hostname; leave empty to disable outbound email | unset |
| `SMTP_PORT` | SMTP server port | `587` |
| `SMTP_SECURE` | Use implicit TLS (SMTPS) instead of STARTTLS | `false` |
| `SMTP_USER` | SMTP username | unset |
| `SMTP_PASS` | SMTP password or app password | unset |
| `SMTP_FROM` | Sender address; defaults to `SMTP_USER` | unset |
| `SMTP_FROM_NAME` | Friendly sender name shown in email clients | `MovieX` |
| `PORT` | HTTP server port | `5173` |
| `HOST` | Bind address | `0.0.0.0` |
| `TRUST_PROXY_HOPS` | Number of trusted reverse-proxy hops | `0` |

For production, use HTTPS, set `NODE_ENV=production` so session cookies are Secure, and provide secrets through the host's secret environment settings. The server binds to `0.0.0.0` by default so hosting platforms can reach it; use the port supplied by the host through `PORT`. If the host puts a reverse proxy in front of Node, set `TRUST_PROXY_HOPS` to the number of trusted proxies between the client and the app (commonly `1`). Only trust the actual proxy chain; do not set it to `true` or a larger number just to suppress a warning. Configure a persistent disk for SQLite or backups for MySQL.

## Data source and rights

Film and TV metadata and images are provided by the TMDB API. This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming requires a separate, properly licensed provider.
