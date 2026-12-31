"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");

test("native playback helpers validate sources and mirror the web sandbox policy", () => {
  const source = read("APP", "ui", "playback-utils.js");
  const window = {};
  vm.runInNewContext(source, { window, URL });
  const playback = window.moviexNativePlayback;
  assert.ok(playback);

  const youtube = playback.validatePlayableLink({
    playerType: "youtube",
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  });
  assert.equal(youtube.type, "youtube");
  assert.equal(youtube.url, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1");
  assert.equal(playback.validatePlayableLink({
    playerType: "youtube", url: "https://example.com/watch?v=dQw4w9WgXcQ"
  }).error, "Érvénytelen YouTube-videólink.");
  assert.ok(playback.validatePlayableLink({ playerType: "iframe", url: "javascript:alert(1)" }).error);
  assert.ok(playback.validatePlayableLink({ playerType: "iframe", url: "http://example.com/embed" }).error);
  assert.equal(playback.validatePlayableLink({
    playerType: "video", url: "https://cdn.example.com/film.mp4"
  }).type, "video");
  assert.ok(playback.validatePlayableLink({
    playerType: "video", url: "https://cdn.example.com/film.mkv"
  }).error);
  const local = playback.validatePlayableLink({
    playerType: "iframe",
    url: "http://127.0.0.1:3000/player?v=a6934f6e-09c8-4ed1-8a77-7ce15a68d032&ticket=abc.def"
  });
  assert.equal(local.type, "iframe");
  assert.match(local.url, /^http:\/\/127\.0\.0\.1:3000\/player\?/);

  const videa = playback.iframeSandbox("https://videa.hu/player/abc", "auto");
  assert.equal(videa.effectiveAdblock, true);
  assert.equal(videa.sandbox.includes("allow-popups"), false);
  const voe = playback.iframeSandbox("https://voe.sx/e/abc", "on");
  assert.equal(voe.effectiveAdblock, false);
  assert.match(voe.sandbox, /allow-popups-to-escape-sandbox/);
  const localPolicy = playback.iframeSandbox(local.url, "off");
  assert.equal(localPolicy.sandbox, null);
  assert.equal(playback.iframeSandbox("https://example.com/embed", "auto").sandbox, null);
  assert.equal(playback.parseYoutubeId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(playback.formatDuration(3725), "1:02:05");
});

test("native app wires details, seasons, playback, watch progress and library features", () => {
  const app = read("APP", "ui", "app.js");
  const html = read("APP", "ui", "index.html");
  const css = read("APP", "ui", "app.css");
  const tauriConfig = JSON.parse(read("APP", "tauri.conf.json"));
  const lib = read("APP", "src", "lib.rs");
  const nativeApi = read("APP", "src", "native_api.rs");
  const packageJson = JSON.parse(read("package.json"));

  assert.doesNotThrow(() => new vm.Script(app, { filename: "APP/ui/app.js" }));
  assert.doesNotThrow(() => new vm.Script(read("APP", "ui", "playback-utils.js")));
  for (const id of [
    "player-dialog", "player-sources", "player-stage", "player-progress", "player-next",
    "player-fullscreen", "autoplay-toggle", "details-actions", "details-seasons",
    "details-reviews", "account-panel", "account-profile-form", "account-password-form",
    "provider-media-type", "account-auth-toggle", "messages-dialog", "message-search-form",
    "message-send-form", "message-history", "message-older", "messages-open", "messages-unread"
  ]) {
    if (id === "provider-media-type") {
      assert.match(app, new RegExp(`id="${id}"`));
    } else {
      assert.match(html, new RegExp(`id="${id}"`));
    }
  }
  assert.match(html, /src="\.\/playback-utils\.js"/);
  assert.match(html, /src="\.\/list-backup\.js"/);
  assert.match(html, /data-view="added"/);
  assert.match(html, /data-view="library"/);

  const commands = [
    "api_get_details", "api_get_season", "api_get_video_links", "api_get_added_catalog",
    "api_get_watch_state", "api_save_watch_progress", "api_delete_watch_progress",
    "api_clear_watch_progress", "api_set_watched_episode", "api_get_favorites",
    "api_add_favorite", "api_delete_favorite", "api_create_playback", "api_refresh_playback",
    "api_delete_playback", "api_get_providers", "api_get_provider_titles",
    "api_get_title_reviews", "api_get_my_reviews", "api_save_review", "api_delete_review",
    "api_update_account", "api_change_password", "api_register", "api_request_password_reset",
    "api_get_shared_list", "api_create_shared_list", "api_delete_shared_list", "api_get_shared_titles",
    "api_search_message_users", "api_get_message_conversations", "api_get_messages",
    "api_mark_messages_read", "api_send_message"
  ];
  for (const command of commands) {
    if (command === "api_register") {
      assert.match(app, /authMode === "register" \? "api_register"/, `${command} should be invoked by the UI`);
    } else {
      assert.match(app, new RegExp(`invoke\\("${command}"`), `${command} should be invoked by the UI`);
    }
    assert.match(nativeApi, new RegExp(`fn ${command}\\(`), `${command} should exist in native_api.rs`);
    assert.match(lib, new RegExp(`native_api::${command},`), `${command} should be registered in lib.rs`);
  }
  assert.match(app, /moviex-local-video-position/);
  assert.match(app, /moviex-local-video-ready/);
  assert.match(app, /moviex-local-video-seek/);
  assert.match(app, /moviex-local-video-ended/);
  assert.match(app, /playbackUtils\.validatePlayableLink/);
  assert.match(app, /sandbox/);
  assert.match(app, /autoplayToggle|autoplay/);
  assert.match(app, /api_refresh_playback/);
  assert.match(app, /setInterval\([\s\S]*?30000\)/);
  assert.match(app, /data-catalog-filter/);
  assert.match(app, /api_get_provider_titles/);
  assert.match(app, /api_save_review/);
  assert.match(app, /api_update_account/);
  assert.match(app, /api_register/);
  assert.match(app, /parseSharedListToken/);
  assert.match(app, /data-action="shared-list-create"/);
  assert.match(app, /data-action="shared-list-copy"/);
  assert.match(app, /data-action="shared-list-delete"/);
  assert.match(app, /data-action="shared-list-open"/);
  assert.match(app, /bindSharedListControls\(\)/);
  assert.match(app, /api_get_shared_titles/);
  assert.match(nativeApi, /token\.bytes\(\)\.all\(\|byte\| byte\.is_ascii_hexdigit\(\)\)/);
  assert.match(app, /moviexListBackup\.buildExport/);
  assert.match(app, /moviexListBackup\.parseImport/);
  assert.match(app, /data-action="list-export"/);
  assert.match(app, /data-action="list-import"/);
  assert.match(app, /api_add_favorite/);
  assert.match(app, /api_search_message_users/);
  assert.match(app, /api_get_message_conversations/);
  assert.match(app, /api_mark_messages_read/);
  assert.match(app, /api_send_message/);
  assert.match(app, /body\.textContent = message\.body/);
  assert.match(app, /setInterval\(\(\) => void pollDirectMessages\(\), 15000\)/);
  assert.match(css, /\.player-stage\s*\{/);
  assert.match(css, /\.episode-row\s*\{/);
  assert.match(css, /\.season-button\s*\{/);
  assert.match(css, /\.source-button\s*\{/);

  const csp = tauriConfig.app.security.csp;
  assert.match(csp, /frame-src 'self' https: http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*/);
  assert.match(csp, /media-src 'self' blob: https: http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(packageJson.scripts.build, /APP\/ui\/playback-utils\.js/);
});

test("media playback tickets are scoped to a user and local video id", () => {
  const server = read("server.js");
  const localVideos = read("local-videos.js");
  const player = read("js", "local-video-player.js");
  const transcoder = read("mkv-transcode.js");
  assert.match(server, /function mediaTicketVideoIdForRequest\(request\)/);
  assert.match(server, /function issueMediaTicket\(userId, videoId\)/);
  assert.match(server, /function verifyMediaTicket\(ticket, videoId\)/);
  assert.match(server, /mediaTicketVideoIdForRequest\(request\)/);
  assert.match(localVideos, /router\.post\("\/api\/local-videos\/:id\/playback-ticket", requireAuth/);
  assert.match(localVideos, /playerPath: `\/player\?v=\$\{encodeURIComponent\(id\)\}&ticket=/);
  assert.match(localVideos, /data-mode="direct"/);
  assert.match(player, /ticketQuery = ticket \? `\?ticket=/);
  assert.match(player, /moviex-local-video-seek/);
  assert.match(player, /moviex-local-video-ready/);
  assert.match(transcoder, /segment\/\$\{index\}\$\{ticket\}/);
  assert.match(transcoder, /const ticket = typeof request\.query\.ticket === "string"/);
});
