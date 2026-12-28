const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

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

test("custom cursor uses a top-layer popover", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(html, /id="tv-cursor"[^>]*popover="manual"/);
  assert.match(app, /cursor\.showPopover\(\)/);
  assert.match(app, /cursorIsPopover/);
});
