"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const available = ["ffmpeg", "ffprobe"].every((tool) => {
  const result = spawnSync(tool, ["-hide_banner", "-protocols"], { encoding: "utf8" });
  return result.status === 0 && /^\s*fd\s*$/m.test(result.stdout);
}) && (() => {
  const result = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" });
  return result.status === 0 && /\blibx264\b/.test(result.stdout) && /\baac\b/.test(result.stdout);
})();

test("MKV files are transcoded on demand with authenticated, seekable segments", {
  skip: available ? false : "FFmpeg/FFprobe with fd, libx264, and AAC support are required"
}, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "moviex-mkv-"));
  let child;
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
  const films = path.join(directory, "films");
  fs.mkdirSync(films);
  const file = path.join(films, "pelda.mkv");
  const generated = spawnSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=12",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", "24",
    "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", file
  ], { encoding: "utf8" });
  assert.equal(generated.status, 0, generated.stderr);
  const original = fs.readFileSync(file);
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(file, old, old);
  const port = await new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const value = socket.address().port;
      socket.close(() => resolve(value));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env, DB_DRIVER: "sqlite", DATABASE_PATH: path.join(directory, "db.sqlite"),
    LOCAL_VIDEO_DIRECTORY: films, LOCAL_VIDEO_IMPORT_DIRECTORY: films,
    HOST: "127.0.0.1", PORT: String(port), PUBLIC_BASE_URL: base, TMDB_ACCESS_TOKEN: "test-placeholder",
    ADMIN_EMAIL: "admin@example.com", ADMIN_PASSWORD: "AdminPassword123!", TURNSTILE_REQUIRED: "false",
    SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: ""
  };
  let output = "";
  async function start(overrides = {}) {
    child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
      env: { ...env, ...overrides }, stdio: ["ignore", "pipe", "pipe"]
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
  await start();
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@example.com", password: "AdminPassword123!" })
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  const headers = { Cookie: cookie };
  assert.equal((await fetch(`${base}/api/admin/local-videos/scan`, { method: "POST", headers })).status, 200);
  const library = await (await fetch(`${base}/api/admin/local-videos`, { headers })).json();
  const video = library.videos.find((item) => item.filename === "pelda.mkv");
  assert.ok(video);
  assert.equal((await fetch(`${base}/api/local-videos/${video.id}/transcode`)).status, 401);
  assert.equal((await fetch(`${base}/local-video/${video.id}/hls/segment/0`)).status, 401);
  const infoResponse = await fetch(`${base}/api/local-videos/${video.id}/transcode`, { headers });
  assert.equal(infoResponse.status, 200, output);
  const info = await infoResponse.json();
  assert.ok(info.duration >= 24 && info.duration < 25);
  assert.equal(info.hasAudio, true);
  const page = await fetch(base + video.playerPath, { headers });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /local-video-player\.js/);
  const playlist = await fetch(`${base}/local-video/${video.id}/hls/playlist.m3u8`, { headers });
  assert.equal(playlist.status, 200);
  assert.match(await playlist.text(), /segment\/0[\s\S]*segment\/1[\s\S]*segment\/2/);
  for (const index of [0, 1, 2]) {
    const segment = await fetch(`${base}/local-video/${video.id}/hls/segment/${index}`, { headers });
    assert.equal(segment.status, 200, output);
    assert.match(segment.headers.get("content-type"), /^video\/mp2t/);
    const bytes = Buffer.from(await segment.arrayBuffer());
    const decoded = spawnSync("ffprobe", [
      "-v", "error", "-show_entries", "stream=codec_name,codec_type", "-of", "json", "-i", "pipe:0"
    ], { input: bytes, encoding: "utf8" });
    assert.equal(decoded.status, 0, decoded.stderr);
    const streams = JSON.parse(decoded.stdout).streams;
    assert.ok(streams.some((stream) => stream.codec_type === "video" && stream.codec_name === "h264"));
    assert.ok(streams.some((stream) => stream.codec_type === "audio" && stream.codec_name === "aac"));
  }
  assert.equal((await fetch(`${base}/local-video/${video.id}/hls/segment/3`, { headers })).status, 404);
  assert.equal((await fetch(`${base}/local-video/${video.id}/hls/segment/-1`, { headers })).status, 404);
  assert.deepEqual(fs.readFileSync(file), original);

  await stop();
  await start({ PATH: path.join(directory, "no-tools") });
  const unavailable = await fetch(`${base}/api/local-videos/${video.id}/transcode`, { headers });
  assert.equal(unavailable.status, 503, output);
  assert.match((await unavailable.json()).message, /FFmpeg|FFprobe/);
  assert.deepEqual(fs.readFileSync(file), original);
});
