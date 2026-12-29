"use strict";

const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function createHarness(options = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "screen-share.js"), "utf8");
  const elements = new Map();
  const documentHandlers = {};
  function element(selector) {
    if (!elements.has(selector)) {
      elements.set(selector, {
        handlers: {}, open: false, hidden: true, disabled: false, value: "",
        addEventListener(name, handler) { this.handlers[name] = handler; },
        showModal() { this.open = true; },
        close() { this.open = false; },
        click() { return this.handlers.click?.(); }
      });
    }
    return elements.get(selector);
  }
  let resolveCapture;
  let captureCalls = 0;
  let trackStopped = false;
  let interval;
  let pending = { id: "request-id", adminName: "Admin" };
  const toasts = [];
  const capture = new Promise((resolve) => { resolveCapture = resolve; });
  const calls = [];
  const document = {
    hidden: false, fullscreenElement: options.fullscreenElement || null,
    querySelector: element,
    addEventListener(name, handler) { documentHandlers[name] = handler; },
    exitFullscreen: options.exitFullscreen
  };
  const context = vm.createContext({
    crypto: webcrypto, Uint8Array, currentUser: { id: 2, role: "user" },
    document,
    window: { isSecureContext: true, addEventListener() {} },
    navigator: { mediaDevices: { getDisplayMedia() { captureCalls++; return capture; } } },
    requestApi: async (route) => {
      calls.push(route);
      if (route === "/screen-share/preference") return { enabled: true };
      if (route === "/screen-share/inbox") return { request: pending };
      return { status: "closed" };
    },
    RTCPeerConnection: class { constructor() { throw new Error("Declined capture must not connect"); } },
    setInterval(callback) { interval = callback; return 1; }, clearInterval() {}, clearTimeout() {},
    showToast(message) { toasts.push(message); }, console: { warn() {} }
  });
  vm.runInContext(source, context);
  return {
    element, document, documentHandlers, calls, toasts,
    get captureCalls() { return captureCalls; },
    get trackStopped() { return trackStopped; },
    resolveCapture() { resolveCapture({ getTracks: () => [{ stop() { trackStopped = true; } }] }); },
    setPending(value) { pending = value; },
    poll() { return interval(); }
  };
}

test("screen capture requires approval and is stopped if the request is declined while choosing", async () => {
  const harness = createHarness();
  await new Promise(setImmediate);
  assert.equal(harness.element("#screen-share-invitation").open, true);
  assert.equal(harness.captureCalls, 0);

  const approval = harness.element("#screen-share-accept").handlers.click();
  assert.equal(harness.captureCalls, 1);
  await harness.element("#screen-share-decline").handlers.click();
  harness.resolveCapture();
  await approval;
  assert.equal(harness.trackStopped, true);
  assert.equal(harness.element("#screen-share-indicator").hidden, true);
  assert.ok(harness.calls.some((route) => route.endsWith("/close")));
  assert.ok(!harness.calls.some((route) => route.endsWith("/accept")));
});

test("a pending request exits fullscreen before showing the consent dialog", async () => {
  let finishExit;
  let exits = 0;
  const harness = createHarness({
    fullscreenElement: { tagName: "IFRAME" },
    exitFullscreen() { exits++; return new Promise((resolve) => { finishExit = resolve; }); }
  });
  await new Promise(setImmediate);
  assert.equal(exits, 1);
  assert.equal(harness.element("#screen-share-invitation").open, false);
  harness.document.fullscreenElement = null;
  harness.documentHandlers.fullscreenchange();
  finishExit();
  await new Promise(setImmediate);
  assert.equal(harness.element("#screen-share-invitation").open, true);
  assert.equal(harness.captureCalls, 0);
});

test("a canceled request is not shown after an in-flight fullscreen exit", async () => {
  let finishExit;
  const harness = createHarness({
    fullscreenElement: { tagName: "IFRAME" },
    exitFullscreen() { return new Promise((resolve) => { finishExit = resolve; }); }
  });
  await new Promise(setImmediate);
  harness.setPending(null);
  await harness.poll();
  harness.document.fullscreenElement = null;
  finishExit();
  await new Promise(setImmediate);
  assert.equal(harness.element("#screen-share-invitation").open, false);
  assert.equal(harness.captureCalls, 0);
});

test("a failed fullscreen exit does not notify the user after the request is canceled", async () => {
  let failExit;
  const harness = createHarness({
    fullscreenElement: { tagName: "IFRAME" },
    exitFullscreen() { return new Promise((_resolve, reject) => { failExit = reject; }); }
  });
  await new Promise(setImmediate);
  harness.setPending(null);
  await harness.poll();
  failExit(new Error("blocked"));
  await new Promise(setImmediate);
  assert.equal(harness.element("#screen-share-invitation").open, false);
  assert.deepEqual(harness.toasts, []);
});

test("fullscreen exit failure waits for the user to exit without retrying repeatedly", async () => {
  let exits = 0;
  const harness = createHarness({
    fullscreenElement: { tagName: "IFRAME" },
    async exitFullscreen() { exits++; throw new Error("blocked"); }
  });
  await new Promise(setImmediate);
  await harness.poll();
  assert.equal(exits, 1);
  assert.equal(harness.element("#screen-share-invitation").open, false);
  assert.match(harness.toasts[0], /lépj ki a teljes képernyőből/);
  harness.document.fullscreenElement = null;
  harness.documentHandlers.fullscreenchange();
  await new Promise(setImmediate);
  assert.equal(harness.element("#screen-share-invitation").open, true);
});
