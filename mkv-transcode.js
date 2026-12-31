"use strict";

const { spawn } = require("node:child_process");

const SEGMENT_SECONDS = 10;
const MAX_DURATION = 7 * 24 * 60 * 60;
const MAX_SEGMENT_BYTES = 16 * 1024 * 1024;
const MAX_TRANSCODES = 2;
const MAX_PROBES = 4;

function playbackError(status, message, code = "playback_error") {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function runTool(command, args, handle, { limit, timeout, signal }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, {
        stdio: ["ignore", "pipe", "pipe", handle.fd],
        windowsHide: true
      });
    } catch (error) {
      reject(error);
      return;
    }
    let size = 0;
    const chunks = [];
    let failure = null;
    let errorOutput = "";
    const stop = (error) => {
      if (!failure) failure = error;
      child.kill();
    };
    const timer = setTimeout(() => stop(playbackError(503, "Az átalakítás túllépte az időkorlátot.", "transcode_timeout")), timeout);
    timer.unref();
    const abort = () => stop(playbackError(499, "A lejátszás megszakadt.", "transcode_aborted"));
    if (signal) {
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    }
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        stop(playbackError(503, "Az átalakított videórész túl nagy.", "transcode_output_limit"));
      } else {
        chunks.push(chunk);
      }
    });
    child.stderr.on("data", (chunk) => {
      if (errorOutput.length < 4096) errorOutput += chunk.toString().slice(0, 4096 - errorOutput.length);
    });
    child.once("error", (error) => {
      failure = error.code === "ENOENT"
        ? playbackError(503, "A szerveren nem található az FFmpeg vagy az FFprobe.", "transcode_unavailable")
        : error;
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", abort);
      if (failure) return reject(failure);
      if (code !== 0) {
        const error = playbackError(422, "Az MKV átalakítása nem sikerült. Ellenőrizd a fájlt és az FFmpeg telepítését.", "transcode_failed");
        error.toolOutput = errorOutput;
        return reject(error);
      }
      resolve(Buffer.concat(chunks));
    });
  });
}

