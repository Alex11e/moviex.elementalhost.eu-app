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

test("Chromecast and Google TV browser identifiers are detected", () => {
  const identifiers = [
    "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 CrKey/1.56.500000",
    "Mozilla/5.0 (Linux; Android 12; Chromecast) GCast",
    "Mozilla/5.0 (Linux; Android 12; Google TV)"
  ];
  for (const userAgent of identifiers) {
    const platform = detect(userAgent);
    assert.equal(platform.isTv, true);
    assert.equal(platform.isGoogleTv, true);
  }
});

test("Android phones are not classified as TVs", () => {
  const platform = detect("Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/phone) Mobile");
  assert.equal(platform.isTv, false);
  assert.equal(platform.isGoogleTv, false);
});

test("A touchless large Android browser is detected as TV", () => {
  const context = { window: {} };
  vm.runInNewContext(helper, context);
  const platform = context.window.moviexTvPlatform.detect({
    userAgent: "Mozilla/5.0 (Linux; Android 12; Build/QT) AppleWebKit/537.36 Chrome/120.0",
    maxTouchPoints: 0,
    screen: { width: 1920, height: 1080 }
  });
  assert.equal(platform.isTv, true);
  assert.equal(platform.isAndroidTv, true);
});

test("A touch-based Android tablet is not automatically forced into TV mode", () => {
  const context = { window: {} };
  vm.runInNewContext(helper, context);
  const platform = context.window.moviexTvPlatform.detect({
    userAgent: "Mozilla/5.0 (Linux; Android 14; SM-X920) AppleWebKit/537.36 Chrome/120.0",
    maxTouchPoints: 5,
    screen: { width: 1920, height: 1080 }
  });
  assert.equal(platform.isTv, false);
});
