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
