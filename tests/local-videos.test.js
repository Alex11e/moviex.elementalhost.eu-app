"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("admin uploads, shares, attaches and removes persistent local videos", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "moviex-videos-"));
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
        LOCAL_VIDEO_DIRECTORY: path.join(directory, "films"), LOCAL_VIDEO_MAX_BYTES: "64",
        HOST: "127.0.0.1", PORT: String(port), ADMIN_EMAIL: "admin@example.com",
        ADMIN_PASSWORD: "AdminPassword123!", TURNSTILE_REQUIRED: "false"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(output);
      try { if ((await fetch(`${base}/api/health`)).ok) return; } catch {}
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Server did not start: ${output}`);
  }
  async function stop() {
    if (child && child.exitCode === null) {
      const stopped = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await stopped;
    }
  }
  t.after(async () => {
    await stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  async function api(url, { method = "GET", json, raw, filename, cookie = "" } = {}) {
    const headers = { Cookie: cookie };
    if (json !== undefined) headers["Content-Type"] = "application/json";
    if (raw !== undefined) {
      headers["Content-Type"] = "application/octet-stream";
      headers["X-Video-Filename"] = encodeURIComponent(filename);
    }
    const response = await fetch(base + url, {
      method, headers, body: json !== undefined ? JSON.stringify(json) : raw
    });
    const body = await response.json();
    return {
      status: response.status, body,
      cookie: (response.headers.get("set-cookie") || "").split(";")[0]
    };
  }

  await start();
  assert.equal((await api("/api/admin/local-videos")).status, 401);
  const login = await api("/api/auth/login", {
    method: "POST", json: { email: "admin@example.com", password: "AdminPassword123!" }
  });
  assert.equal(login.status, 200);
  const cookie = login.cookie;
  const visitor = await api("/api/auth/register", {
    method: "POST", json: { email: "viewer@example.com", password: "UserPassword123!" }
  });
  assert.equal(visitor.status, 201);
  assert.equal((await api("/api/admin/local-videos", { cookie: visitor.cookie })).status, 403);

  const videoBytes = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypisom-vid")]);
  assert.equal((await api("/api/admin/local-videos", {
    method: "POST", raw: videoBytes, filename: "film.mp4"
  })).status, 401);
  assert.equal((await api("/api/admin/local-videos", {
    method: "POST", raw: Buffer.alloc(65), filename: "nagy.mp4", cookie
  })).status, 413);
  assert.equal((await api("/api/admin/local-videos", {
    method: "POST", raw: Buffer.from("not-video-content"), filename: "hibas.mp4", cookie
  })).status, 415);
  assert.equal((await api("/api/admin/local-videos", {
    method: "POST", raw: videoBytes, filename: "film.html", cookie
  })).status, 400);
  const invalidStream = http.request(`${base}/api/admin/local-videos`, {
    method: "POST",
    headers: {
      Cookie: cookie, "Content-Type": "application/octet-stream",
      "X-Video-Filename": "invalid.mp4", "Content-Length": "60"
    }
  });
  invalidStream.on("error", () => {});
  const invalidResponse = new Promise((resolve) => invalidStream.once("response", resolve));
  invalidStream.write("not-a-video-file");
  let responseTimeout;
  const earlyResponse = await Promise.race([
    invalidResponse,
    new Promise((resolve) => { responseTimeout = setTimeout(() => resolve(null), 3000); })
  ]);
  clearTimeout(responseTimeout);
  assert.ok(earlyResponse, "Invalid file signatures should be rejected without receiving the full upload");
  assert.equal(earlyResponse.statusCode, 415);
  earlyResponse.resume();
  invalidStream.destroy();

  const uploaded = await api("/api/admin/local-videos", {
    method: "POST", raw: videoBytes, filename: "Teszt film.mp4", cookie
  });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  const { id, playerPath } = uploaded.body.video;
  for (const [filename, bytes] of [
    ["egy.webm", Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(8)])],
    ["ketto.mkv", Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(8)])],
    ["harom.mov", videoBytes]
  ]) {
    const result = await api("/api/admin/local-videos", { method: "POST", raw: bytes, filename, cookie });
    assert.equal(result.status, 201);
    assert.equal((await api(`/api/admin/local-videos/${result.body.video.id}`, {
      method: "DELETE", cookie
    })).status, 200);
  }
  const pending = http.request(`${base}/api/admin/local-videos`, {
    method: "POST",
    headers: {
      Cookie: cookie, "Content-Type": "application/octet-stream",
      "X-Video-Filename": "interrupted.mp4", "Content-Length": "60"
    }
  });
  pending.on("error", () => {});
  pending.write(videoBytes);
  let temporaryExists = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (fs.readdirSync(path.join(directory, "films")).some((name) => name.endsWith(".upload"))) {
      temporaryExists = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(temporaryExists, "The partial upload should be streamed to disk");
  assert.equal((await api("/api/admin/local-videos", {
    method: "POST", raw: videoBytes, filename: "parallel.mp4", cookie
  })).status, 409);
  pending.destroy();
  for (let attempt = 0; attempt < 100; attempt++) {
    if (!fs.readdirSync(path.join(directory, "films")).some((name) => name.endsWith(".upload"))) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(!fs.readdirSync(path.join(directory, "films")).some((name) => name.endsWith(".upload")));
  assert.match(playerPath, /^\/player\?v=/);
  const guestPlayer = await fetch(base + playerPath);
  assert.equal(guestPlayer.status, 401);
  assert.match(await guestPlayer.text(), /bejelentkez/i);
  assert.equal(guestPlayer.headers.get("cache-control"), "no-store");
  assert.equal((await fetch(`${base}/local-video/${id}`, { headers: { Range: "bytes=4-9" } })).status, 401);
  const player = await fetch(base + playerPath, { headers: { Cookie: visitor.cookie } });
  assert.equal(player.status, 200);
  assert.match(await player.text(), new RegExp(`/local-video/${id}`));
  const partial = await fetch(`${base}/local-video/${id}`, { headers: { Cookie: visitor.cookie, Range: "bytes=4-9" } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("content-type"), "video/mp4");
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), videoBytes.subarray(4, 10));

  for (const [mediaType, tmdbId, title] of [["movie", 100, "Film"], ["tv", 200, "Sorozat"]]) {
    const saved = await api("/api/admin/catalog", {
      method: "POST", cookie, json: { mediaType, tmdbId, record: { title, isCustom: true } }
    });
    assert.equal(saved.status, 201);
  }
  const movie = await api(`/api/admin/local-videos/${id}/attach`, {
    method: "POST", cookie, json: { mediaType: "movie", tmdbId: 100 }
  });
  const episode = await api(`/api/admin/local-videos/${id}/attach`, {
    method: "POST", cookie, json: { mediaType: "tv", tmdbId: 200, seasonNumber: 1, episodeNumber: 2 }
  });
  assert.equal(movie.status, 201);
  assert.equal(episode.status, 201);
  assert.equal((await api(`/api/admin/local-videos/${id}/attach`, {
    method: "POST", cookie, json: { mediaType: "tv", tmdbId: 200, seasonNumber: 1, episodeNumber: 2 }
  })).status, 409);
  assert.equal((await api("/api/video-links/movie/100")).status, 401);
  assert.equal((await api("/api/video-links/tv/200?seasonNumber=1&episodeNumber=2")).status, 401);
  const movieLinks = await api("/api/video-links/movie/100", { cookie: visitor.cookie });
  assert.equal(movieLinks.body.links[0].url, playerPath);
  const episodeLinks = await api("/api/video-links/tv/200?seasonNumber=1&episodeNumber=2", { cookie: visitor.cookie });
  assert.equal(episodeLinks.body.links[0].url, playerPath);
  assert.equal((await api(`/api/admin/local-videos/${id}`, { method: "DELETE", cookie })).status, 409);

  await stop();
  await start();
  assert.equal((await fetch(base + playerPath, { headers: { Cookie: visitor.cookie } })).status, 200);
  assert.deepEqual(Buffer.from(await (await fetch(`${base}/local-video/${id}`, { headers: { Cookie: visitor.cookie } })).arrayBuffer()), videoBytes);
  assert.equal((await api("/api/auth/logout", { method: "POST", cookie: visitor.cookie })).status, 200);
  assert.equal((await fetch(base + playerPath, { headers: { Cookie: visitor.cookie } })).status, 401);
  assert.equal((await fetch(`${base}/local-video/${id}`, { headers: { Cookie: visitor.cookie } })).status, 401);
  assert.equal((await api("/api/video-links/movie/100", { cookie: visitor.cookie })).status, 401);
  assert.equal((await api(`/api/admin/video-links/${movie.body.id}`, { method: "DELETE", cookie })).status, 200);
  assert.equal((await api(`/api/admin/video-links/${episode.body.id}`, { method: "DELETE", cookie })).status, 200);
  assert.equal((await api(`/api/admin/local-videos/${id}`, { method: "DELETE", cookie })).status, 200);
  assert.equal((await fetch(base + playerPath, { headers: { Cookie: cookie } })).status, 404);
  assert.deepEqual(fs.readdirSync(path.join(directory, "films")), []);
});
