const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

test("seasonal effects are wired through public config, admin settings and user opt-out", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  const effect = fs.readFileSync(path.join(root, "js/site-effects.js"), "utf8");
  const serviceWorker = fs.readFileSync(path.join(root, "service-worker.js"), "utf8");
  assert.match(html, /id="site-effect-overlay"/);
  assert.match(html, /data-admin-section="effects"/);
  assert.match(html, /data-setting="seasonalEffects"/);
  assert.match(app, /moviex-effects-setting/);
  assert.match(app, /\/admin\/site-effects/);
  assert.match(server, /siteEffects: SITE_EFFECTS/);
  assert.match(effect, /requestFullscreen/);
  assert.match(effect, /seasonalEffects/);
  assert.match(effect, /site-effect-ambient/);
  assert.match(effect, /window\.moviexSiteEffects = \{ preview/);
  assert.match(html, /id="site-effects-preview"/);
  assert.match(app, /moviexSiteEffects\.preview/);
  assert.doesNotMatch(effect, /moviex-seasonal-effect-shown/);
  assert.match(effect, /window\.addEventListener\("pageshow"/);
  assert.match(serviceWorker, /js\/site-effects\.js/);
});

test("logout asks for confirmation and API JSON failures report HTML responses safely", () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const publicApi = fs.readFileSync(path.join(root, "js/public-api.js"), "utf8");
  assert.match(app, /window\.confirm\("Biztosan ki szeretnél jelentkezni\?"\)/);
  assert.match(app, /A kiszolgáló HTML-oldalt adott vissza az API-válasz helyett/);
  assert.match(publicApi, /A kiszolgáló HTML-oldalt adott vissza az API-válasz helyett/);
});

test("parent app accepts local video positions and sends them to activity", () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.match(app, /moviex-local-video-position/);
  assert.match(app, /latestLocalVideoPosition/);
  assert.match(app, /document\.querySelector\("#watch-player-frame"\)[\s\S]*?\.querySelector\("iframe"\)/);
  assert.match(app, /currentPlaybackContext/);
});

test("admin video navigation shows the upload panel and selected target", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.match(html, /data-admin-section="videos"/);
  assert.match(html, /data-admin-panel="videos"[\s\S]*?id="local-video-upload-form"/);
  assert.match(html, /data-admin-jump="sources"/);
  const panels = ["overview", "sources", "videos"].map((name) => ({
    dataset: { adminPanel: name }, hidden: false
  }));
  const nav = ["overview", "sources", "videos"].map((name) => ({
    dataset: { adminSection: name },
    classList: { toggle(_name, active) { this.active = active; } },
    setAttribute() {}, removeAttribute() {}
  }));
  const target = { textContent: "" };
  const content = { scrollTop: 50 };
  const fields = { "#local-video-target": target, "#media-season": { value: "2" }, "#media-episode": { value: "3" } };
  const context = vm.createContext({
    selectedMediaTitle: { title: "Sorozat", mediaType: "tv" },
    document: {
      querySelectorAll: (selector) => selector === "[data-admin-panel]" ? panels : nav,
      querySelector: (selector) => selector === ".admin-content" ? content : fields[selector]
    }
  });
  vm.runInContext(app.slice(app.indexOf("function showAdminSection("), app.indexOf("async function loadAdminPanel()")), context);
  vm.runInContext(app.slice(app.indexOf("function renderLocalVideoTarget()"), app.indexOf("async function loadLocalVideoLibrary(")), context);
  context.showAdminSection("videos");
  assert.equal(panels[0].hidden, true);
  assert.equal(panels[1].hidden, true);
  assert.equal(panels[2].hidden, false);
  assert.equal(nav[2].classList.active, true);
  assert.equal(content.scrollTop, 0);
  assert.equal(target.textContent, "Kiválasztott adatlap: Sorozat · 2. évad, 3. epizód");
  context.selectedMediaTitle = null;
  context.showAdminSection("videos");
  assert.match(target.textContent, /előbb válassz egy adatlapot/);
});

test("activity filter replaces stale responses when the selected user changes", async () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const handlers = {};
  const filter = { value: "1", addEventListener: (_event, handler) => { handlers.change = handler; } };
  const list = () => ({
    children: [], textContent: "",
    replaceChildren() { this.children = []; this.textContent = ""; },
    append(child) { this.children.push(child); }
  });
  const active = list();
  const events = list();
  const fields = {
    "#admin-activity-user": filter, "#admin-activity-active": active, "#admin-activity-events": events,
    "#admin-activity-error": { hidden: true },
    "#admin-activity-more": { hidden: true, addEventListener() {} },
    "#refresh-admin-activity": { addEventListener() {} }
  };
  const requests = [];
  const context = vm.createContext({
    currentUser: { id: 9, role: "admin" }, adminDialog: { open: true }, URLSearchParams,
    document: {
      querySelector: (selector) => fields[selector],
      createElement: () => ({ textContent: "" })
    },
    formatPlaybackPosition: (position) => String(position),
    requestApi: (url) => new Promise((resolve) => requests.push({ url, resolve }))
  });
  vm.runInContext(app.slice(app.indexOf("function showAdminSection("), app.indexOf("async function loadAdminPanel()")), context);
  const first = context.loadAdminActivity();
  filter.value = "2";
  handlers.change();
  assert.equal(requests[0].url, "/admin/activity?userId=1");
  assert.equal(requests[1].url, "/admin/activity?userId=2");
  requests[1].resolve({ active: [{ displayName: "Második", title: "Film", season: null, position: 30 }], events: [], hasMore: false });
  await new Promise(setImmediate);
  requests[0].resolve({ active: [{ displayName: "Első", title: "Régi", season: null, position: 1 }], events: [], hasMore: false });
  await first;
  assert.equal(active.children.length, 1);
  assert.match(active.children[0].textContent, /Második · Film/);
});

