const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "video-source-policy.js"), "utf8");

function createPolicy() {
  const context = { URL, window: {} };
  vm.runInNewContext(helper, context);
  return context.window.moviexVideoSourcePolicy;
}

function createIframe() {
  return {
    sandbox: "",
    removeAttribute(name) {
      if (name === "sandbox") this.sandbox = "";
    }
  };
}

test("Videa sources enable adblock automatically", () => {
  const policy = createPolicy();
  const iframe = createIframe();
  const result = policy.applyIframePolicy(iframe, "https://videa.hu/player/example", "auto");
  assert.equal(result.effectiveAdblock, true);
  assert.equal(iframe.sandbox.includes("allow-popups"), false);
});

test("explicit adblock off allows Videa popups", () => {
  const policy = createPolicy();
  const iframe = createIframe();
  const result = policy.applyIframePolicy(iframe, "https://videa.hu/player/example", "off");
  assert.equal(result.effectiveAdblock, false);
  assert.equal(iframe.sandbox, "");
});

test("VOE keeps popup support when adblock is off", () => {
  const policy = createPolicy();
  const iframe = createIframe();
  const result = policy.applyIframePolicy(iframe, "https://voe.sx/example", "auto");
  assert.equal(result.effectiveAdblock, false);
  assert.equal(iframe.sandbox.includes("allow-popups"), true);
});

test("VOE cannot enable adblock even when requested", () => {
  const policy = createPolicy();
  const iframe = createIframe();
  const result = policy.applyIframePolicy(iframe, "https://voe.sx/example", "on");
  assert.equal(result.effectiveAdblock, false);
  assert.equal(iframe.sandbox.includes("allow-popups"), true);
});

test("unknown sources receive a stable domain label", () => {
  const policy = createPolicy();
  assert.equal(policy.policyFor("https://player.example.com/video").label, "Example");
});

test("invalid adblock modes fall back to automatic detection", () => {
  const policy = createPolicy();
  const iframe = createIframe();
  const result = policy.applyIframePolicy(iframe, "https://videa.hu/player/example", "invalid");
  assert.equal(result.effectiveAdblock, true);
});

test("local player links require the current origin and an exact video identifier", () => {
  const policy = createPolicy();
  const origin = "http://localhost:5173";
  const id = "550e8400-e29b-41d4-a716-446655440000";
  assert.equal(policy.isLocalVideoPlayer(`/player?v=${id}`, origin), true);
  assert.equal(policy.isLocalVideoPlayer(`${origin}/player?v=${id}`, origin), true);
  assert.equal(policy.isLocalVideoPlayer(`https://other.example/player?v=${id}`, origin), false);
  assert.equal(policy.isLocalVideoPlayer(`/player?v=${id}&extra=1`, origin), false);
  assert.equal(policy.isLocalVideoPlayer("/player?v=not-an-id", origin), false);
  assert.equal(policy.isLocalVideoPlayer(`/admin?v=${id}`, origin), false);
});

test("local player checks remain compatible with an older cached policy helper", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  const start = app.indexOf("let warnedOutdatedVideoSourcePolicy = false;");
  const end = app.indexOf("async function playVideoSource(", start);
  let warnings = 0;
  const origin = "http://localhost:5173";
  const context = vm.createContext({
    URL, window: { location: { origin }, moviexVideoSourcePolicy: {} },
    console: { warn() { warnings++; } }
  });
  vm.runInContext(app.slice(start, end), context);
  const id = "550e8400-e29b-41d4-a716-446655440000";
  const policy = createPolicy();
  for (const value of [
    `/player?v=${id}`, `${origin}/player?v=${id}`, `https://other.example/player?v=${id}`,
    `/player?v=${id}&extra=1`, "/player?v=not-an-id", `/admin?v=${id}`
  ]) {
    assert.equal(context.isLocalVideoPlayer(value), policy.isLocalVideoPlayer(value, origin));
  }
  assert.equal(warnings, 1);
});
