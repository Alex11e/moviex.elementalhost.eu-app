"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("incoming playback message exits fullscreen before opening chat", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "direct-messages.js"), "utf8");
  const elements = new Map();
  const makeElement = (selector) => {
    if (!elements.has(selector)) {
      elements.set(selector, {
        hidden: true, open: false, disabled: false, textContent: "",
        scrollHeight: 0, scrollTop: 0, clientHeight: 0,
        handlers: {},
        addEventListener(name, handler) { this.handlers[name] = handler; },
        showModal() { this.open = true; },
        close() { this.open = false; },
        replaceChildren(...children) { this.children = children; },
        append(...children) { this.children = [...(this.children || []), ...children]; },
        querySelector() { return { value: "" }; }
      });
    }
    return elements.get(selector);
  };
  const documentHandlers = {};
  let fullscreenElement = { tagName: "IFRAME" };
  let exitCalls = 0;
  let finishExit;
  const document = {
    hidden: false,
    get fullscreenElement() { return fullscreenElement; },
    exitFullscreen() {
      exitCalls++;
      return new Promise((resolve) => { finishExit = resolve; });
    },
    querySelector: makeElement,
    querySelectorAll() { return []; },
    addEventListener(name, handler) { documentHandlers[name] = handler; }
  };
  const conversation = { peerId: 7, displayName: "Néző", unread: 1 };
  let intervalCallback;
  const context = {
    document,
    window: { moviexMessages: null },
    currentUser: { id: 2, role: "user" },
    currentPlaybackId: "playback-id",
    adminUsers: [],
    setInterval(callback) { intervalCallback = callback; return 1; },
    clearInterval() {},
    console: { warn() {}, error() {} },
    requestApi: async (route) => {
      if (route === "/messages/conversations") return { conversations: [conversation] };
      if (route === "/messages/7") return { messages: [], hasMore: false };
      if (route.endsWith("/read")) return {};
      return {};
    },
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Date
  };
  vm.runInNewContext(source, context);
  await new Promise(setImmediate);
  const poll = intervalCallback;
  const polling = poll();
  await new Promise(setImmediate);
  assert.equal(exitCalls, 1);
  assert.equal(makeElement("#messages-dialog").open, false);
  fullscreenElement = null;
  finishExit();
  await polling;
  assert.equal(makeElement("#messages-dialog").open, true);
});

test("incoming playback message stays closed when fullscreen exit is refused", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "direct-messages.js"), "utf8");
  const elements = new Map();
  const makeElement = (selector) => {
    if (!elements.has(selector)) {
      elements.set(selector, {
        hidden: true, open: false, textContent: "", handlers: {},
        addEventListener(name, handler) { this.handlers[name] = handler; },
        showModal() { this.open = true; },
        close() { this.open = false; },
        replaceChildren() {},
        append() {},
        querySelector() { return { value: "" }; }
      });
    }
    return elements.get(selector);
  };
  const document = {
    hidden: false, fullscreenElement: { tagName: "IFRAME" },
    querySelector: makeElement, querySelectorAll() { return []; },
    exitFullscreen: async () => { throw new Error("blocked"); },
    addEventListener() {}
  };
  let intervalCallback;
  const context = {
    document,
    window: { moviexMessages: null },
    currentUser: { id: 2, role: "user" },
    currentPlaybackId: "playback-id",
    adminUsers: [],
    setInterval(callback) { intervalCallback = callback; return 1; },
    clearInterval() {},
    console: { warn() {}, error() {} },
    requestApi: async (route) => route === "/messages/conversations"
      ? { conversations: [{ peerId: 7, displayName: "Néző", unread: 1 }] }
      : {},
    URLSearchParams, encodeURIComponent, setTimeout, clearTimeout, Date
  };
  vm.runInNewContext(source, context);
  await new Promise(setImmediate);
  await intervalCallback();
  assert.equal(makeElement("#messages-dialog").open, false);
  assert.match(makeElement("#messages-status").textContent, /lépj ki a teljes képernyőből/);
});