test("admin can inspect recent merge events without interpreting their text as markup", async () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const log = { replaceChildren(...children) { this.children = children; } };
  const panel = { hidden: true };
  const fields = {
    "#catalog-merge-auto": {}, "#catalog-merge-auto-status": {},
    "#catalog-merge-cancel": {},
    "#catalog-merge-log-panel": panel, "#catalog-merge-log": log
  };
  const context = vm.createContext({
    catalogMergePollTimer: null, catalogMergeSeenJob: null, catalogMergeSeenSequence: 0,
    catalogMergeAppliedJob: null, currentUser: null, clearTimeout,
    console: { info() {}, error() {} },
    document: {
      querySelector: (selector) => fields[selector],
      createElement: () => ({ textContent: "" })
    },
    requestApi: async () => ({ job: {
      id: "job", phase: "completed", merged: 0, skipped: 0, failed: 0,
      failureExamples: [], skippedExamples: [], mappings: [],
      events: [{ sequence: 1, time: "2026-01-01", event: "skipped", title: "<img>" }]
    } })
  });
  vm.runInContext(app.slice(app.indexOf("async function refreshCatalogMergeJob()"),
    app.indexOf("async function autoMergeCatalogDuplicates()")), context);
  await context.refreshCatalogMergeJob();
  assert.equal(panel.hidden, false);
  assert.equal(log.children.length, 1);
  assert.match(log.children[0].textContent, /skipped.*<img>/);
});

test("video upload progress shows transferred and total bytes", () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const progress = { value: 0 };
  let status;
  let request;
  class FakeRequest {
    constructor() {
      request = this;
      this.upload = { addEventListener: (_name, listener) => { this.onProgress = listener; } };
    }
    open() {}
    setRequestHeader() {}
    addEventListener() {}
    send() {}
  }
  const context = vm.createContext({
    XMLHttpRequest: FakeRequest, API_BASE: "/api",
    setTimeout: () => 1, clearTimeout: () => {},
    document: { querySelector: () => progress },
    localVideoStatus: (value) => { status = value; }
  });
  vm.runInContext(app.slice(app.indexOf("function uploadLocalVideo(file)"),
    app.indexOf("async function attachLocalVideoToTitle(")), context);
  context.uploadLocalVideo({ name: "test.mp4" });
  request.onProgress({ lengthComputable: true, loaded: 1048576, total: 2097152 });
  assert.equal(progress.value, 50);
  assert.equal(status, "Feltöltés: 50.0% · 1.0 / 2.0 MB");
  request.onProgress({ lengthComputable: true, loaded: 4.6 * 1048576, total: 1404.6 * 1048576 });
  assert.equal(progress.value, 0.3);
  assert.equal(status, "Feltöltés: 0.3% · 4.6 / 1404.6 MB");
});

test("video upload reports inactivity without aborting and clears its timer on completion", async () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  let request;
  let status;
  let nextTimer = 0;
  const timers = new Map();
  class FakeRequest {
    constructor() {
      request = this;
      this.listeners = {};
      this.upload = { addEventListener: (_name, listener) => { this.onProgress = listener; } };
    }
    open() {}
    setRequestHeader() {}
    addEventListener(name, listener) { this.listeners[name] = listener; }
    send() {}
  }
  const context = vm.createContext({
    XMLHttpRequest: FakeRequest, API_BASE: "/api",
    document: { querySelector: () => ({}) },
    localVideoStatus: (value) => { status = value; },
    setTimeout: (callback, delay) => {
      assert.equal(delay, 30000);
      timers.set(++nextTimer, callback);
      return nextTimer;
    },
    clearTimeout: (id) => timers.delete(id)
  });
  vm.runInContext(app.slice(app.indexOf("function uploadLocalVideo(file)"),
    app.indexOf("async function attachLocalVideoToTitle(")), context);
  const upload = context.uploadLocalVideo({ name: "test.mp4" });
  timers.get(nextTimer)();
  assert.match(status, /30 másodperce nem haladt/);
  request.onProgress({ lengthComputable: true, loaded: 10, total: 10 });
  assert.equal(timers.size, 1);
  timers.get(nextTimer)();
  assert.match(status, /szerver még menti/);
  request.status = 201;
  request.responseText = '{"video":{"id":"ok"}}';
  request.listeners.load();
  assert.equal((await upload).id, "ok");
  assert.equal(timers.size, 0);
});

