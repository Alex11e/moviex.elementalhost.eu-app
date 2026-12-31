"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "local-video-player.js"), "utf8");
const id = "a6934f6e-09c8-4ed1-8a77-7ce15a68d032";

function setup({ audioSupported = true, readiness, direct = false } = {}) {
  const events = {};
  const status = { textContent: "", hidden: false };
  const video = {
    dataset: direct ? { mode: "direct" } : {},
    currentTime: 0,
    duration: 0,
    readyState: 0,
    addEventListener(name, callback) { events[`video:${name}`] = callback; },
    canPlayType() { return ""; },
    pause() { this.paused = true; },
    removeAttribute() {},
    load() {}
  };
  const messages = [];
  class Hls {
    static isSupported() { return true; }
    static DefaultConfig = { fragLoadPolicy: { default: {} } };
    static Events = { ERROR: "error" };
    constructor() { Hls.instance = this; }
    on(name, callback) { this.onError = callback; }
    loadSource(url) { this.url = url; }
    attachMedia() {}
    destroy() { this.destroyed = true; }
  }
  const window = {
    Hls,
    parent: { postMessage(message, origin) { messages.push({ message, origin }); } },
    addEventListener(name, callback) { events[name] = callback; }
  };
  const context = {
    window, AbortController, URLSearchParams, location: { search: `?v=${id}`, origin: "https://moviex.example" },
    document: { querySelector: (selector) => selector === "#video" ? video : status },
    MediaSource: { isTypeSupported: (type) => !type.startsWith("audio/") || audioSupported },
    fetch: readiness || (async () => ({ ok: true, json: async () => ({ hasAudio: true }) })),
    console
  };
  vm.runInNewContext(source, context);
  return { events, status, video, Hls, messages, window };
}

test("MKV player reports an unsupported audio codec without hiding the error", async () => {
  const { events, status, Hls } = setup({ audioSupported: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(status.textContent, /H\.264\/AAC/);
  assert.equal(Hls.instance, undefined);
  events["video:waiting"]();
  events["video:playing"]();
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /H\.264\/AAC/);
});

test("MKV player aborts pending startup when the page closes", async () => {
  let signal;
  const { events, video, Hls } = setup({
    readiness: (url, options) => {
      signal = options.signal;
      return new Promise((resolve) => signal.addEventListener("abort", () => resolve({
        ok: true, json: async () => ({ hasAudio: true })
      })));
    }
  });
  events.pagehide();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(signal.aborted, true);
  assert.equal(video.paused, true);
  assert.equal(Hls.instance, undefined);
});

test("MKV player releases the live stream when the page closes", async () => {
  const { events, video, Hls } = setup();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(Hls.instance.url, /\/hls\/playlist\.m3u8$/);
  events.pagehide();
  assert.equal(Hls.instance.destroyed, true);
  assert.equal(video.paused, true);
});

test("MKV player reports playback position to the parent", async () => {
  const { events, video, messages } = setup();
  await new Promise((resolve) => setImmediate(resolve));
  video.readyState = 1;
  video.currentTime = 125.9;
  events["video:timeupdate"]();
  const reported = messages.at(-1);
  assert.equal(reported.message.type, "moviex-local-video-position");
  assert.equal(reported.message.videoId, id);
  assert.equal(reported.message.position, 125);
  assert.equal(reported.origin, "*");
});

test("direct local video page reports readiness, seeks from parent and reports the end", () => {
  const { events, video, Hls, messages, window } = setup({ direct: true });
  assert.equal(Hls.instance, undefined);
  events.message({
    source: window.parent,
    data: { type: "moviex-local-video-seek", videoId: id, position: 45 }
  });
  assert.equal(video.currentTime, 0);
  video.readyState = 1;
  video.duration = 300;
  events["video:loadedmetadata"]();
  assert.equal(video.currentTime, 45);
  assert.equal(messages[0].message.type, "moviex-local-video-position");
  assert.equal(messages.at(-1).message.type, "moviex-local-video-ready");
  assert.equal(messages.at(-1).message.videoId, id);
  assert.equal(messages.at(-1).message.duration, 300);
  events["video:ended"]();
  assert.equal(messages.at(-1).message.type, "moviex-local-video-ended");
});
