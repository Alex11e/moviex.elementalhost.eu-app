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
  async function start(importDirectory = path.join(directory, "import")) {
    child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
      env: {
        ...process.env, DB_DRIVER: "sqlite", DATABASE_PATH: path.join(directory, "db.sqlite"),
        LOCAL_VIDEO_DIRECTORY: path.join(directory, "films"), LOCAL_VIDEO_MAX_BYTES: "64",
        LOCAL_VIDEO_IMPORT_DIRECTORY: importDirectory === null ? "" : importDirectory,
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
  const helper = await fetch(`${base}/js/video-source-policy.js?v=2`);
  assert.equal(helper.headers.get("cache-control"), "no-cache");
  assert.match(await helper.text(), /isLocalVideoPlayer/);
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
  const second = await api("/api/admin/local-videos", {
    method: "POST", raw: videoBytes.subarray(0, 12), filename: "Árvíz_100%.mp4", cookie
  });
  assert.equal(second.status, 201);
  const results = await api("/api/admin/local-videos?q=100%25&sort=name", { cookie });
  assert.deepEqual(results.body.videos.map((video) => video.filename), ["Árvíz_100%.mp4"]);
  const noWildcard = await api("/api/admin/local-videos?q=_", { cookie });
  assert.deepEqual(noWildcard.body.videos.map((video) => video.filename), ["Árvíz_100%.mp4"]);
  const unicodeCase = await api(`/api/admin/local-videos?q=${encodeURIComponent("árvíz")}`, { cookie });
  assert.deepEqual(unicodeCase.body.videos.map((video) => video.filename), ["Árvíz_100%.mp4"]);
  const sized = await api("/api/admin/local-videos?sort=size", { cookie });
  assert.deepEqual(sized.body.videos.map((video) => video.id), [id, second.body.video.id]);
  assert.equal((await api("/api/admin/local-videos?sort=invalid", { cookie })).status, 400);
  assert.equal((await api(`/api/admin/local-videos/${second.body.video.id}`, {
    method: "DELETE", cookie
  })).status, 200);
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

  assert.equal((await api(`/api/local-videos/${id}/playback-ticket`, { method: "POST" })).status, 401);
  const ticketResult = await api(`/api/local-videos/${id}/playback-ticket`, {
    method: "POST", cookie: visitor.cookie
  });
  assert.equal(ticketResult.status, 201, JSON.stringify(ticketResult.body));
  const { ticket, expiresAt, videoId, playerPath: ticketPlayerPath } = ticketResult.body;
  assert.equal(videoId, id);
  assert.ok(expiresAt > Date.now());
  assert.match(ticket, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.match(ticketPlayerPath, /\/player\?v=.+&ticket=/);
  const ticketedPlayer = await fetch(base + ticketPlayerPath);
  assert.equal(ticketedPlayer.status, 200);
  const ticketedPlayerHtml = await ticketedPlayer.text();
  assert.match(ticketedPlayerHtml, new RegExp(`/local-video/${id}\\?ticket=`));
  assert.match(ticketedPlayerHtml, /js\/local-video-player\.js/);
  assert.match(ticketedPlayerHtml, /data-mode="direct"/);
  assert.match(ticketedPlayer.headers.get("content-security-policy") || "", /script-src 'self'/);
  const ticketedRange = await fetch(`${base}/local-video/${id}?ticket=${encodeURIComponent(ticket)}`, {
    headers: { Range: "bytes=4-9" }
  });
  assert.equal(ticketedRange.status, 206);
  assert.deepEqual(Buffer.from(await ticketedRange.arrayBuffer()), videoBytes.subarray(4, 10));
  assert.equal((await fetch(`${base}/player?v=${id}&ticket=${encodeURIComponent(`${ticket}A`)}`)).status, 401);
  assert.equal((await fetch(
    `${base}/player?v=00000000-0000-4000-8000-000000000000&ticket=${encodeURIComponent(ticket)}`
  )).status, 401);
  assert.equal((await fetch(
    `${base}/local-video/${id}?ticket=${encodeURIComponent(`${ticket}A`)}`
  )).status, 401);
  assert.equal((await api(`/api/local-videos/${id}/playback-ticket?ticket=${encodeURIComponent(ticket)}`, {
    method: "POST"
  })).status, 401);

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

  const viewer = await api("/api/auth/login", {
    method: "POST", json: { email: "viewer@example.com", password: "UserPassword123!" }
  });
  assert.equal((await api("/api/admin/local-videos/scan", { cookie: viewer.cookie })).status, 403);
  assert.equal((await api("/api/admin/local-videos/scan", { method: "POST" })).status, 401);
  const nested = path.join(directory, "import", "Sorozat", "1. evad");
  fs.mkdirSync(nested, { recursive: true });
  const importedFile = path.join(nested, "Resz.mp4");
  fs.writeFileSync(importedFile, videoBytes);
  fs.writeFileSync(path.join(nested, "hibas.mp4"), "not-a-video-file");
  fs.writeFileSync(path.join(nested, "resz.upload"), videoBytes);
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(importedFile, old, old);
  fs.utimesSync(path.join(nested, "hibas.mp4"), old, old);
  const outside = path.join(directory, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "outside.mp4"), videoBytes);
  fs.utimesSync(path.join(outside, "outside.mp4"), old, old);
  try {
    fs.symlinkSync(outside, path.join(directory, "import", "link"), process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (!["EPERM", "EACCES", "ENOSYS"].includes(error.code)) throw error;
    t.diagnostic(`Symbolic link test unavailable: ${error.code}`);
  }
  const scan = await api("/api/admin/local-videos/scan", { method: "POST", cookie });
  assert.equal(scan.status, 200);
  assert.equal(scan.body.stats.added, 1);
  assert.equal(scan.body.stats.invalid, 1);
  let library = await api("/api/admin/local-videos", { cookie });
  assert.equal(library.body.videos.length, 1);
  const imported = library.body.videos[0];
  assert.equal(imported.origin, "folder");
  assert.equal(imported.folderPath, path.join("Sorozat", "1. evad", "Resz.mp4"));
  assert.equal(imported.availability, "available");
  assert.equal((await fetch(base + imported.playerPath)).status, 401);
  const importedRange = await fetch(`${base}/local-video/${imported.id}`, {
    headers: { Cookie: viewer.cookie, Range: "bytes=4-9" }
  });
  assert.equal(importedRange.status, 206);
  assert.deepEqual(Buffer.from(await importedRange.arrayBuffer()), videoBytes.subarray(4, 10));
  assert.equal((await fetch(`${base}/local-video/${imported.id}`, {
    headers: { Cookie: viewer.cookie, Range: "bytes=1000-1001" }
  })).status, 416);
  assert.equal((await fetch(`${base}/local-video/${imported.id}`, {
    method: "HEAD", headers: { Cookie: viewer.cookie }
  })).headers.get("content-length"), String(videoBytes.length));
  assert.equal((await api(`/api/admin/local-videos/${imported.id}/attach`, {
    method: "POST", cookie, json: { mediaType: "tv", tmdbId: 200, seasonNumber: 1, episodeNumber: 2 }
  })).status, 201);
  assert.equal((await api(`/api/admin/local-videos/${imported.id}`, { method: "DELETE", cookie })).status, 409);
  assert.deepEqual(fs.readFileSync(importedFile), videoBytes);
  assert.equal((await api("/api/admin/local-videos/scan", { method: "POST", cookie })).body.stats.added, 0);

  fs.appendFileSync(importedFile, Buffer.from("extra"));
  assert.equal((await fetch(`${base}/local-video/${imported.id}`, { headers: { Cookie: viewer.cookie } })).status, 409);
  await api("/api/admin/local-videos/scan", { method: "POST", cookie });
  library = await api("/api/admin/local-videos", { cookie });
  assert.equal(library.body.videos[0].availability, "changing");
  fs.utimesSync(importedFile, old, old);
  await api("/api/admin/local-videos/scan", { method: "POST", cookie });
  assert.equal((await fetch(`${base}/local-video/${imported.id}`, { headers: { Cookie: viewer.cookie } })).status, 200);
  const movedFile = `${importedFile}.moved`;
  fs.renameSync(importedFile, movedFile);
  await api("/api/admin/local-videos/scan", { method: "POST", cookie });
  library = await api("/api/admin/local-videos", { cookie });
  assert.equal(library.body.videos[0].availability, "missing");
  assert.equal((await fetch(`${base}/local-video/${imported.id}`, { headers: { Cookie: viewer.cookie } })).status, 404);
  fs.renameSync(movedFile, importedFile);
  await api("/api/admin/local-videos/scan", { method: "POST", cookie });
  assert.equal((await api("/api/admin/local-videos", { cookie })).body.videos[0].id, imported.id);

  await stop();
  await start();
  await api("/api/admin/local-videos/scan", { method: "POST", cookie });
  assert.equal((await api("/api/admin/local-videos", { cookie })).body.videos[0].id, imported.id);
  const automatic = path.join(nested, "Automatikus.mp4");
  fs.writeFileSync(automatic, videoBytes);
  fs.utimesSync(automatic, old, old);
  let found = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const result = await api("/api/admin/local-videos", { cookie });
    if (result.body.videos.some((video) => video.filename === "Automatikus.mp4")) {
      found = true;
      break;
    }
  }
  assert.ok(found, `The running server should automatically discover new folder videos: ${output}`);
  assert.deepEqual(fs.readFileSync(automatic), videoBytes);
  const newRoot = path.join(directory, "another-import");
  const replacementDir = path.join(newRoot, "Sorozat", "1. evad");
  fs.mkdirSync(replacementDir, { recursive: true });
  const replacement = path.join(replacementDir, "Resz.mp4");
  fs.copyFileSync(importedFile, replacement);
  fs.utimesSync(replacement, old, old);
  await stop();
  await start(newRoot);
  await api("/api/admin/local-videos/scan", { method: "POST", cookie });
  assert.equal((await fetch(`${base}/local-video/${imported.id}`, { headers: { Cookie: viewer.cookie } })).status, 404);
  library = await api("/api/admin/local-videos", { cookie });
  assert.ok(library.body.videos.some((video) => video.filename === "Resz.mp4" && video.id !== imported.id && video.availability === "available"));
  assert.ok(library.body.videos.some((video) => video.id === imported.id && video.availability === "missing"));
  assert.ok(fs.existsSync(importedFile));
  assert.ok(fs.existsSync(replacement));

  await stop();
  await start(null);
  const defaultScan = await api("/api/admin/local-videos/scan", { method: "POST", cookie });
  assert.equal(defaultScan.body.directory, path.join(directory, "films"));
  const sharedUpload = await api("/api/admin/local-videos", {
    method: "POST", raw: videoBytes, filename: "Feltoltott.mp4", cookie
  });
  assert.equal(sharedUpload.status, 201);
  const managedFile = path.join(directory, "films", `${sharedUpload.body.video.id}.mp4`);
  fs.utimesSync(managedFile, old, old);
  const sharedDir = path.join(directory, "films", "Sajat filmek");
  fs.mkdirSync(sharedDir);
  const sharedFile = path.join(sharedDir, "Eredeti.mp4");
  fs.writeFileSync(sharedFile, videoBytes);
  fs.utimesSync(sharedFile, old, old);
  const pendingId = "a6934f6e-09c8-4ed1-8a77-7ce15a68d032";
  const pendingFile = path.join(directory, "films", `${pendingId}.mp4`);
  const pendingMarker = path.join(directory, "films", `${pendingId}.uploading`);
  fs.writeFileSync(pendingFile, videoBytes);
  fs.writeFileSync(pendingMarker, "");
  fs.utimesSync(pendingFile, old, old);
  assert.equal((await api("/api/admin/local-videos/scan", { method: "POST", cookie })).body.stats.added, 1);
  library = await api("/api/admin/local-videos", { cookie });
  assert.equal(library.body.videos.filter((video) => video.filename === "Feltoltott.mp4").length, 1);
  assert.ok(!library.body.videos.some((video) => video.filename === `${pendingId}.mp4`));
  const shared = library.body.videos.find((video) => video.filename === "Eredeti.mp4");
  assert.equal(shared.origin, "folder");
  assert.equal((await api(`/api/admin/local-videos/${shared.id}`, { method: "DELETE", cookie })).status, 409);
  fs.unlinkSync(pendingMarker);
  assert.equal((await api("/api/admin/local-videos/scan", { method: "POST", cookie })).body.stats.added, 1);
  library = await api("/api/admin/local-videos", { cookie });
  assert.equal(library.body.videos.find((video) => video.filename === `${pendingId}.mp4`).origin, "folder");
  assert.equal((await api("/api/admin/local-videos/scan", { method: "POST", cookie })).body.stats.added, 0);
  assert.deepEqual(fs.readFileSync(sharedFile), videoBytes);
  assert.deepEqual(fs.readFileSync(pendingFile), videoBytes);

  await stop();
  await start(directory);
  assert.equal((await api("/api/admin/local-videos/scan", { method: "POST", cookie })).status, 200);
  library = await api("/api/admin/local-videos", { cookie });
  assert.equal(library.body.videos.filter((video) => video.filename === "Feltoltott.mp4").length, 1);
  assert.deepEqual(fs.readFileSync(sharedFile), videoBytes);
});