test("private requests can opt out of GET deduplication across account changes", async () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const pending = [];
  const context = vm.createContext({
    API_BASE: "/api", window: {}, getPublicApiCacheTtl: () => 0,
    fetch: (_url, options) => new Promise((resolve) => pending.push({ resolve, options }))
  });
  vm.runInContext(app.slice(app.indexOf("async function requestApi("),
    app.indexOf("function getVisibleFilms()")), context);
  const first = context.requestApi("/messages/conversations", { deduplicate: false });
  const second = context.requestApi("/messages/conversations", { deduplicate: false });
  assert.equal(pending.length, 2);
  assert.equal("deduplicate" in pending[0].options, false);
  pending[0].resolve({ ok: true, json: async () => ({ owner: "first" }) });
  pending[1].resolve({ ok: true, json: async () => ({ owner: "second" }) });
  assert.equal((await first).owner, "first");
  assert.equal((await second).owner, "second");
});

test("server exposes watch progress deletion and season watched endpoints", () => {
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  assert.match(server, /app\.delete\("\/api\/watch-progress", requireAuth/);
  assert.match(server, /app\.delete\("\/api\/watch-progress\/:mediaType\/:tmdbId", requireAuth/);
  assert.match(server, /app\.put\("\/api\/watched-episodes\/season", requireAuth/);
  assert.match(server, /DELETE FROM watch_progress WHERE user_id = \? AND media_type = \? AND tmdb_id = \?/);
  assert.match(server, /DELETE FROM watched_episodes[\s\S]*?media_type = 'tv' AND tmdb_id = \? AND season_number = \?/);
});

test("server and service worker serve the new frontend helper modules", () => {
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const serviceWorker = fs.readFileSync(path.join(root, "service-worker.js"), "utf8");
  for (const helper of ["search-history.js", "list-backup.js", "library.js"]) {
    const serverMapping = helper === "list-backup.js"
      ? `["/js/${helper}", "APP/ui/${helper}"]`
      : `["/js/${helper}", "js/${helper}"]`;
    assert.ok(server.includes(serverMapping), `${helper} should be served from its shared source`);
    assert.match(html, new RegExp(`src="\\./js/${helper}"`));
    assert.match(serviceWorker, new RegExp(`\\./js/${helper}`));
  }
});

test("frontend wires search history, saved list backup and continue clearing", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  assert.match(html, /id="search-recent"/);
  assert.match(html, /id="clear-continue-watching"/);
  assert.match(html, /id="export-saved-list"/);
  assert.match(html, /id="import-saved-list"/);
  assert.match(app, /moviexSearchHistory/);
  assert.match(app, /renderSearchRecent/);
  assert.match(app, /clearAllWatchProgress/);
  assert.match(app, /requestApi\("\/watch-progress", \{ method: "DELETE" \}\)/);
  assert.match(app, /moviexListBackup\.buildExport/);
  assert.match(app, /moviexListBackup\.parseImport/);
  assert.match(css, /\.search-recent\s*\{/);
});

test("frontend supports season toggling, palette keyboard navigation and recap title counts", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.match(html, /id="watch-season-toggle"/);
  assert.match(app, /async function toggleWatchSeason/);
  assert.match(app, /\/watched-episodes\/season/);
  assert.match(app, /recap-movie-count/);
  assert.match(app, /recap-tv-count/);
  assert.match(app, /event\.key === "ArrowDown" \|\| event\.key === "ArrowUp"/);
  assert.match(app, /function navigateToView/);
  assert.match(app, /openSettingsDialog\(/);
});

test("database schemas include display names, reviews and shared lists", () => {
  const db = fs.readFileSync(path.join(root, "db.js"), "utf8");
  assert.match(db, /display_name TEXT NOT NULL DEFAULT ''/);
  assert.match(db, /display_name VARCHAR\(40\) NOT NULL DEFAULT ''/);
  assert.match(db, /CREATE TABLE IF NOT EXISTS reviews/);
  assert.match(db, /CREATE TABLE IF NOT EXISTS shared_lists/);
  assert.match(db, /ADD COLUMN display_name/);
});

test("server exposes account, review, shared-list and admin management endpoints", () => {
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  assert.match(server, /app\.patch\("\/api\/auth\/me", requireAuth/);
  assert.match(server, /app\.post\("\/api\/auth\/change-password", requireAuth/);
  assert.match(server, /app\.get\("\/api\/auth\/sessions", requireAuth/);
  assert.match(server, /app\.delete\("\/api\/auth\/sessions", requireAuth/);
  assert.match(server, /app\.get\("\/api\/reviews\/mine", requireAuth/);
  assert.match(server, /app\.get\("\/api\/reviews\/:mediaType\/:tmdbId"/);
  assert.match(server, /app\.put\("\/api\/reviews\/:mediaType\/:tmdbId", requireAuth/);
  assert.match(server, /app\.delete\("\/api\/reviews\/:mediaType\/:tmdbId", requireAuth/);
  assert.match(server, /app\.get\("\/api\/community\/top"/);
  assert.match(server, /app\.get\("\/api\/shared-list", requireAuth/);
  assert.match(server, /app\.post\("\/api\/shared-list", requireAuth/);
  assert.match(server, /app\.get\("\/api\/shared-list\/:token"/);
  assert.match(server, /app\.post\("\/api\/admin\/users\/:id\/logout", requireAdmin/);
  assert.match(server, /app\.delete\("\/api\/admin\/users\/:id", requireAdmin/);
  assert.match(server, /app\.get\("\/api\/admin\/reviews", requireAdmin/);
  assert.match(server, /app\.delete\("\/api\/admin\/reviews\/:userId\/:mediaType\/:tmdbId", requireAdmin/);
});

test("Netflix-style discovery features and public API caching are wired", () => {
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const serviceWorker = fs.readFileSync(path.join(root, "service-worker.js"), "utf8");

  assert.match(server, /\["\/js\/recommendations\.js", "js\/recommendations\.js"\]/);
  assert.match(html, /src="\.\/js\/recommendations\.js"/);
  assert.match(serviceWorker, /\.\/js\/recommendations\.js/);
  assert.match(html, /id="dialog-match"/);
  assert.match(html, /id="dialog-similar"/);
  assert.match(html, /id="dialog-similar-list"/);
  assert.match(app, /function renderDialogMatch\(/);
  assert.match(app, /function renderSimilarTitles\(/);
  assert.match(app, /Top 10 ezen a héten/);
  assert.match(app, /function getPublicApiCacheTtl\(/);
  assert.match(app, /window\.moviexRequestJson\(`\$\{API_BASE\}\$\{path\}`/);
  assert.match(app, /class="card-rank"/);
  assert.match(css, /\.card-rank\s*\{/);
  assert.match(css, /\.dialog-match\s*\{/);
  assert.match(css, /\.similar-list\s*\{/);
  assert.match(css, /\.similar-card\s*\{/);
  assert.match(server, /tmdb_stale_fallback/);
  assert.match(server, /app\.get\("\/api\/artwork\/:mediaType\/:tmdbId"[\s\S]*?Cache-Control[\s\S]*?max-age=3600/);
});

test("mood filtering, movie-night picker, details status and recap genre map are wired", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const recap = fs.readFileSync(path.join(root, "js", "recap.js"), "utf8");

  assert.match(html, /id="mood-chips"/);
  assert.match(html, /data-mood="thrilling"/);
  assert.match(html, /id="hero-pick"/);
  assert.match(html, /data-open-picker/);
  assert.match(html, /id="pick-dialog"/);
  assert.match(html, /id="pick-mood"/);
  assert.match(html, /id="pick-saved-only"/);
  assert.match(html, /id="dialog-status"/);
  assert.match(html, /id="recap-genre-map"/);
  assert.match(app, /function renderMoviePick\(/);
  assert.match(app, /function openMoviePicker\(/);
  assert.match(app, /function getPickerCandidates\(/);
  assert.match(app, /matchesMood\(item, mood\)/);
  assert.match(app, /function prefetchFilmDetails\(/);
  assert.match(app, /scheduleFilmDetailsPrefetch/);
  assert.match(app, /function syncDialogListControls\(/);
  assert.match(app, /function renderRecapGenreMap\(/);
  assert.match(app, /Ma estére választó/);
  assert.match(css, /\.mood-chip\s*\{/);
  assert.match(css, /\.pick-result\s*\{/);
  assert.match(css, /\.recap-genre-track\s*\{/);
  assert.match(css, /\.dialog-status\s*\{/);
  assert.match(recap, /genreBreakdown/);
});

test("active filter chips, match sorting, per-item continue removal and cast credits are wired", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");

  assert.match(html, /id="active-filters"/);
  assert.match(html, /<option value="match">Egyezés szerint<\/option>/);
  assert.match(html, /id="dialog-cast"/);
  assert.match(html, /id="dialog-cast-list"/);
  assert.match(app, /function getActiveFilterEntries\(/);
  assert.match(app, /function renderActiveFilters\(/);
  assert.match(app, /function clearSingleFilter\(/);
  assert.match(app, /function resetFiltersAndSearch\(/);
  assert.match(app, /sortBy === "match"/);
  assert.match(app, /function removeWatchProgressItem\(/);
  assert.match(app, /data-remove-continue/);
  assert.match(app, /function renderDialogCredits\(/);
  assert.match(app, /renderDialogCredits\(details\)/);
  assert.match(server, /append_to_response: "credits,watch\/providers"/);
  assert.match(server, /const crewRoleLabels = \{/);
  assert.match(server, /\bcast,\s*\n\s*crew,/);
  assert.match(css, /\.active-filter-chip\s*\{/);
  assert.match(css, /\.continue-watch-remove\s*\{/);
  assert.match(css, /\.cast-list\s*\{/);
  assert.match(css, /\.cast-card\s*\{/);
});

test("filter presets, unseen recommendations, picker unseen toggle and details resume are wired", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");

  assert.match(html, /id="filter-presets"/);
  assert.match(html, /id="filter-preset-dialog"/);
  assert.match(html, /id="filter-preset-name"/);
  assert.match(html, /id="pick-unseen"/);
  assert.match(html, /id="dialog-continue"/);
  assert.match(app, /function loadFilterPresets\(/);
  assert.match(app, /function persistFilterPresets\(/);
  assert.match(app, /function captureCurrentFilters\(/);
  assert.match(app, /function applyFilterPreset\(/);
  assert.match(app, /function renderFilterPresets\(/);
  assert.match(app, /function openFilterPresetDialog\(/);
  assert.match(app, /function saveFilterPresetFromForm\(/);
  assert.match(app, /function deleteFilterPreset\(/);
  assert.match(app, /data-save-filter-preset/);
  assert.match(app, /data-apply-preset/);
  assert.match(app, /function getUnseenRecommendations\(/);
  assert.match(app, /Neked, még nem látottakból/);
  assert.match(app, /function syncDialogProgressControls\(/);
  assert.match(app, /data-resume-details/);
  assert.match(app, /#pick-unseen/);
  assert.match(css, /\.filter-preset-chip\s*\{/);
  assert.match(css, /\.preset-name-field\s*\{/);
  assert.match(css, /\.pick-toggles\s*\{/);
});

test("taste profile settings feed favorite genres into recommendations", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const recommendations = fs.readFileSync(path.join(root, "js", "recommendations.js"), "utf8");

  assert.match(html, /data-settings-tab="taste"/);
  assert.match(html, /data-settings-panel="taste"/);
  assert.match(html, /data-taste-genre="Sci-fi"/);
  assert.match(html, /id="taste-summary"/);
  assert.match(app, /favoriteGenres/);
  assert.match(app, /function renderTasteGenres\(/);
  assert.match(app, /tasteGenres/);
  assert.match(app, /data-taste-genre/);
  assert.match(app, /Ízlés beállítása/);
  assert.match(app, /favoriteGenres: settings\.favoriteGenres/);
  assert.match(app, /function getPersonalizedRecommendations\(\)\s*\{[\s\S]*?getUserGenrePreferences\(\)/);
  assert.match(css, /\.taste-genre-chip\s*\{/);
  assert.match(recommendations, /favoriteGenres/);
});

test("shareable filter links, daily pick and watch providers are wired", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");

  assert.match(html, /id="daily-pick"/);
  assert.match(html, /id="daily-pick-card"/);
  assert.match(html, /id="dialog-providers"/);
  assert.match(html, /id="dialog-provider-list"/);
  assert.match(html, /id="dialog-provider-link"/);
  assert.match(app, /function restoreFiltersFromUrl\(/);
  assert.match(app, /parseFilterQuery/);
  assert.match(app, /buildFilterQuery/);
  assert.match(app, /function copyFilterLink\(/);
  assert.match(app, /data-copy-filter-link/);
  assert.match(app, /function getDailyPickFilm\(/);
  assert.match(app, /function renderDailyPick\(/);
  assert.match(app, /pickDailyTitle/);
  assert.match(app, /function renderDialogProviders\(/);
  assert.match(app, /renderDialogProviders\(details\.watchProviders\)/);
  assert.match(server, /function normalizeWatchProviders\(/);
  assert.match(server, /watchProviders: normalizeWatchProviders\(details\["watch\/providers"\]\)/);
  assert.match(server, /append_to_response: "credits,watch\/providers"/);
  assert.match(css, /\.daily-pick-card\s*\{/);
  assert.match(css, /\.provider-chip\s*\{/);
  assert.match(css, /\.copy-filter-link\s*\{/);
});

test("my reviews, saved summary and taste-based home rows are wired", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const library = fs.readFileSync(path.join(root, "js", "library.js"), "utf8");

  assert.match(html, /data-profile-action="reviews"/);
  assert.match(html, /id="my-reviews-dialog"/);
  assert.match(html, /id="my-reviews-summary"/);
  assert.match(html, /id="my-reviews-search"/);
  assert.match(html, /id="my-reviews-list"/);
  assert.match(html, /id="saved-summary"/);
  assert.match(app, /function renderMyReviews\(/);
  assert.match(app, /async function loadMyReviews\(/);
  assert.match(app, /requestApi\("\/reviews\/mine"\)/);
  assert.match(app, /function deleteMyReview\(/);
  assert.match(app, /function openReviewTitle\(/);
  assert.match(app, /data-review-delete/);
  assert.match(app, /function renderSavedSummary\(/);
  assert.match(app, /data-saved-summary-filter/);
  assert.match(app, /function getRewatchTitles\(/);
  assert.match(app, /Nézd meg újra/);
  assert.match(app, /function getBecauseYouWatched\(/);
  assert.match(app, /Mert ezt nézted/);
  assert.match(app, /moviexLibrary/);
  assert.match(library, /getStatusCounts/);
  assert.match(library, /getCompletionPercent/);
  assert.match(library, /getWatchedTitles/);
  assert.match(library, /pickTasteAnchor/);
  assert.match(css, /\.saved-summary\s*\{/);
  assert.match(css, /\.saved-progress\s*\{/);
  assert.match(css, /\.saved-stat\s*\{/);
  assert.match(css, /\.my-reviews-dialog\s*\{/);
  assert.match(css, /\.my-review-item\s*\{/);
});

test("database schemas include email preferences, delivery log and admin audit log", () => {
  const db = fs.readFileSync(path.join(root, "db.js"), "utf8");
  assert.match(db, /email_notifications INTEGER NOT NULL DEFAULT 1/);
  assert.match(db, /email_notifications TINYINT UNSIGNED NOT NULL DEFAULT 1/);
  assert.match(db, /ADD COLUMN email_notifications INTEGER NOT NULL DEFAULT 1/);
  assert.match(db, /ADD COLUMN email_notifications TINYINT UNSIGNED NOT NULL DEFAULT 1/);
  assert.match(db, /CREATE TABLE IF NOT EXISTS email_log/);
  assert.match(db, /CREATE TABLE IF NOT EXISTS admin_audit_log/);
  assert.match(db, /status IN \('sent', 'failed', 'skipped'\)/);
  assert.match(db, /status ENUM\('sent', 'failed', 'skipped'\)/);
});

test("server exposes SMTP templates, email preferences, admin email center and audit endpoints", () => {
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  assert.match(server, /SMTP_FROM_NAME/);
  assert.match(server, /function emailLayout\(/);
  assert.match(server, /function buildWelcomeEmail\(/);
  assert.match(server, /function buildPasswordChangedEmail\(/);
  assert.match(server, /INSERT INTO email_log/);
  assert.match(server, /INSERT INTO admin_audit_log/);
  assert.match(server, /app\.patch\("\/api\/auth\/me"[\s\S]*?emailNotifications/);
  assert.match(server, /app\.get\("\/api\/admin\/email", requireAdmin/);
  assert.match(server, /app\.post\("\/api\/admin\/email\/test", requireAdmin, adminEmailRateLimit/);
  assert.match(server, /app\.post\("\/api\/admin\/email\/broadcast", requireAdmin, adminEmailRateLimit/);
  assert.match(server, /app\.post\("\/api\/admin\/users\/:id\/send-password-reset", requireAdmin, adminEmailRateLimit/);
  assert.match(server, /app\.get\("\/api\/admin\/audit", requireAdmin/);
  assert.match(server, /recordAdminAudit\(request\.user, "email\.test"/);
  assert.match(server, /recordAdminAudit\(\s*request\.user,\s*"email\.broadcast"/);
  assert.match(server, /recordAdminAudit\(request\.user, "user\.role"/);
});

test("frontend wires the tabbed admin center, email center, audit log and account email toggle", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  assert.match(html, /data-admin-panel="overview"/);
  assert.match(html, /data-admin-panel="accounts"/);
  assert.match(html, /data-admin-panel="reviews"/);
  assert.match(html, /data-admin-panel="email"/);
  assert.match(html, /data-admin-panel="sources"/);
  assert.match(html, /data-admin-panel="audit"/);
  assert.match(html, /id="admin-email-test-form"/);
  assert.match(html, /id="admin-email-broadcast-form"/);
  assert.match(html, /id="admin-user-role-filter"/);
  assert.match(html, /id="admin-review-search"/);
  assert.match(html, /id="account-email-notifications"/);
  assert.match(app, /function showAdminSection\(/);
  assert.match(app, /\/admin\/email\/test/);
  assert.match(app, /\/admin\/email\/broadcast/);
  assert.match(app, /\/admin\/audit/);
  assert.match(app, /\/send-password-reset/);
  assert.match(app, /emailNotifications/);
  assert.match(css, /\.admin-shell\s*\{/);
  assert.match(css, /\.admin-email-overview\s*\{/);
  assert.match(css, /\.admin-email-forms\s*\{/);
  assert.match(css, /\.admin-audit-item\s*\{/);
  assert.match(css, /\.account-checkbox\s*\{/);
});

test("frontend wires account settings, reviews, shared lists and admin actions", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  assert.match(html, /data-settings-tab="account"/);
  assert.match(html, /id="account-display-name-form"/);
  assert.match(html, /id="account-password-form"/);
  assert.match(html, /id="dialog-reviews"/);
  assert.match(html, /id="review-form"/);
  assert.match(html, /id="shared-list-dialog"/);
  assert.match(html, /id="create-shared-list"/);
  assert.match(app, /function loadAccountSettings/);
  assert.match(app, /\/auth\/change-password/);
  assert.match(app, /\/reviews\/\$\{encodeURIComponent\(film\.mediaType\)\}/);
  assert.match(app, /\/community\/top/);
  assert.match(app, /Közösségi kedvencek/);
  assert.match(app, /function loadSharedListState/);
  assert.match(app, /function openSharedListFromUrl/);
  assert.match(app, /\/admin\/reviews/);
  assert.match(app, /data-admin-user-delete/);
  assert.match(css, /\.dialog-reviews\s*\{/);
  assert.match(css, /\.shared-list-item\s*\{/);
});

test("provider browsing, admin diagnostics and enhanced screen sharing are wired", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  const screenShareServer = fs.readFileSync(path.join(root, "screen-share.js"), "utf8");
  const screenShareClient = fs.readFileSync(path.join(root, "js", "screen-share.js"), "utf8");

  assert.match(server, /TMDB_WATCH_REGION/);
  assert.match(server, /function normalizeProviderList\(/);
  assert.match(server, /app\.get\("\/api\/providers", async/);
  assert.match(server, /app\.get\("\/api\/providers\/:providerId\/titles", async/);
  assert.match(server, /with_watch_providers: String\(providerId\)/);
  assert.match(server, /watch_region: WATCH_REGION/);
  assert.match(server, /app\.get\("\/api\/admin\/diagnostics", requireAdmin/);
  assert.match(server, /screenShareRouter\.getStats/);
  assert.match(server, /tmdbConfigured: Boolean\(TMDB_ACCESS_TOKEN\)/);
  assert.match(server, /id: Number\.isSafeInteger\(Number\(provider\.provider_id\)\)/);
  assert.match(screenShareServer, /function parseIceUrlList\(/);
  assert.match(screenShareServer, /router\.get\("\/api\/screen-share\/config", requireAuth/);
  assert.match(screenShareServer, /router\.getStats = getStats/);
  assert.match(screenShareServer, /session\.audio = request\.body\?\.audio === true/);
  assert.match(screenShareServer, /auto_accept/);
  assert.match(screenShareServer, /auto_hide_indicator/);
  assert.match(screenShareServer, /indicator_hide_seconds/);
  assert.match(screenShareServer, /auto_content_only/);
  assert.match(screenShareServer, /\/api\/screen-share\/requests\/:id\/call/);
  assert.match(screenShareServer, /function callView\(session, side\)/);

  const dbSource = fs.readFileSync(path.join(root, "db.js"), "utf8");
  assert.match(dbSource, /auto_accept INTEGER NOT NULL DEFAULT 1/);
  assert.match(dbSource, /auto_hide_indicator INTEGER NOT NULL DEFAULT 1/);
  assert.match(dbSource, /indicator_hide_seconds INTEGER NOT NULL DEFAULT 4/);
  assert.match(dbSource, /auto_content_only INTEGER NOT NULL DEFAULT 1/);
  assert.match(dbSource, /auto_content_only TINYINT UNSIGNED NOT NULL DEFAULT 1/);
  assert.match(dbSource, /ALTER TABLE screen_share_preferences ADD COLUMN auto_accept/);
  assert.match(dbSource, /ALTER TABLE screen_share_preferences ADD COLUMN auto_content_only/);

  assert.match(html, /id="provider-filter"/);
  assert.match(html, /id="provider-browse-info"/);
  assert.match(html, /id="screen-share-audio-toggle"/);
  assert.match(html, /id="screen-share-viewer-stats"/);
  assert.match(html, /id="screen-share-viewer-mute"/);
  assert.match(html, /id="screen-share-viewer-fullscreen"/);
  assert.match(html, /id="screen-share-viewer-pip"/);
  assert.match(html, /id="screen-share-viewer-call"/);
  assert.match(html, /id="screen-share-viewer-show-controls"/);
  assert.match(html, /id="screen-share-call-dialog"/);
  assert.match(html, /id="screen-share-call-bar"/);
  assert.match(html, /id="screen-share-indicator-hide"/);
  assert.match(html, /id="screen-share-restore"/);
  assert.match(html, /id="account-screen-share-auto-accept"/);
  assert.match(html, /id="account-screen-share-auto-hide"/);
  assert.match(html, /id="account-screen-share-hide-seconds"/);
  assert.match(html, /id="account-screen-share-auto-content"/);
  assert.match(html, /id="admin-tmdb-health"/);
  assert.match(html, /id="admin-region-health"/);
  assert.match(html, /id="admin-database-health"/);
  assert.match(html, /id="admin-screen-share-health"/);

  assert.match(app, /async function loadProviderOptions\(/);
  assert.match(app, /async function loadProviderTitles\(/);
  assert.match(app, /function renderProviderBrowseInfo\(/);
  assert.match(app, /function isProviderBrowseActive\(/);
  assert.match(app, /function syncProviderSelect\(/);
  assert.match(app, /data-provider-link/);
  assert.match(app, /chip\.dataset\.providerLink = String\(providerId\)/);
  assert.match(app, /provider: providerFilter/);
  assert.match(app, /async function refreshAdminDiagnostics\(/);
  assert.match(app, /requestApi\("\/admin\/diagnostics"\)/);
  assert.match(screenShareClient, /\/screen-share\/config/);
  assert.match(screenShareClient, /function captureDisplay\(wantsAudio\)/);
  assert.match(screenShareClient, /function updateViewerStats\(item\)/);

  assert.match(screenShareClient, /loadIceConfig/);
  assert.match(screenShareClient, /iceGatheringState !== "complete"/);
  assert.match(screenShareClient, /audio: wantsAudio/);
  assert.match(screenShareClient, /requestFullscreen/);
  assert.match(screenShareClient, /updateViewerStats/);
  assert.match(screenShareClient, /function beginShare\(/);
  assert.match(screenShareClient, /function scheduleIndicatorHide\(/);
  assert.match(screenShareClient, /function setViewerContentOnly\(/);
  assert.match(screenShareClient, /function startVoiceCall\(/);
  assert.match(screenShareClient, /function acceptIncomingCall\(/);
  assert.match(screenShareClient, /function handleCallState\(/);
  assert.match(screenShareClient, /requestPictureInPicture/);
  assert.match(screenShareClient, /autoContentOnly/);
  assert.match(css, /\.provider-browse-summary\s*\{/);
  assert.match(css, /\.screen-share-viewer-controls\s*\{/);
  assert.match(css, /\.screen-share-audio-toggle\s*\{/);
  assert.match(css, /\.screen-share-restore\s*\{/);
  assert.match(css, /\.screen-share-call-bar\s*\{/);
  assert.match(css, /#screen-share-viewer\.is-content-only\s*\{/);
  assert.match(css, /\.admin-diagnostics\s*\{/);
});

test("MySQL backup tools and admin panel filters are wired", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  const backupManager = fs.readFileSync(path.join(root, "mysql-backup.js"), "utf8");
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

  assert.match(server, /app\.post\("\/api\/admin\/mysql-backups\/verify", requireAdmin/);
  assert.match(server, /app\.delete\("\/api\/admin\/mysql-backups\/:name", requireAdmin/);
  assert.match(server, /app\.get\("\/api\/admin\/mysql-backups\/:name\/download", requireAdmin/);
  assert.match(server, /mysqlBackup\.deleteBackup/);
  assert.match(server, /mysqlBackup\.verifyBackup/);
  assert.match(server, /mysqlBackup\.getBackup/);
  assert.match(server, /backup_in_progress/);
  assert.match(server, /Content-Disposition/);
  assert.match(server, /backupCount/);
  assert.match(server, /nodeVersion: process\.version/);
  assert.match(server, /lastBackupSizeBytes/);
  assert.match(server, /createReadStream/);
  assert.match(backupManager, /async function verifyBackup\(/);
  assert.match(backupManager, /async function deleteBackup\(/);
  assert.match(backupManager, /async function getBackup\(/);
  assert.match(backupManager, /function backupError\(/);
  assert.match(backupManager, /state\.lastError/);
  assert.match(backupManager, /checksum: sha256\(sql\)/);
  assert.match(backupManager, /mysql-backup-dump/);
  assert.match(backupManager, /mysql_backup_driver_fallback/);
  assert.match(backupManager, /isMissingExecutable/);
  assert.match(server, /mysqlBackup\.getBackup/);
  assert.match(packageJson.scripts.build, /mysql-backup\.js/);
  assert.match(packageJson.scripts.build, /mysql-backup-dump\.js/);

  assert.match(html, /id="admin-backup-health"/);
  assert.match(html, /id="mysql-backup-last"/);
  assert.match(html, /id="mysql-backup-next"/);
  assert.match(html, /id="mysql-backup-total"/);
  assert.match(html, /id="mysql-backup-count"/);
  assert.match(html, /id="mysql-backup-last-error"/);
  assert.match(html, /id="admin-request-search"/);
  assert.match(html, /id="admin-request-status-filter"/);
  assert.match(html, /id="admin-request-count"/);
  assert.match(html, /id="admin-review-rating-filter"/);
  assert.match(html, /id="admin-review-count"/);
  assert.match(html, /id="admin-audit-search"/);
  assert.match(html, /id="admin-audit-count"/);

  assert.match(app, /function formatBackupBytes\(/);
  assert.match(app, /function formatBackupDate\(/);
  assert.match(app, /\/admin\/mysql-backups\/verify/);
  assert.match(app, /method: "DELETE"/);
  assert.match(app, /admin-backup-actions/);
  assert.match(app, /function renderAdminRequests\(/);
  assert.match(app, /function renderAdminReviews\(/);
  assert.match(app, /admin-review-rating-filter/);
  assert.match(app, /admin-request-status-filter/);
  assert.match(app, /admin-audit-search/);
  assert.match(app, /"mysql_backup\.delete":/);
  assert.match(css, /\.admin-backup-actions\s*\{/);
  assert.match(css, /\.admin-backup-row\s*\{/);
});
