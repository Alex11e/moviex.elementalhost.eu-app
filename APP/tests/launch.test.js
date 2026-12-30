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

function createsCustomCursor(userAgent) {
  let cursorCreated = false;
  const cursor = {
    style: {},
    classList: { toggle() {} },
    setAttribute() {}
  };
  const document = {
    documentElement: { classList: { add() {} } },
    body: { append: () => { cursorCreated = true; } },
    createElement: () => cursor,
    elementFromPoint: () => null,
    querySelector: () => null
  };
  vm.runInNewContext(launcher, {
    navigator: { userAgent, onLine: true },
    document,
    innerWidth: 1280,
    innerHeight: 720,
    requestAnimationFrame: (callback) => callback(),
    localStorage: { setItem() {} },
    window: {
      location: { replace() {} },
      addEventListener() {},
      requestAnimationFrame: (callback) => callback()
    }
  });
  return cursorCreated;
}

test("Android TV launches the pairing route", () => {
  assert.equal(
    destinationFor("Mozilla/5.0 (Linux; Android 12; AFTMM Build/TV; wv)"),
    "https://moviex.elementalhost.eu/tv"
  );
  assert.equal(
    destinationFor("Mozilla/5.0 (Linux; Android 11; SHIELD Android TV; wv)"),
    "https://moviex.elementalhost.eu/tv"
  );
});

test("Streaming boxes launch the pairing route", () => {
  const boxes = [
    "Mozilla/5.0 (Linux; Android 12; Chromecast with Google TV) AppleWebKit/537.36",
    "Mozilla/5.0 (Linux; Android 12; Google TV) AppleWebKit/537.36",
    "Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 CrKey/1.56.500000",
    "Mozilla/5.0 (Linux; Android 12; Chromecast) GCast",
    "Mozilla/5.0 (Linux; Android 11; MI Box 4) AppleWebKit/537.36",
    "Mozilla/5.0 (Linux; Android 9; Xiaomi TV Box) AppleWebKit/537.36",
    "Mozilla/5.0 (Linux; Android 11; NVIDIA SHIELD TV) AppleWebKit/537.36",
    "Mozilla/5.0 (Linux; Android 9; Fire TV Stick) AppleWebKit/537.36",
    "Mozilla/5.0 (Linux; Android 9; H96 Max) AppleWebKit/537.36",
    "Mozilla/5.0 (Linux; Android 11; ONN 4K) AppleWebKit/537.36"
  ];
  for (const userAgent of boxes) {
    assert.equal(destinationFor(userAgent), "https://moviex.elementalhost.eu/tv");
  }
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

test("Desktop launcher also creates the custom cursor", () => {
  assert.equal(
    createsCustomCursor("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"),
    true
  );
});

test("Native launcher verifies the MovieX API before opening the site", async () => {
  let destination = "";
  let invokedCommand = "";
  const progress = { hidden: true };
  const retry = { hidden: true, addEventListener() {} };
  const status = { textContent: "" };
  const document = {
    documentElement: { classList: { add() {} } },
    body: { append() {} },
    createElement: () => ({ style: {}, classList: { toggle() {} }, setAttribute() {} }),
    elementFromPoint: () => null,
    querySelector: (selector) => ({
      "#launcher-status": status,
      "#launcher-retry": retry,
      "#launcher-progress": progress
    })[selector] || null
  };
  vm.runInNewContext(launcher, {
    navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", onLine: true },
    document,
    innerWidth: 1280,
    innerHeight: 720,
    requestAnimationFrame: (callback) => callback(),
    localStorage: { setItem() {} },
    window: {
      __TAURI__: { core: { invoke: async (command) => { invokedCommand = command; } } },
      location: { replace: (url) => { destination = url; } },
      addEventListener() {}
    }
  });
  await new Promise(setImmediate);
  assert.equal(invokedCommand, "check_site_connection");
  assert.equal(destination, "https://moviex.elementalhost.eu/");
});

test("Native launcher offers retry instead of navigating when the API is unreachable", async () => {
  let destination = "";
  const progress = { hidden: true };
  const retry = { hidden: true, addEventListener() {} };
  const status = { textContent: "" };
  const document = {
    documentElement: { classList: { add() {} } },
    body: { append() {} },
    createElement: () => ({ style: {}, classList: { toggle() {} }, setAttribute() {} }),
    elementFromPoint: () => null,
    querySelector: (selector) => ({
      "#launcher-status": status,
      "#launcher-retry": retry,
      "#launcher-progress": progress
    })[selector] || null
  };
  vm.runInNewContext(launcher, {
    navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", onLine: true },
    document,
    innerWidth: 1280,
    innerHeight: 720,
    requestAnimationFrame: (callback) => callback(),
    localStorage: { setItem() {} },
    window: {
      __TAURI__: { core: { invoke: async () => { throw new Error("offline"); } } },
      location: { replace: (url) => { destination = url; } },
      addEventListener() {}
    }
  });
  await new Promise(setImmediate);
  assert.equal(destination, "");
  assert.equal(retry.hidden, false);
  assert.match(status.textContent, /offline/);
});
