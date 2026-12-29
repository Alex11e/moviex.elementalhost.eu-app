const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("website hides the native cursor immediately", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
  assert.match(html, /<html[^>]*class="custom-cursor-enabled"/);
  assert.match(css, /html\.custom-cursor-enabled,\s*html\.custom-cursor-enabled \*\s*\{[^}]*cursor:\s*none\s*!important/);
});

test("website does not expose PWA installation", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.doesNotMatch(html, /rel=["']manifest["']/);
  assert.doesNotMatch(html, /id=["']pwa-install["']/);
  assert.doesNotMatch(server, /\["\/manifest\.webmanifest", "manifest\.webmanifest"\]/);
});

test("custom cursor follows the active top-layer dialog", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(app, /document\.querySelector\("dialog\[open\]"\)/);
  assert.match(app, /container\.append\(cursor\)/);
  assert.match(app, /attributeFilter:\s*\["open"\]/);
});

test("iframe cursors are hidden and tracked", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
  assert.match(app, /iframe\.style\.cursor = "none"/);
  assert.match(app, /iframe\.addEventListener\("pointerenter"/);
  assert.match(app, /iframe\.addEventListener\("pointermove"/);
  assert.match(css, /html\.custom-cursor-enabled iframe\s*\{[^}]*cursor:\s*none\s*!important/);
});

test("dialog cursor coordinates are relative to the dialog", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(app, /x - containerRect\.left/);
  assert.match(app, /y - containerRect\.top/);
  assert.match(app, /zIndex = "2147483647"/);
});

test("custom cursor reopens its top-layer popover after dialogs", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(html, /id="tv-cursor"[^>]*popover="manual"/);
  assert.match(app, /cursor\.hidePopover\(\)/);
  assert.match(app, /cursor\.showPopover\(\)/);
  assert.match(app, /cursorIsPopover/);
});

test("service worker cache includes the top-layer cursor", () => {
  const serviceWorker = fs.readFileSync(
    path.join(__dirname, "..", "service-worker.js"),
    "utf8"
  );
  assert.match(serviceWorker, /moviex-shell-v77/);
});

test("TV platform disables the custom cursor and limits catalog rendering", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
  assert.match(app, /if \(tvPlatform\.isTv\)\s*\{\s*document\.documentElement\.classList\.remove\("custom-cursor-enabled"\)/);
  assert.match(app, /groups = \[\.\.\.groups\][\s\S]*preferred\.includes\(group\.title\)/);
  assert.match(app, /group\.items\.slice\(0, 12\)/);
  assert.match(css, /\.tv-platform\s+\.moviex-support-launcher\s*\{\s*display:\s*none/);
});

test("service worker update bypasses HTTP cache", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(app, /updateViaCache:\s*"none"/);
  assert.match(app, /registration\.update\(\)/);
});

test("service worker precaches a fresh versioned video policy", async () => {
  const worker = fs.readFileSync(path.join(__dirname, "..", "service-worker.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const listeners = {};
  let requests;
  const context = {
    self: { addEventListener(name, listener) { listeners[name] = listener; }, skipWaiting() {} },
    caches: { async open() { return { addAll(items) { requests = items; } }; } },
    Request: class { constructor(url, options) { this.url = url; this.cache = options.cache; } }
  };
  vm.runInNewContext(worker, context);
  let installed;
  listeners.install({ waitUntil(promise) { installed = promise; } });
  await installed;
  assert.match(html, /src="\.\/js\/video-source-policy\.js\?v=2"/);
  assert.ok(requests.some((request) => request.url === "./js/video-source-policy.js?v=2"));
  assert.ok(requests.every((request) => request.cache === "reload"));
});

test("animation reduction is enabled by default", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(app, /reduceMotion:\s*true/);
});

test("motion reduction disables animations and hover transforms", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
  assert.match(css, /\.reduce-motion \*,[\s\S]*animation:\s*none\s*!important/);
  assert.match(css, /\.reduce-motion \*,[\s\S]*transition:\s*none\s*!important/);
  assert.match(css, /\.reduce-motion \.poster-card:hover[\s\S]*transform:\s*none\s*!important/);
});