test("private conversations persist and are visible only to their participants", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "moviex-messages-"));
  const port = await new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const value = socket.address().port;
      socket.close(() => resolve(value));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  let child;
  let output = "";
  async function start() {
    child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
      env: {
        ...process.env, DB_DRIVER: "sqlite", DATABASE_PATH: path.join(directory, "db.sqlite"),
        HOST: "127.0.0.1", PORT: String(port), ADMIN_EMAIL: "admin@example.com",
        ADMIN_PASSWORD: "AdminPassword123!", TURNSTILE_REQUIRED: "false"
      }, stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(output);
      try { if ((await fetch(`${base}/api/health`)).ok) return; } catch {}
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(output);
  }
  async function stop() {
    if (child && child.exitCode === null) {
      const stopped = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await stopped;
    }
  }
  t.after(async () => { await stop(); fs.rmSync(directory, { recursive: true, force: true }); });
  async function api(url, method = "GET", body, cookie = "") {
    const response = await fetch(base + url, {
      method, headers: { "Content-Type": "application/json", Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return {
      status: response.status, data: await response.json(),
      cookie: (response.headers.get("set-cookie") || "").split(";")[0]
    };
  }
  await start();
  assert.equal((await api("/api/messages/conversations")).status, 401);
  const alice = await api("/api/auth/register", "POST", { email: "alice@example.com", password: "UserPassword123!" });
  const bob = await api("/api/auth/register", "POST", { email: "bob@example.com", password: "UserPassword123!" });
  const third = await api("/api/auth/register", "POST", { email: "third@example.com", password: "UserPassword123!" });
  const admin = await api("/api/auth/login", "POST", { email: "admin@example.com", password: "AdminPassword123!" });
  assert.equal(alice.status, 201);
  assert.equal(bob.status, 201);
  assert.equal(third.status, 201);
  assert.equal(admin.status, 200);
  const adminSearch = await api("/api/messages/users?q=admin", "GET", undefined, alice.cookie);
  assert.equal(adminSearch.data.users[0].displayName, `Admin · #${admin.data.user.id}`);
  assert.equal("email" in adminSearch.data.users[0], false);
  await api("/api/auth/me", "PATCH", { displayName: "Árvíz Bob" }, bob.cookie);
  const found = await api(`/api/messages/users?q=${encodeURIComponent("árvíz")}`, "GET", undefined, alice.cookie);
  assert.deepEqual(found.data.users.map((item) => item.displayName), ["Árvíz Bob"]);
  assert.equal("email" in found.data.users[0], false);
  const bobId = bob.data.user.id;
  const aliceId = alice.data.user.id;
  assert.equal((await api(`/api/messages/${bobId}`, "POST", { body: "" }, alice.cookie)).status, 400);
  assert.equal((await api(`/api/messages/${aliceId}`, "POST", { body: "x" }, alice.cookie)).status, 400);
  const sent = await api(`/api/messages/${bobId}`, "POST", { body: "<img> Helló" }, alice.cookie);
  assert.equal(sent.status, 201);
  assert.equal((await api(`/api/messages/${aliceId}`, "GET", undefined, third.cookie)).data.messages.length, 0);
  assert.equal((await api(`/api/messages/${aliceId}/read`, "POST", { through: sent.data.message.id }, third.cookie)).status, 200);
  const unread = await api("/api/messages/conversations", "GET", undefined, bob.cookie);
  assert.equal(unread.data.conversations[0].unread, 1);
  const history = await api(`/api/messages/${aliceId}`, "GET", undefined, bob.cookie);
  assert.equal(history.data.messages[0].body, "<img> Helló");
  assert.equal((await api(`/api/messages/${aliceId}/read`, "POST", { through: sent.data.message.id }, bob.cookie)).status, 200);
  assert.equal((await api("/api/messages/conversations", "GET", undefined, bob.cookie)).data.conversations[0].unread, 0);
  const reply = await api(`/api/messages/${aliceId}`, "POST", { body: "Szia" }, bob.cookie);
  assert.equal(reply.status, 201);
  const adminView = await api(`/api/messages/${aliceId}`, "GET", undefined, admin.cookie);
  assert.deepEqual(adminView.data.messages, []);
  for (let index = 0; index < 51; index++) {
    const from = index % 2 ? bob : alice;
    const to = index % 2 ? aliceId : bobId;
    const extra = await api(`/api/messages/${to}`, "POST", { body: `Régi-${index}` }, from.cookie);
    assert.equal(extra.status, 201);
  }
  const page = await api(`/api/messages/${bobId}`, "GET", undefined, alice.cookie);
  assert.equal(page.data.messages.length, 50);
  assert.equal(page.data.hasMore, true);
  const previous = await api(`/api/messages/${bobId}?before=${page.data.messages[0].id}`, "GET", undefined, alice.cookie);
  assert.deepEqual(previous.data.messages.map((item) => item.body), ["<img> Helló", "Szia", "Régi-0"]);
  await stop();
  await start();
  const persisted = await api(`/api/messages/${bobId}`, "GET", undefined, alice.cookie);
  assert.equal(persisted.data.messages.at(-1).body, "Régi-50");
  assert.equal(persisted.data.hasMore, true);
  assert.equal((await api(`/api/admin/users/${bobId}`, "DELETE", undefined, admin.cookie)).status, 200);
  const afterDeletion = await api(`/api/messages/${bobId}`, "GET", undefined, alice.cookie);
  assert.equal(afterDeletion.data.messages.at(-1).body, "Régi-50");
  const conversations = await api("/api/messages/conversations", "GET", undefined, alice.cookie);
  assert.equal(conversations.data.conversations[0].displayName, "Törölt felhasználó");
  assert.equal((await api(`/api/messages/${bobId}`, "POST", { body: "Szia" }, alice.cookie)).status, 404);
});
