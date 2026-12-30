"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, child) {
  let output = "";
  child.stderr?.on("data", (chunk) => { output += chunk.toString(); });
  child.stdout?.on("data", (chunk) => { output += chunk.toString(); });
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) {
      throw new Error(`Provider test server exited with ${child.exitCode}.\n${output}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Provider test server did not start.");
}

async function api(baseUrl, pathname, { method = "GET", body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const setCookie = response.headers.getSetCookie?.()[0] || response.headers.get("set-cookie") || "";
  const data = await response.json().catch(() => null);
  return {
    status: response.status,
    data,
    headers: response.headers,
    cookie: setCookie ? setCookie.split(";")[0] : ""
  };
}

test("provider validation, screen-share config, audio flag and admin diagnostics work together", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "moviex-provider-"));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = childProcess.spawn(process.execPath, [path.join(root, "server.js")], {
    cwd: root,
    env: {
      ...process.env,
      DB_DRIVER: "sqlite",
      DATABASE_PATH: path.join(directory, "moviex.sqlite"),
      HOST: "127.0.0.1",
      PORT: String(port),
      PUBLIC_BASE_URL: baseUrl,
      TURNSTILE_REQUIRED: "false",
      ADMIN_EMAIL: "admin@example.com",
      ADMIN_PASSWORD: "AdminPassword123!",
      TMDB_ACCESS_TOKEN: "",
      TMDB_WATCH_REGION: "HU",
      SCREEN_SHARE_STUN_URLS: "stun:stun.example.org:3478, invalid, stun:stun.example.org:3478",
      SCREEN_SHARE_TURN_URLS: "turn:turn.example.org:3478?transport=udp, http://bad.example",
      SCREEN_SHARE_TURN_USERNAME: "moviex-turn",
      SCREEN_SHARE_TURN_CREDENTIAL: "turn-secret"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  t.after(async () => {
    child.kill();
    await new Promise((resolve) => setTimeout(resolve, 100));
    fs.rmSync(directory, { recursive: true, force: true });
  });

  await waitForServer(`${baseUrl}/api/health`, child);

  const badProviderId = await api(baseUrl, "/api/providers/0/titles");
  assert.equal(badProviderId.status, 400);
  assert.equal(badProviderId.data.code, "invalid_provider_query");
  const badProviderPage = await api(baseUrl, "/api/providers/8/titles?page=0");
  assert.equal(badProviderPage.status, 400);
  const badProviderText = await api(baseUrl, "/api/providers/abc/titles");
  assert.equal(badProviderText.status, 400);

  assert.equal((await api(baseUrl, "/api/screen-share/config")).status, 401);

  const registered = await api(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: "viewer@example.com", password: "ViewerPassword123!" }
  });
  assert.equal(registered.status, 201);
  const userCookie = registered.cookie;
  const userId = registered.data.user.id;

  const config = await api(baseUrl, "/api/screen-share/config", { cookie: userCookie });
  assert.equal(config.status, 200);
  assert.equal(config.data.audio, true);
  assert.deepEqual(JSON.parse(JSON.stringify(config.data.iceServers)), [
    { urls: ["stun:stun.example.org:3478"] },
    {
      urls: ["turn:turn.example.org:3478?transport=udp"],
      username: "moviex-turn",
      credential: "turn-secret"
    }
  ]);

  const userDiagnostics = await api(baseUrl, "/api/admin/diagnostics", { cookie: userCookie });
  assert.equal(userDiagnostics.status, 403);

  const adminLogin = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "admin@example.com", password: "AdminPassword123!" }
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.cookie;

  const diagnostics = await api(baseUrl, "/api/admin/diagnostics", { cookie: adminCookie });
  assert.equal(diagnostics.status, 200);
  assert.equal(diagnostics.headers.get("cache-control"), "no-store");
  assert.equal(diagnostics.data.tmdbConfigured, false);
  assert.equal(diagnostics.data.watchRegion, "HU");
  assert.equal(diagnostics.data.database, "sqlite");
  assert.equal(diagnostics.data.uploadedVideos, 0);
  assert.equal(diagnostics.data.folderVideos, 0);
  assert.equal(diagnostics.data.mysqlBackup.available, false);
  assert.equal(diagnostics.data.mysqlBackup.backupCount, 0);
  assert.equal(typeof diagnostics.data.server.nodeVersion, "string");
  assert.equal(typeof diagnostics.data.server.uptimeSeconds, "number");
  assert.equal(typeof diagnostics.data.server.rssBytes, "number");
  assert.deepEqual(
    {
      active: diagnostics.data.screenShare.active,
      pending: diagnostics.data.screenShare.pending,
      connected: diagnostics.data.screenShare.connected,
      calls: diagnostics.data.screenShare.calls
    },
    { active: 0, pending: 0, connected: 0, calls: 0 }
  );

  const adminClient = "11111111-1111-4111-8111-111111111111";
  const userClient = "22222222-2222-4222-8222-222222222222";
  const share = await api(baseUrl, "/api/screen-share/requests", {
    method: "POST",
    cookie: adminCookie,
    body: { userId, clientId: adminClient }
  });
  assert.equal(share.status, 201);

  const activeDiagnostics = await api(baseUrl, "/api/admin/diagnostics", { cookie: adminCookie });
  assert.equal(activeDiagnostics.data.screenShare.active, 1);
  assert.equal(activeDiagnostics.data.screenShare.pending, 1);

  const sharePath = `/api/screen-share/requests/${share.data.id}`;
  const badAudio = await api(baseUrl, `${sharePath}/accept`, {
    method: "POST",
    cookie: userCookie,
    body: { clientId: userClient, offer: "v=0\r\nsender", audio: "yes" }
  });
  assert.equal(badAudio.status, 400);

  const accepted = await api(baseUrl, `${sharePath}/accept`, {
    method: "POST",
    cookie: userCookie,
    body: { clientId: userClient, offer: "v=0\r\nsender", audio: true }
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.audio, true);
  const adminSignal = await api(baseUrl, `${sharePath}?clientId=${adminClient}`, { cookie: adminCookie });
  assert.equal(adminSignal.data.audio, true);
  const answer = await api(baseUrl, `${sharePath}/answer`, {
    method: "POST",
    cookie: adminCookie,
    body: { clientId: adminClient, answer: "v=0\r\nviewer" }
  });
  assert.equal(answer.status, 200);

  const callStart = await api(baseUrl, `${sharePath}/call`, {
    method: "POST",
    cookie: adminCookie,
    body: { clientId: adminClient, action: "start", offer: "v=0\r\nvoice-offer" }
  });
  assert.equal(callStart.status, 201);
  const callDiagnostics = await api(baseUrl, "/api/admin/diagnostics", { cookie: adminCookie });
  assert.equal(callDiagnostics.data.screenShare.calls, 1);
  await api(baseUrl, `${sharePath}/call`, {
    method: "POST",
    cookie: adminCookie,
    body: { clientId: adminClient, action: "end" }
  });
  const endedCallDiagnostics = await api(baseUrl, "/api/admin/diagnostics", { cookie: adminCookie });
  assert.equal(endedCallDiagnostics.data.screenShare.calls, 0);

  await api(baseUrl, `${sharePath}/close`, {
    method: "POST",
    cookie: userCookie,
    body: { clientId: userClient }
  });
  const closedDiagnostics = await api(baseUrl, "/api/admin/diagnostics", { cookie: adminCookie });
  assert.equal(closedDiagnostics.data.screenShare.active, 0);
  assert.equal(closedDiagnostics.data.screenShare.pending, 0);

  for (const pathname of ["/api/admin/mysql-backups", "/api/admin/mysql-backups/example.sql/download"]) {
    const response = await api(baseUrl, pathname, { cookie: adminCookie });
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "mysql_required");
  }
  const verifyOnSqlite = await api(baseUrl, "/api/admin/mysql-backups/verify", {
    method: "POST",
    cookie: adminCookie,
    body: { name: "moviex-2026-01-01T00-00-00-000Z-abcdef12.sql" }
  });
  assert.equal(verifyOnSqlite.status, 409);
  const deleteOnSqlite = await api(baseUrl, "/api/admin/mysql-backups/example.sql", {
    method: "DELETE",
    cookie: adminCookie
  });
  assert.equal(deleteOnSqlite.status, 409);
});