module.exports = function registerMkvTranscode({ router, requireAuth, idPattern, openSource, logServerEvent }) {
  const cache = new Map();
  const pending = new Map();
  let activeTranscodes = 0;
  let activeProbes = 0;

  function report(error, id) {
    if (error.status !== 499) {
      logServerEvent(error.status >= 500 ? "error" : "warn", "mkv_playback_failed", {
        id, errorCode: error.code || "mkv_playback_error", detail: error.toolOutput || error.message
      });
    }
  }

  function fail(response, error, id, next) {
    report(error, id);
    if (response.destroyed || error.status === 499) return;
    if (!error.status) return next(error);
    if (error.status === 503) response.set("Retry-After", "2");
    response.status(error.status).json({ code: error.code, message: error.message });
  }

  async function metadata(id) {
    const source = await openSource(id);
    const key = `${source.stat.size}:${Math.trunc(source.stat.mtimeMs)}:${source.stat.ino}:${source.pathHash || ""}`;
    const cached = cache.get(id);
    if (cached && cached.key === key) {
      await source.handle.close();
      return cached.value;
    }
    const current = pending.get(id);
    if (current && current.key === key) {
      await source.handle.close();
      return current.promise;
    }
    if (activeProbes >= MAX_PROBES) {
      await source.handle.close();
      throw playbackError(503, "A szerver jelenleg más videókat vizsgál. Próbáld újra később.", "probe_busy");
    }
    activeProbes++;
    const promise = (async () => {
      try {
        const output = await runTool("ffprobe", [
          "-v", "error", "-protocol_whitelist", "fd,pipe", "-fd", "3",
          "-show_entries", "format=duration:stream=codec_type", "-of", "json", "-i", "fd:"
        ], source.handle, { limit: 256 * 1024, timeout: 30000 });
        let parsed;
        try {
          parsed = JSON.parse(output.toString("utf8"));
        } catch {
          throw playbackError(422, "Az MKV adatai nem olvashatók.", "invalid_mkv");
        }
        const duration = Number(parsed.format?.duration);
        if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_DURATION ||
            !parsed.streams?.some((stream) => stream.codec_type === "video")) {
          throw playbackError(422, "Az MKV időtartama vagy videosávja nem olvasható.", "invalid_mkv");
        }
        const value = { duration, hasAudio: parsed.streams.some((stream) => stream.codec_type === "audio"), key };
        if (cache.size >= 256 && !cache.has(id)) cache.delete(cache.keys().next().value);
        cache.set(id, { key, value });
        return value;
      } finally {
        activeProbes--;
        await source.handle.close();
      }
    })();
    pending.set(id, { key, promise });
    try {
      return await promise;
    } finally {
      if (pending.get(id)?.promise === promise) pending.delete(id);
    }
  }

  router.get("/api/local-videos/:id/transcode", requireAuth, async (request, response, next) => {
    if (!idPattern.test(request.params.id)) return response.status(404).json({ message: "A videó nem található." });
    try {
      const { duration, hasAudio } = await metadata(request.params.id);
      response.json({ duration, hasAudio });
    } catch (error) {
      fail(response, error, request.params.id, next);
    }
  });

  router.get("/local-video/:id/hls/playlist.m3u8", requireAuth, async (request, response, next) => {
    const { id } = request.params;
    if (!idPattern.test(id)) return response.status(404).send("A videó nem található.");
    try {
      const { duration } = await metadata(id);
      const count = Math.ceil(duration / SEGMENT_SECONDS);
      const ticket = typeof request.query.ticket === "string" &&
        /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(request.query.ticket)
        ? `?ticket=${encodeURIComponent(request.query.ticket)}` : "";
      const lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-PLAYLIST-TYPE:VOD",
        `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`, "#EXT-X-MEDIA-SEQUENCE:0", "#EXT-X-INDEPENDENT-SEGMENTS"];
      for (let index = 0; index < count; index++) {
        if (index) lines.push("#EXT-X-DISCONTINUITY");
        lines.push(`#EXTINF:${Math.min(SEGMENT_SECONDS, duration - index * SEGMENT_SECONDS).toFixed(3)},`, `segment/${index}${ticket}`);
      }
      lines.push("#EXT-X-ENDLIST");
      response.set("Cache-Control", "no-store").type("application/vnd.apple.mpegurl").send(`${lines.join("\n")}\n`);
    } catch (error) {
      fail(response, error, id, next);
    }
  });

  router.get("/local-video/:id/hls/segment/:index", requireAuth, async (request, response, next) => {
    const { id, index: rawIndex } = request.params;
    if (!idPattern.test(id) || !/^(0|[1-9]\d{0,5})$/.test(rawIndex)) {
      return response.status(404).send("A videórész nem található.");
    }
    const abort = new AbortController();
    response.once("close", () => { if (!response.writableEnded) abort.abort(); });
    let source;
    let acquired = false;
    try {
      const { duration, key } = await metadata(id);
      const start = Number(rawIndex) * SEGMENT_SECONDS;
      if (start >= duration) return response.status(404).send("A videórész nem található.");
      if (abort.signal.aborted) return;
      if (activeTranscodes >= MAX_TRANSCODES) {
        throw playbackError(503, "A szerver jelenleg más videókat alakít át. Próbáld újra később.", "transcode_busy");
      }
      activeTranscodes++;
      acquired = true;
      source = await openSource(id);
      const sourceKey = `${source.stat.size}:${Math.trunc(source.stat.mtimeMs)}:${source.stat.ino}:${source.pathHash || ""}`;
      if (sourceKey !== key) throw playbackError(409, "A videófájl megváltozott; indítsd újra a lejátszást.", "video_changed");
      const output = await runTool("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-filter_threads", "2", "-ss", String(start),
        "-threads", "2",
        "-protocol_whitelist", "fd,pipe", "-fd", "3", "-i", "fd:",
        "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-t", String(SEGMENT_SECONDS),
        "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-crf", "23",
        "-maxrate", "5000k", "-bufsize", "10000k", "-pix_fmt", "yuv420p",
        "-vf", "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-c:a", "aac", "-ac", "2", "-b:a", "128k", "-f", "mpegts", "pipe:1"
      ], source.handle, { limit: MAX_SEGMENT_BYTES, timeout: 120000, signal: abort.signal });
      if (!output.length) throw playbackError(422, "Az átalakított videórész üres.", "empty_segment");
      if (!response.destroyed) response.set("Cache-Control", "no-store").type("video/mp2t").send(output);
    } catch (error) {
      fail(response, error, id, next);
    } finally {
      if (source) await source.handle.close().catch((error) => {
        logServerEvent("error", "mkv_file_close_failed", { id, errorCode: error.code || "close_error" });
      });
      if (acquired) activeTranscodes--;
    }
  });
};

module.exports.playbackError = playbackError;
