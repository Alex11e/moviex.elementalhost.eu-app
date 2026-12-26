const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const launcher = fs.readFileSync(path.join(__dirname, "..", "ui", "launch.js"), "utf8");

function destinationFor(userAgent) {
  let destination;
  vm.runInNewContext(launcher, {
    navigator: { userAgent },
    window: { location: { replace: (url) => { destination = url; } } }
  });
  return destination;
}

test("Android TV launches the pairing route", () => {
  assert.equal(
    destinationFor("Mozilla/5.0 (Linux; Android 12; AFTMM Build/TV; wv)"),
    "https://moviex.elementalhost.eu/tv"
  );
});

test("Android phones and desktop computers launch the regular website", () => {
  assert.equal(
    destinationFor("Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/phone; wv)"),
    "https://moviex.elementalhost.eu/"
  );
  assert.equal(
    destinationFor("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"),
    "https://moviex.elementalhost.eu/"
  );
});
