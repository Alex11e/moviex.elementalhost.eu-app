const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");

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
  for (const helper of ["search-history.js", "list-backup.js"]) {
    assert.match(server, new RegExp(`\\["/js/${helper}", "js/${helper}"\\]`));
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
