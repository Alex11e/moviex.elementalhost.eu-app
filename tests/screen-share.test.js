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
        handlers: {}, open: false, hidden: true, disabled: false, value: "", checked: false,
        attributes: {}, _popoverOpen: false,
        classList: {
          set: new Set(),
          toggle(name, force) {
            if (force === undefined) {
              if (this.set.has(name)) this.set.delete(name);
              else this.set.add(name);
            } else if (force) this.set.add(name);
            else this.set.delete(name);
          },
          contains(name) { return this.set.has(name); }
        },
        addEventListener(name, handler) { this.handlers[name] = handler; },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        matches(selector) { return selector === ":popover-open" ? this._popoverOpen : false; },
        showPopover() { this._popoverOpen = true; },
        hidePopover() { this._popoverOpen = false; },
        showModal() { this.open = true; },
        close() { this.open = false; },
        click() { return this.handlers.click?.(); }
      });
    }
    return elements.get(selector);
  }
  if (options.adminTargetId) element("#admin-activity-user").value = String(options.adminTargetId);
  let resolveCapture;
  let captureCalls = 0;
  let trackStopped = false;
  const intervals = [];
  let pending = options.pending === undefined ? { id: "request-id", adminName: "Admin" } : options.pending;
  const toasts = [];
  let rejectCapture;
  const capture = new Promise((resolve, reject) => { resolveCapture = resolve; rejectCapture = reject; });
  const calls = [];
  const requests = [];
  const timeouts = new Map();
  let nextTimeout = 0;
  const defaultStream = () => ({ getTracks: () => [{ stop() { trackStopped = true; } }] });
  let remoteState = options.stateResult || { status: "closed" };
  let preference = {
    enabled: true, autoAccept: false, autoHideIndicator: false, indicatorHideSeconds: 4, autoContentOnly: false,
    ...(options.preference || {})
  };
  const document = {
    hidden: false, fullscreenElement: options.fullscreenElement || null,
    querySelector: element,
    addEventListener(name, handler) { documentHandlers[name] = handler; },
    removeEventListener(name) { delete documentHandlers[name]; },
    exitFullscreen: options.exitFullscreen
  };
  const context = vm.createContext({
    crypto: webcrypto, Uint8Array, currentUser: options.currentUser || { id: 2, role: "user" },
    document,
    window: { isSecureContext: true, addEventListener() {} },
    navigator: {
      mediaDevices: {
        getDisplayMedia() { captureCalls++; return capture; },
        getUserMedia: options.getUserMedia || (async () => { throw new Error("getUserMedia not expected"); })
      }
    },
    MediaStream: options.MediaStream,
    requestApi: async (route, requestOptions = {}) => {
      calls.push(route);
      const request = {
        route,
        method: requestOptions.method,
        body: requestOptions.body ? JSON.parse(requestOptions.body) : null
      };
      requests.push(request);
      if (options.onRequest) {
        const custom = await options.onRequest(request, { preference, pending, remoteState });
        if (custom !== undefined) return custom;
      }
      if (route === "/screen-share/preference") {
        if (requestOptions.method === "PUT" && request.body) {
          preference = { ...preference, ...request.body };
        }
        return { ...preference };
      }
      if (route === "/screen-share/inbox") return { request: pending };
      if (route === "/screen-share/config") {
        return { iceServers: options.iceServers || [{ urls: ["stun:stun.example.org:3478"] }], audio: true };
      }
      if (route === "/screen-share/requests" && requestOptions.method === "POST") {
        return { id: "admin-share-id", status: "pending" };
      }
      if (route.endsWith("/accept")) return { status: "accepted", audio: Boolean(requests.at(-1)?.body?.audio) };
      if (route.endsWith("/answer")) return { status: "connected" };
      if (route.endsWith("/call")) {
        if (options.onCall) return options.onCall(request);
        return { call: null };
      }
      if (route.includes("/screen-share/requests/") && route.includes("?clientId=") && options.adminState) {
        return typeof options.adminState === "function" ? options.adminState() : options.adminState;
      }
      if (route.includes("/screen-share/requests/") && route.includes("?clientId=")) return remoteState;
      return { status: "closed" };
    },
    RTCPeerConnection: options.RTCPeerConnection ||
      class { constructor() { throw new Error("Declined capture must not connect"); } },
    setInterval(callback) { intervals.push(callback); return intervals.length; },
    clearInterval() {},
    setTimeout(callback, delay) {
      const id = ++nextTimeout;
      timeouts.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timeouts.delete(id); },
    showToast(message) { toasts.push(message); }, console: { warn() {} }
  });
  vm.runInContext(source, context);
  return {
    element, document, documentHandlers, calls, requests, toasts, timeouts, intervals,
    get captureCalls() { return captureCalls; },
    get trackStopped() { return trackStopped; },
    get preference() { return preference; },
    resolveCapture(stream) { resolveCapture(stream || defaultStream()); },
    rejectCapture(error) { rejectCapture(error || new Error("capture rejected")); },
    setPending(value) { pending = value; },
    setRemoteState(value) { remoteState = value; },
    poll() { return intervals[0](); },
    async runTimeouts(delay) {
      for (const [id, timer] of [...timeouts.entries()]) {
        if (delay === undefined || timer.delay === delay) {
          timeouts.delete(id);
          timer.callback();
        }
      }
      await new Promise(setImmediate);
    }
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

test("screen sharing uses configured ICE servers and shares optional system audio", async () => {
  const configs = [];
  const addedTracks = [];
  const stopped = [];
  class FakePeerConnection {
    constructor(config) {
      configs.push(config);
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    addTrack(track, stream) { addedTracks.push({ track, stream }); }
    async createOffer() { return { type: "offer", sdp: "v=0\r\noffer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() {}
  }
  const iceServers = [
    { urls: ["stun:stun.test:3478"] },
    { urls: ["turn:turn.test:3478"], username: "turn-user", credential: "turn-pass" }
  ];
  const videoTrack = {
    kind: "video",
    addEventListener(name, handler) { this[name] = handler; },
    stop() { stopped.push("video"); }
  };
  const audioTrack = { kind: "audio", stop() { stopped.push("audio"); } };
  const stream = {
    getTracks: () => [videoTrack, audioTrack],
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => [audioTrack]
  };
  const harness = createHarness({
    RTCPeerConnection: FakePeerConnection,
    iceServers,
    stateResult: { status: "accepted", offer: null, answer: null }
  });
  await new Promise(setImmediate);
  harness.element("#screen-share-audio-toggle").checked = true;
  const approval = harness.element("#screen-share-accept").handlers.click();
  harness.resolveCapture(stream);
  await approval;

  assert.deepEqual(JSON.parse(JSON.stringify(configs[0])), { iceServers });
  assert.deepEqual(Array.from(addedTracks, (item) => item.track.kind), ["video", "audio"]);
  const acceptRequest = harness.requests.find((request) => request.route.endsWith("/accept"));
  assert.ok(acceptRequest);
  assert.equal(acceptRequest.body.audio, true);
  assert.match(acceptRequest.body.offer, /^v=0/);
  assert.equal(harness.calls.includes("/screen-share/config"), true);
  assert.deepEqual(stopped, []);
});

test("screen sharing continues with partial ICE candidates when gathering times out", async () => {
  let peerConnection = null;
  class HangingPeerConnection {
    constructor() {
      peerConnection = this;
      this.listeners = {};
      this.iceGatheringState = "gathering";
      this.connectionState = "new";
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    addTrack() {}
    async createOffer() { return { type: "offer", sdp: "v=0\r\noffer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() {}
  }
  const videoTrack = { kind: "video", addEventListener() {}, stop() {} };
  const stream = {
    getTracks: () => [videoTrack],
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => []
  };
  const harness = createHarness({
    RTCPeerConnection: HangingPeerConnection,
    stateResult: { status: "accepted", offer: null, answer: null }
  });
  await new Promise(setImmediate);
  const approval = harness.element("#screen-share-accept").handlers.click();
  harness.resolveCapture(stream);
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  assert.ok(peerConnection, "expected a peer connection");
  const gatheringTimer = [...harness.timeouts.entries()]
    .find(([, timer]) => timer.delay === 10000);
  assert.ok(gatheringTimer, "expected an ICE gathering timeout");
  gatheringTimer[1].callback();
  await approval;

  const acceptRequest = harness.requests.find((request) => request.route.endsWith("/accept"));
  assert.ok(acceptRequest);
  assert.equal(acceptRequest.body.audio, false);
  assert.ok(!harness.toasts.some((message) => /nem indult el/.test(message)));
});

test("viewer shows connection stats and supports mute and fullscreen controls", async () => {
  let peerConnection = null;
  class ViewerPeerConnection {
    constructor(config) {
      this.config = config;
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
      peerConnection = this;
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async createAnswer() { return { type: "answer", sdp: "v=0\r\nviewer-answer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() { this.closed = true; }
    async getStats() {
      return {
        forEach(callback) {
          callback({
            type: "inbound-rtp", kind: "video", frameWidth: 1280, frameHeight: 720,
            framesPerSecond: 24, bytesReceived: 3145728
          });
        }
      };
    }
  }
  const harness = createHarness({
    currentUser: { id: 1, role: "admin" },
    adminTargetId: 2,
    pending: null,
    RTCPeerConnection: ViewerPeerConnection,
    adminState: { status: "accepted", offer: "v=0\r\nviewer-offer", answer: null }
  });
  await new Promise(setImmediate);
  await harness.element("#screen-share-request").handlers.click();
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  assert.ok(peerConnection, "expected the viewer peer connection");
  assert.equal(harness.requests.some((request) => request.route.endsWith("/answer")), true);

  const remoteVideo = harness.element("#screen-share-remote");
  let fullscreenRequested = false;
  remoteVideo.requestFullscreen = async () => { fullscreenRequested = true; };
  const stream = { getTracks: () => [] };
  peerConnection.listeners.track({ track: { kind: "video" }, streams: [stream] });
  peerConnection.connectionState = "connected";
  peerConnection.listeners.connectionstatechange();
  await new Promise(setImmediate);

  assert.equal(remoteVideo.srcObject, stream);
  assert.equal(remoteVideo.muted, false);
  const muteButton = harness.element("#screen-share-viewer-mute");
  assert.equal(muteButton.disabled, false);
  assert.match(muteButton.textContent, /Némítás/);
  muteButton.handlers.click();
  assert.equal(remoteVideo.muted, true);
  assert.match(muteButton.textContent, /Hang be/);
  const fullscreenButton = harness.element("#screen-share-viewer-fullscreen");
  assert.equal(fullscreenButton.disabled, false);
  await fullscreenButton.handlers.click();
  assert.equal(fullscreenRequested, true);
  const stats = harness.element("#screen-share-viewer-stats");
  assert.equal(stats.hidden, false);
  assert.match(stats.textContent, /1280×720/);
  assert.match(stats.textContent, /24 fps/);
  assert.match(stats.textContent, /3\.0 MB/);
});

test("auto-accept starts sharing without an invitation dialog and auto-hides the indicator", async () => {
  class AutoPeerConnection {
    constructor() {
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    addTrack() {}
    async createOffer() { return { type: "offer", sdp: "v=0\r\nauto" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() {}
  }
  const track = { kind: "video", addEventListener() {}, stop() {} };
  const stream = {
    getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => []
  };
  const harness = createHarness({
    preference: {
      enabled: true, autoAccept: true, autoHideIndicator: true, indicatorHideSeconds: 3, autoContentOnly: true
    },
    RTCPeerConnection: AutoPeerConnection,
    stateResult: { status: "accepted", offer: null, answer: null, call: null }
  });
  await new Promise(setImmediate);
  assert.equal(harness.captureCalls, 1);
  assert.equal(harness.element("#screen-share-invitation").open, false);
  harness.resolveCapture(stream);
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  assert.equal(harness.requests.some((request) => request.route.endsWith("/accept")), true);
  assert.equal(harness.element("#screen-share-indicator").hidden, false);
  assert.equal(harness.element("#screen-share-indicator-name").textContent, "Megtekinti: Admin");
  assert.ok([...harness.timeouts.values()].some((timer) => timer.delay === 3000));
  await harness.runTimeouts(3000);
  assert.equal(harness.element("#screen-share-indicator").hidden, true);
  assert.equal(harness.element("#screen-share-restore").hidden, false);
  harness.element("#screen-share-restore").handlers.click();
  assert.equal(harness.element("#screen-share-indicator").hidden, false);
  assert.equal(harness.element("#screen-share-restore").hidden, true);
  assert.ok([...harness.timeouts.values()].some((timer) => timer.delay === 3000));
});

test("auto-accept falls back to the invitation dialog when browser capture is rejected", async () => {
  const harness = createHarness({
    preference: {
      enabled: true, autoAccept: true, autoHideIndicator: true, indicatorHideSeconds: 4, autoContentOnly: true
    }
  });
  await new Promise(setImmediate);
  assert.equal(harness.captureCalls, 1);
  harness.rejectCapture(Object.assign(new Error("blocked"), { name: "NotAllowedError" }));
  for (let index = 0; index < 6; index++) await new Promise(setImmediate);
  assert.equal(harness.element("#screen-share-invitation").open, true);
  assert.match(harness.element("#screen-share-invitation-error").textContent, /automatikus elfogadás nem indult el/i);
  assert.equal(harness.requests.some((request) => request.route.endsWith("/close")), false);
});

test("account settings load and save automatic screen-share preferences", async () => {
  const harness = createHarness({
    preference: {
      enabled: true, autoAccept: true, autoHideIndicator: true, indicatorHideSeconds: 6, autoContentOnly: true
    },
    pending: null
  });
  await new Promise(setImmediate);
  assert.equal(harness.element("#account-screen-share-enabled").checked, true);
  assert.equal(harness.element("#account-screen-share-auto-accept").checked, true);
  assert.equal(harness.element("#account-screen-share-auto-hide").checked, true);
  assert.equal(harness.element("#account-screen-share-hide-seconds").value, "6");
  assert.equal(harness.element("#account-screen-share-auto-content").checked, true);
  assert.equal(harness.element("#account-screen-share-auto-fullscreen").checked, true);
  assert.equal(harness.element("#account-screen-share-submit").disabled, false);
  harness.element("#account-screen-share-auto-accept").checked = false;
  harness.element("#account-screen-share-hide-seconds").value = "9";
  harness.element("#account-screen-share-auto-content").checked = false;
  harness.element("#account-screen-share-auto-fullscreen").checked = false;
  await harness.element("#account-screen-share-form").handlers.submit({ preventDefault() {} });
  const put = harness.requests.find((request) =>
    request.route === "/screen-share/preference" && request.method === "PUT");
  assert.deepEqual(put.body, {
    enabled: true, autoAccept: false, autoHideIndicator: true, indicatorHideSeconds: 9,
    autoContentOnly: false, autoFullscreen: false
  });
  assert.equal(harness.preference.autoAccept, false);
  assert.equal(harness.preference.indicatorHideSeconds, 9);
  assert.equal(harness.preference.autoContentOnly, false);
  assert.equal(harness.element("#account-screen-share-submit").disabled, false);
});

test("viewer keyboard shortcuts toggle mute, fullscreen and picture-in-picture", async () => {
  let peerConnection = null;
  class ViewerPeerConnection {
    constructor() {
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
      peerConnection = this;
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async createAnswer() { return { type: "answer", sdp: "v=0\r\nviewer-answer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() {}
    async getStats() { return { forEach() {} }; }
  }
  const harness = createHarness({
    currentUser: { id: 1, role: "admin" },
    adminTargetId: 2,
    pending: null,
    RTCPeerConnection: ViewerPeerConnection,
    adminState: { status: "accepted", offer: "v=0\r\nviewer-offer", answer: null, call: null }
  });
  await new Promise(setImmediate);
  await harness.element("#screen-share-request").handlers.click();
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  const remoteVideo = harness.element("#screen-share-remote");
  let fullscreenRequests = 0;
  let pipRequests = 0;
  remoteVideo.requestFullscreen = async () => { fullscreenRequests++; };
  remoteVideo.requestPictureInPicture = async () => { pipRequests++; };
  peerConnection.listeners.track({ track: { kind: "video" }, streams: [{ getTracks: () => [] }] });
  await new Promise(setImmediate);
  assert.equal(fullscreenRequests, 1);
  const keydown = harness.documentHandlers.keydown;
  keydown({ key: "m", preventDefault() {} });
  assert.equal(remoteVideo.muted, true);
  keydown({ key: "M", preventDefault() {} });
  assert.equal(remoteVideo.muted, false);
  keydown({ key: "f", preventDefault() {} });
  await new Promise(setImmediate);
  assert.equal(fullscreenRequests, 2);
  keydown({ key: "p", preventDefault() {} });
  await new Promise(setImmediate);
  assert.equal(pipRequests, 1);
  keydown({ key: "m", ctrlKey: true, preventDefault() {} });
  assert.equal(remoteVideo.muted, false);
});

test("viewer automatically shows only shared content and supports picture-in-picture", async () => {
  let peerConnection = null;
  class ViewerPeerConnection {
    constructor() {
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
      peerConnection = this;
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async createAnswer() { return { type: "answer", sdp: "v=0\r\nviewer-answer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() {}
    async getStats() { return { forEach() {} }; }
  }
  const harness = createHarness({
    currentUser: { id: 1, role: "admin" },
    adminTargetId: 2,
    pending: null,
    preference: {
      enabled: true, autoAccept: true, autoHideIndicator: true, indicatorHideSeconds: 4, autoContentOnly: true
    },
    RTCPeerConnection: ViewerPeerConnection,
    adminState: { status: "accepted", offer: "v=0\r\nviewer-offer", answer: null, call: null }
  });
  await new Promise(setImmediate);
  await harness.element("#screen-share-request").handlers.click();
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  const remoteVideo = harness.element("#screen-share-remote");
  let pipRequested = false;
  remoteVideo.requestPictureInPicture = async () => { pipRequested = true; };
  const stream = { getTracks: () => [] };
  peerConnection.listeners.track({ track: { kind: "video" }, streams: [stream] });
  peerConnection.connectionState = "connected";
  peerConnection.listeners.connectionstatechange();
  await new Promise(setImmediate);
  assert.equal(harness.element("#screen-share-viewer").classList.contains("is-content-only"), true);
  assert.equal(harness.element("#screen-share-viewer-show-controls").hidden, false);
  harness.element("#screen-share-viewer-show-controls").handlers.click();
  assert.equal(harness.element("#screen-share-viewer").classList.contains("is-content-only"), false);
  assert.equal(harness.element("#screen-share-viewer-show-controls").hidden, true);
  const pip = harness.element("#screen-share-viewer-pip");
  assert.equal(pip.disabled, false);
  await pip.handlers.click();
  assert.equal(pipRequested, true);
});

test("viewer starts shared content in fullscreen with unmuted sound automatically", async () => {
  let peerConnection = null;
  class ViewerPeerConnection {
    constructor() {
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
      peerConnection = this;
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async createAnswer() { return { type: "answer", sdp: "v=0\r\nviewer-answer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() {}
    async getStats() { return { forEach() {} }; }
  }
  const harness = createHarness({
    currentUser: { id: 1, role: "admin" },
    adminTargetId: 2,
    pending: null,
    preference: {
      enabled: true, autoAccept: true, autoHideIndicator: true, indicatorHideSeconds: 4,
      autoContentOnly: true, autoFullscreen: true
    },
    RTCPeerConnection: ViewerPeerConnection,
    adminState: { status: "accepted", offer: "v=0\r\nviewer-offer", answer: null, call: null }
  });
  await new Promise(setImmediate);
  await harness.element("#screen-share-request").handlers.click();
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  const remoteVideo = harness.element("#screen-share-remote");
  let fullscreenRequests = 0;
  let playCalls = 0;
  remoteVideo.requestFullscreen = async () => { fullscreenRequests++; };
  remoteVideo.play = async () => { playCalls++; };
  const stream = { getTracks: () => [] };
  peerConnection.listeners.track({ track: { kind: "video" }, streams: [stream] });
  await new Promise(setImmediate);
  assert.equal(fullscreenRequests, 1);
  assert.equal(playCalls, 1);
  assert.equal(remoteVideo.muted, false);
  assert.equal(remoteVideo.srcObject, stream);
});

test("viewer retries fullscreen and sound after the first user gesture when autoplay is blocked", async () => {
  let peerConnection = null;
  class ViewerPeerConnection {
    constructor() {
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
      peerConnection = this;
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async createAnswer() { return { type: "answer", sdp: "v=0\r\nviewer-answer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() {}
    async getStats() { return { forEach() {} }; }
  }
  const harness = createHarness({
    currentUser: { id: 1, role: "admin" },
    adminTargetId: 2,
    pending: null,
    preference: {
      enabled: true, autoAccept: true, autoHideIndicator: true, indicatorHideSeconds: 4,
      autoContentOnly: true, autoFullscreen: true
    },
    RTCPeerConnection: ViewerPeerConnection,
    adminState: { status: "accepted", offer: "v=0\r\nviewer-offer", answer: null, call: null }
  });
  await new Promise(setImmediate);
  await harness.element("#screen-share-request").handlers.click();
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  const remoteVideo = harness.element("#screen-share-remote");
  let fullscreenRequests = 0;
  let playCalls = 0;
  let rejectPlay = true;
  remoteVideo.requestFullscreen = async () => {
    fullscreenRequests++;
    if (fullscreenRequests === 1) throw new Error("not allowed");
  };
  remoteVideo.play = async () => {
    playCalls++;
    if (rejectPlay) {
      rejectPlay = false;
      throw new Error("not allowed");
    }
  };
  const stream = { getTracks: () => [] };
  peerConnection.listeners.track({ track: { kind: "video" }, streams: [stream] });
  await new Promise(setImmediate);
  assert.equal(fullscreenRequests, 1);
  assert.equal(playCalls, 1);
  assert.equal(harness.element("#screen-share-remote").muted, false);
  assert.equal(typeof harness.documentHandlers.pointerdown, "function");
  harness.documentHandlers.pointerdown();
  await new Promise(setImmediate);
  assert.equal(fullscreenRequests, 2);
  assert.equal(playCalls, 2);
});

test("voice call uses microphone, signaling, mute and hangup", async () => {
  const peerConnections = [];
  class CallPeerConnection {
    constructor() {
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
      peerConnections.push(this);
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    addTrack(track, stream) {
      this.tracks = this.tracks || [];
      this.tracks.push({ track, stream });
    }
    async createOffer() { return { type: "offer", sdp: "v=0\r\nvoice-offer" }; }
    async createAnswer() { return { type: "answer", sdp: "v=0\r\nviewer-answer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    close() { this.closed = true; }
    async getStats() { return { forEach() {} }; }
  }
  const audioTrack = { kind: "audio", enabled: true, stop() { this.stopped = true; } };
  const micStream = { getTracks: () => [audioTrack], getAudioTracks: () => [audioTrack] };
  let micCalls = 0;
  let adminState = { status: "accepted", offer: "v=0\r\nviewer-offer", answer: null, call: null };
  const callRequests = [];
  const harness = createHarness({
    currentUser: { id: 1, role: "admin" },
    adminTargetId: 2,
    pending: null,
    preference: {
      enabled: true, autoAccept: true, autoHideIndicator: true, indicatorHideSeconds: 4, autoContentOnly: false
    },
    RTCPeerConnection: CallPeerConnection,
    getUserMedia: async (constraints) => {
      micCalls++;
      assert.deepEqual(JSON.parse(JSON.stringify(constraints)), { audio: true, video: false });
      return micStream;
    },
    adminState: () => adminState,
    onCall(request) {
      callRequests.push(request);
      const body = request.body || {};
      if (body.action === "start") {
        return { call: { id: "call-1", status: "ringing", caller: "admin", offer: null, answer: null } };
      }
      if (body.action === "accept") {
        return {
          call: {
            id: "call-1", status: "active", caller: "admin", offer: null, answer: "v=0\r\nvoice-answer"
          }
        };
      }
      if (body.action === "end") {
        return { call: { id: "call-1", status: "ended", caller: "admin", reason: "ended", offer: null, answer: null } };
      }
      return { call: null };
    }
  });
  await new Promise(setImmediate);
  await harness.element("#screen-share-request").handlers.click();
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  const viewerPc = peerConnections[0];
  const remoteStream = { getTracks: () => [] };
  viewerPc.listeners.track({ track: { kind: "video" }, streams: [remoteStream] });
  viewerPc.connectionState = "connected";
  viewerPc.listeners.connectionstatechange();
  await new Promise(setImmediate);
  const callButton = harness.element("#screen-share-viewer-call");
  assert.equal(callButton.disabled, false);
  await callButton.handlers.click();
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  assert.equal(micCalls, 1);
  const startRequest = callRequests.find((request) => request.body?.action === "start");
  assert.ok(startRequest);
  assert.match(startRequest.body.offer, /^v=0/);
  assert.equal(harness.element("#screen-share-call-bar").hidden, false);
  assert.match(harness.element("#screen-share-call-bar-status").textContent, /folyamatban/i);
  assert.equal(callButton.disabled, true);

  adminState = {
    status: "accepted", offer: null, answer: null,
    call: {
      id: "call-1", status: "active", caller: "admin", offer: null, answer: "v=0\r\nvoice-answer"
    }
  };
  await harness.poll();
  for (let index = 0; index < 5; index++) await new Promise(setImmediate);
  const callPc = peerConnections[1];
  assert.equal(callPc.remoteDescription?.type, "answer");
  assert.equal(callPc.remoteDescription?.sdp, "v=0\r\nvoice-answer");
  assert.match(harness.element("#screen-share-call-bar-status").textContent, /aktív/i);

  const callRemoteStream = { getTracks: () => [] };
  callPc.listeners.track({ track: { kind: "audio" }, streams: [callRemoteStream] });
  assert.equal(harness.element("#screen-share-call-audio").srcObject, callRemoteStream);

  const muteButton = harness.element("#screen-share-call-mute");
  muteButton.handlers.click();
  assert.equal(audioTrack.enabled, false);
  assert.match(muteButton.textContent, /ki/i);
  muteButton.handlers.click();
  assert.equal(audioTrack.enabled, true);

  harness.element("#screen-share-call-hangup").handlers.click();
  await new Promise(setImmediate);
  assert.ok(callRequests.some((request) => request.body?.action === "end"));
  assert.equal(harness.element("#screen-share-call-bar").hidden, true);
  assert.equal(audioTrack.stopped, true);
  assert.equal(callPc.closed, true);
});

test("incoming voice call opens the call dialog and can be declined", async () => {
  let peerConnection = null;
  class ViewerPeerConnection {
    constructor() {
      this.listeners = {};
      this.iceGatheringState = "complete";
      this.connectionState = "new";
      peerConnection = this;
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async createAnswer() { return { type: "answer", sdp: "v=0\r\nviewer-answer" }; }
    async setLocalDescription(description) { this.localDescription = { sdp: description.sdp }; }
    close() {}
    async getStats() { return { forEach() {} }; }
  }
  let adminState = { status: "accepted", offer: "v=0\r\nviewer-offer", answer: null, call: null };
  const callRequests = [];
  const harness = createHarness({
    currentUser: { id: 1, role: "admin" },
    adminTargetId: 2,
    pending: null,
    RTCPeerConnection: ViewerPeerConnection,
    adminState: () => adminState,
    onCall(request) {
      callRequests.push(request);
      return { call: { id: "call-2", status: "declined", caller: "target", reason: "declined" } };
    }
  });
  await new Promise(setImmediate);
  await harness.element("#screen-share-request").handlers.click();
  for (let index = 0; index < 10; index++) await new Promise(setImmediate);
  peerConnection.listeners.track({ track: { kind: "video" }, streams: [{ getTracks: () => [] }] });
  peerConnection.connectionState = "connected";
  peerConnection.listeners.connectionstatechange();
  await new Promise(setImmediate);

  adminState = {
    status: "accepted", offer: null, answer: null,
    call: { id: "call-2", status: "ringing", caller: "target", offer: "v=0\r\nincoming", answer: null }
  };
  await harness.poll();
  assert.equal(harness.element("#screen-share-call-dialog").open, true);
  assert.match(harness.element("#screen-share-call-text").textContent, /hanghívást indít/);
  await harness.element("#screen-share-call-decline").handlers.click();
  assert.equal(harness.element("#screen-share-call-dialog").open, false);
  assert.equal(callRequests.some((request) => request.body?.action === "decline"), true);
  assert.equal(harness.element("#screen-share-call-bar").hidden, true);
});
