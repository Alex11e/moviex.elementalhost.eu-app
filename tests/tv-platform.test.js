const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "tv-platform.js"), "utf8");

function detect(userAgent) {
  const context = { window: {} };
  vm.runInNewContext(helper, context);
  return context.window.moviexTvPlatform.detect({ userAgent });
}

test("Google TV is detected as a TV platform", () => {
  const platform = detect("Mozilla/5.0 (Linux; Android 12; Chromecast with Google TV)");
  assert.equal(platform.isTv, true);
  assert.equal(platform.isGoogleTv, true);
});

test("Android phones are not classified as TVs", () => {
  const platform = detect("Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/phone)");
  assert.equal(platform.isTv, false);
  assert.equal(platform.isGoogleTv, false);
});
