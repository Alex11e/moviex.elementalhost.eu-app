"use strict";

const crypto = require("node:crypto");
const { once } = require("node:events");
const { constants } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const express = require("express");
const createFolderVideos = require("./folder-videos");
const registerMkvTranscode = require("./mkv-transcode");
const { playbackError } = registerMkvTranscode;

const MAX_VIDEO_BYTES = 10 * 1024 ** 3;
const configuredLimit = process.env.LOCAL_VIDEO_MAX_BYTES
  ? Number(process.env.LOCAL_VIDEO_MAX_BYTES) : MAX_VIDEO_BYTES;
if (!Number.isSafeInteger(configuredLimit) || configuredLimit < 1 || configuredLimit > MAX_VIDEO_BYTES) {
  throw new Error("LOCAL_VIDEO_MAX_BYTES must be between 1 and 10737418240.");
}
const directory = path.resolve(__dirname, process.env.LOCAL_VIDEO_DIRECTORY || "data/films");
const importDirectory = path.resolve(__dirname, process.env.LOCAL_VIDEO_IMPORT_DIRECTORY || directory);
const types = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".mov": "video/quicktime"
};
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function validVideoHeader(extension, header) {
  if (header.length < 12) return false;
  if (extension === ".webm" || extension === ".mkv") {
    return header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  }
  const atom = header.toString("ascii", 4, 8);
  return atom === "ftyp" || (extension === ".mov" && ["moov", "mdat", "wide", "free"].includes(atom));
}

function videoPath(id, extension) {
  return path.join(directory, `${id}${extension}`);
}

function publicVideo(row) {
  return {
    id: row.id,
    filename: row.filename,
    size: Number(row.size_bytes),
    createdAt: row.created_at,
    origin: row.relative_path == null ? "upload" : "folder",
    folderPath: row.relative_path || null,
    availability: row.status || "available",
    playerPath: `/player?v=${row.id}`
  };
}

module.exports = function createLocalVideosRouter({
  db, requireAuth, requireAdmin, logServerEvent, safeLogErrorMessage, recordAdminAudit, clearRequestBodyTimeout,
  mediaTicket
}) {
  const router = express.Router();
  const activeUploads = new Set();
  const folderVideos = createFolderVideos({
    db, directory, importDirectory, types, idPattern, validVideoHeader, logServerEvent, safeLogErrorMessage
  });
  router.startFolderScanner = folderVideos.start;

  async function openMkvSource(id) {
    const video = await db.get(`SELECT v.extension, v.size_bytes, f.relative_path, f.path_hash, f.mtime_ms, f.status
      FROM uploaded_videos v LEFT JOIN folder_videos f ON f.video_id = v.id WHERE v.id = ?`, [id]);
    if (!video || video.extension !== ".mkv") throw playbackError(404, "Az MKV-videó nem található.", "video_not_found");
    if (video.relative_path != null && video.status !== "available") {
      throw playbackError(404, "A mappában lévő videó jelenleg nem érhető el.", "video_unavailable");
    }
    let opened;
    try {
      if (video.relative_path != null) {
        opened = await folderVideos.openVideo(video.relative_path, video.path_hash);
      } else {
        const file = videoPath(id, video.extension);
        if ((await fs.lstat(file)).isSymbolicLink()) throw playbackError(404, "A videófájl nem található.", "video_not_found");
        const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
        opened = { handle };
        opened.stat = await handle.stat();
      }
      if (!opened.stat.isFile() || opened.stat.size !== Number(video.size_bytes) ||
          (video.relative_path != null && Math.trunc(opened.stat.mtimeMs) !== Number(video.mtime_ms))) {
        throw playbackError(409, "A videófájl megváltozott; várd meg az újabb beolvasást.", "video_changed");
      }
      return { ...opened, pathHash: video.path_hash };
    } catch (error) {
      if (opened) await opened.handle.close();
      if (error.code === "ENOENT" || error.code === "FOLDER_VIDEO_ROOT_CHANGED") {
        throw playbackError(404, "A videófájl nem található.", "video_not_found");
      }
      throw error;
    }
  }

  registerMkvTranscode({ router, requireAuth, idPattern, openSource: openMkvSource, logServerEvent });

  router.get("/api/admin/local-videos/scan", requireAdmin, (request, response) => {
    response.json({ ...folderVideos.status(), directory: folderVideos.importDirectory });
  });

  router.post("/api/admin/local-videos/scan", requireAdmin, async (request, response, next) => {
    try {
      const result = await folderVideos.scan();
      await recordAdminAudit(request.user, "video.scan", "folder", "Filmmappa beolvasása");
      response.json({ ...result, directory: folderVideos.importDirectory });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/admin/local-videos", requireAdmin, async (request, response, next) => {
    try {
      const offset = Number(request.query.offset || 0);
      if (!Number.isSafeInteger(offset) || offset < 0) {
        return response.status(400).json({ message: "Érvénytelen oldalszám." });
      }
      const query = request.query.q;
      const sort = request.query.sort || "newest";
      const ordering = {
        newest: "v.created_at DESC, v.id DESC",
        oldest: "v.created_at ASC, v.id ASC",
        name: "v.filename ASC, v.id DESC",
        size: "v.size_bytes DESC, v.id DESC"
      };
      if ((query !== undefined && (typeof query !== "string" || query.length > 255)) ||
          typeof sort !== "string" || !Object.hasOwn(ordering, sort)) {
        return response.status(400).json({ message: "Érvénytelen keresés vagy rendezés." });
      }
      const term = (query || "").trim();
      const filenameFilter = db.driver === "sqlite"
        ? "moviex_filename_contains(v.filename, ?) = 1"
        : "LOWER(v.filename) LIKE LOWER(?) ESCAPE '!'";
      const searchParameter = db.driver === "sqlite" ? term : `%${term.replace(/[!%_]/g, "!$&")}%`;
      const rows = await db.all(
        `SELECT v.id, v.filename, v.extension, v.size_bytes, v.created_at, f.relative_path, f.status
         FROM uploaded_videos v LEFT JOIN folder_videos f ON f.video_id = v.id
         WHERE ${filenameFilter} ORDER BY ${ordering[sort]} LIMIT 101 OFFSET ?`,
        [searchParameter, offset]
      );
      response.json({ videos: rows.slice(0, 100).map(publicVideo), hasMore: rows.length > 100, maxBytes: configuredLimit });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/admin/local-videos", (request, response, next) => {
    response.set("Connection", "close");
    next();
  }, requireAdmin, async (request, response, next) => {
    const length = Number(request.headers["content-length"]);
    let filename;
    try {
      filename = path.win32.basename(decodeURIComponent(String(request.headers["x-video-filename"] || ""))).trim();
    } catch {
      return response.status(400).json({ message: "Érvénytelen fájlnév." });
    }
    const extension = path.extname(filename).toLowerCase();
    if (!filename || filename.length > 255 || /[\u0000-\u001f\u007f]/.test(filename) || !types[extension]) {
      return response.status(400).json({ message: "MP4, WebM, MKV vagy MOV fájlt válassz." });
    }
    if (!Number.isSafeInteger(length) || length < 1 || length > configuredLimit) {
      return response.status(413).json({ message: "A fájl üres, vagy meghaladja a megengedett méretet." });
    }
    if (!request.is("application/octet-stream")) {
      return response.status(415).json({ message: "Érvénytelen feltöltési formátum." });
    }
    if (activeUploads.size) {
      return response.status(409).json({ message: "Már folyamatban van egy videófeltöltés." });
    }

    const id = crypto.randomUUID();
    const temporary = videoPath(id, ".upload");
    const destination = videoPath(id, extension);
    const marker = videoPath(id, ".uploading");
    let handle;
    let temporaryCreated = false;
    let finalCreated = false;
    let markerCreated = false;
    let saved = false;
    activeUploads.add(id);
    clearRequestBodyTimeout(request);
    request.setTimeout(120000, () => {
      logServerEvent("warn", "local_video_upload_timeout", { id });
      request.destroy();
    });
    logServerEvent("info", "local_video_upload_started", { id, filename, size: length, actorId: request.user.id });
    try {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      handle = await fs.open(temporary, "wx", 0o600);
      temporaryCreated = true;
      let received = 0;
      let header = Buffer.alloc(0);
      let headerValidated = false;
      for await (const chunk of request) {
        received += chunk.length;
        if (received > length || received > configuredLimit) throw new Error("A feltöltés meghaladta a megadott méretet.");
        if (header.length < 12) {
          header = Buffer.concat([header, chunk.subarray(0, 12 - header.length)]);
        }
        if (header.length === 12 && !headerValidated) {
          if (!validVideoHeader(extension, header)) {
            await handle.close();
            handle = null;
            await fs.unlink(temporary);
            temporaryCreated = false;
            const finished = once(response, "finish");
            response.status(415).json({ message: "A fájl tartalma nem felel meg a kiválasztott videóformátumnak." });
            await finished;
            return;
          }
          headerValidated = true;
        }
        await handle.writeFile(chunk);
      }
      if (received !== length) throw new Error("A feltöltés idő előtt megszakadt.");
      if (!headerValidated) {
        await handle.close();
        handle = null;
        await fs.unlink(temporary);
        temporaryCreated = false;
        return response.status(415).json({ message: "A fájl tartalma nem felel meg a kiválasztott videóformátumnak." });
      }
      await handle.close();
      handle = null;
      await fs.writeFile(marker, "", { flag: "wx", mode: 0o600 });
      markerCreated = true;
      await fs.rename(temporary, destination);
      temporaryCreated = false;
      finalCreated = true;
      const createdAt = new Date().toISOString();
      await db.run(
        "INSERT INTO uploaded_videos (id, filename, extension, size_bytes, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)",
        [id, filename, extension, received, createdAt, request.user.id]
      );
      saved = true;
      logServerEvent("info", "local_video_upload_completed", { id, filename, size: received });
      await recordAdminAudit(request.user, "video.upload", id, `${filename} · ${received} bytes`);
      response.status(201).json({ video: publicVideo({ id, filename, size_bytes: received, created_at: createdAt }) });
    } catch (error) {
      logServerEvent("error", "local_video_upload_failed", { id, error: safeLogErrorMessage(error) });
      if (!response.destroyed) next(error);
    } finally {
      if (handle) {
        try { await handle.close(); } catch (error) {
          logServerEvent("warn", "local_video_close_failed", { id, error: safeLogErrorMessage(error) });
        }
      }
      if (!saved) {
        for (const file of [...(temporaryCreated ? [temporary] : []), ...(finalCreated ? [destination] : [])]) {
          try {
            await fs.unlink(file);
            if (file === destination) finalCreated = false;
          } catch (error) {
            if (error.code === "ENOENT" && file === destination) finalCreated = false;
            if (error.code !== "ENOENT") logServerEvent("error", "local_video_cleanup_failed", { id, error: safeLogErrorMessage(error) });
          }
        }
      }
      if (markerCreated && (saved || !finalCreated)) {
        try { await fs.unlink(marker); } catch (error) {
          if (error.code !== "ENOENT") logServerEvent("error", "local_video_cleanup_failed", { id, error: safeLogErrorMessage(error) });
        }
      }
      activeUploads.delete(id);
    }
  });

  router.post("/api/admin/local-videos/:id/attach", requireAdmin, async (request, response, next) => {
    const { id } = request.params;
    const { mediaType } = request.body || {};
    const tmdbId = Number(request.body?.tmdbId);
    const season = request.body?.seasonNumber;
    const episode = request.body?.episodeNumber;
    if (!idPattern.test(id) || !["movie", "tv"].includes(mediaType) ||
        !Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
        (mediaType === "tv" && (!Number.isSafeInteger(season) || season < 0 || season > 1000 ||
          !Number.isSafeInteger(episode) || episode < 1 || episode > 10000)) ||
        (mediaType === "movie" && (season != null || episode != null))) {
      return response.status(400).json({ message: "Válassz érvényes adatlapot és epizódot." });
    }
    try {
      const result = await db.transaction(async (transaction) => {
        const lock = db.driver === "mysql" ? " FOR UPDATE" : "";
        const video = await transaction.get(`SELECT filename FROM uploaded_videos WHERE id = ?${lock}`, [id]);
        const title = await transaction.get(
          "SELECT title FROM catalog_titles WHERE media_type = ? AND tmdb_id = ?", [mediaType, tmdbId]
        );
        if (!video || !title) return null;
        const folder = await transaction.get("SELECT status FROM folder_videos WHERE video_id = ?", [id]);
        if (folder && folder.status !== "available") return "unavailable";
        const url = `/player?v=${id}`;
        const hashInput = mediaType === "tv" ? `${url}\0${season}\0${episode}` : url;
        const hash = crypto.createHash("sha256").update(hashInput).digest("hex");
        const inserted = await transaction.run(`
          INSERT INTO media_links
            (media_type, tmdb_id, season_number, episode_number, title, label, url, player_type, adblock_mode, url_hash, created_at, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'iframe', 'off', ?, ?, ?)
        `, [mediaType, tmdbId, mediaType === "tv" ? season : null, mediaType === "tv" ? episode : null,
          title.title, "Saját videó", url, hash, new Date().toISOString(), request.user.id]);
        return inserted.insertId;
      });
      if (result === null) return response.status(404).json({ message: "A videó vagy az adatlap nem található." });
      if (result === "unavailable") return response.status(409).json({ message: "A mappában lévő videó jelenleg nem érhető el." });
      await recordAdminAudit(request.user, "video.attach", id, `${mediaType}:${tmdbId}`);
      response.status(201).json({ id: result });
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "ER_DUP_ENTRY") {
        return response.status(409).json({ message: "Ez a videó már hozzá van adva ehhez az adatlaphoz vagy epizódhoz." });
      }
      next(error);
    }
  });

  router.delete("/api/admin/local-videos/:id", requireAdmin, async (request, response, next) => {
    const { id } = request.params;
    if (!idPattern.test(id)) return response.status(400).json({ message: "Érvénytelen videóazonosító." });
    let originalPath = "";
    let temporaryPath = "";
    let moved = false;
    try {
      const result = await db.transaction(async (transaction) => {
        const lock = db.driver === "mysql" ? " FOR UPDATE" : "";
        const video = await transaction.get(`SELECT extension FROM uploaded_videos WHERE id = ?${lock}`, [id]);
        if (!video) return "missing";
        const folder = await transaction.get("SELECT video_id FROM folder_videos WHERE video_id = ?", [id]);
        if (folder) return "folder";
        if (!types[video.extension]) throw new Error("Érvénytelen tárolt videóformátum.");
        const linked = await transaction.get("SELECT COUNT(*) AS count FROM media_links WHERE url = ?", [`/player?v=${id}`]);
        if (Number(linked.count)) return "linked";
        let fileMissing = false;
        originalPath = videoPath(id, video.extension);
        temporaryPath = videoPath(`${id}.${crypto.randomUUID()}`, ".deleting");
        try {
          await fs.rename(originalPath, temporaryPath);
          moved = true;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          fileMissing = true;
        }
        await transaction.run("DELETE FROM uploaded_videos WHERE id = ?", [id]);
        return fileMissing ? "file_missing" : "deleted";
      });
      if (result === "missing") return response.status(404).json({ message: "A videó nem található." });
      if (result === "folder") {
        return response.status(409).json({ message: "A mappából beolvasott eredeti fájlokat a MovieX nem törli. A fájlt a szerveren kezelheted." });
      }
      if (result === "linked") {
        return response.status(409).json({ message: "Előbb távolítsd el a videót az összes hozzá kapcsolt adatlapról." });
      }
      let cleanupPending = false;
      if (moved) {
        try { await fs.unlink(temporaryPath); } catch (error) {
          cleanupPending = true;
          logServerEvent("error", "local_video_cleanup_failed", { id, error: safeLogErrorMessage(error) });
        }
      }
      await recordAdminAudit(request.user, "video.delete", id, result);
      response.json({ ok: true, fileMissing: result === "file_missing", cleanupPending });
    } catch (error) {
      if (moved) {
        try { await fs.rename(temporaryPath, originalPath); } catch (restoreError) {
          logServerEvent("error", "local_video_restore_failed", { id, error: safeLogErrorMessage(restoreError) });
        }
      }
      next(error);
    }
  });

  router.post("/api/local-videos/:id/playback-ticket", requireAuth, async (request, response, next) => {
    const { id } = request.params;
    if (!idPattern.test(id)) return response.status(404).json({ message: "A videó nem található." });
    try {
      const video = await db.get("SELECT id FROM uploaded_videos WHERE id = ?", [id]);
      if (!video) return response.status(404).json({ message: "A videó nem található." });
      const issued = mediaTicket.issue(request.user.id, id);
      response.status(201).json({
        ...issued,
        videoId: id,
        playerPath: `/player?v=${encodeURIComponent(id)}&ticket=${encodeURIComponent(issued.ticket)}`
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/player", async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    if (!request.user) {
      return response.status(401).type("html").send('<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>Bejelentkezés szükséges</title></head><body><p>A videó megtekintéséhez jelentkezz be a MovieX oldalán, majd térj vissza ehhez a linkhez.</p><a href="/">Belépés a MovieX oldalán</a></body></html>');
    }
    const id = typeof request.query.v === "string" ? request.query.v : "";
    if (!idPattern.test(id)) return response.status(404).send("A videó nem található.");
    const ticket = typeof request.query.ticket === "string" &&
      /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(request.query.ticket)
      ? request.query.ticket : "";
    const ticketQuery = ticket ? `?ticket=${encodeURIComponent(ticket)}` : "";
    try {
      const video = await db.get("SELECT id, extension FROM uploaded_videos WHERE id = ?", [id]);
      if (!video) return response.status(404).send("A videó nem található.");
      if (video.extension === ".mkv") {
        response.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; media-src 'self' blob:; style-src 'unsafe-inline'; frame-ancestors *; base-uri 'none'; form-action 'none'");
        return response.type("html").send(`<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MovieX lejátszó</title><style>html,body{height:100%;margin:0;background:#000;color:#fff;font-family:sans-serif}body{display:grid;place-items:center}video{width:100%;height:100%;max-height:100vh}#status{position:absolute;bottom:4em;left:1em;right:1em;padding:.5em;background:#222d}#status[hidden]{display:none}</style><script defer src="/vendor/hls.min.js"></script><script defer src="/js/local-video-player.js"></script></head><body><video id="video" data-ticket="${ticket}" controls playsinline preload="metadata"></video><p id="status" role="status">Az MKV lejátszásának előkészítése…</p></body></html>`);
      }
      response.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors *; base-uri 'none'; form-action 'none'");
      response.type("html").send(`<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MovieX lejátszó</title><style>html,body{height:100%;margin:0;background:#000}body{display:grid;place-items:center}video{width:100%;height:100%;max-height:100vh}</style><script defer src="/js/local-video-player.js"></script></head><body><video id="video" data-mode="direct" controls playsinline preload="metadata" src="/local-video/${id}${ticketQuery}">A böngésződ nem támogatja a videólejátszást.</video></body></html>`);
    } catch (error) {
      next(error);
    }
  });

  router.get("/local-video/:id", (request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  }, requireAuth, async (request, response, next) => {
    const { id } = request.params;
    if (!idPattern.test(id)) return response.status(404).send("A videó nem található.");
    try {
      const video = await db.get(`SELECT v.extension, v.size_bytes, f.relative_path, f.path_hash, f.mtime_ms, f.status
        FROM uploaded_videos v LEFT JOIN folder_videos f ON f.video_id = v.id WHERE v.id = ?`, [id]);
      if (!video || !types[video.extension]) return response.status(404).send("A videó nem található.");
      response.set("Content-Type", types[video.extension]);
      response.set("Content-Disposition", "inline");
      if (video.relative_path != null) {
        if (video.status !== "available") return response.status(404).send("A mappában lévő videó jelenleg nem érhető el.");
        let opened;
        try {
          opened = await folderVideos.openVideo(video.relative_path, video.path_hash);
          const { handle, stat } = opened;
          if (stat.size !== Number(video.size_bytes) || Math.trunc(stat.mtimeMs) !== Number(video.mtime_ms)) {
            await handle.close();
            return response.status(409).send("A videófájl változik; várd meg az újabb beolvasást.");
          }
          const size = stat.size;
          let start = 0;
          let end = size - 1;
          const range = request.headers["if-range"] ? null : request.headers.range;
          if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range);
            if (!match || (!match[1] && !match[2])) {
              await handle.close();
              return response.status(416).set("Content-Range", `bytes */${size}`).end();
            }
            if (!match[1]) {
              const suffix = Number(match[2]);
              start = Math.max(0, size - suffix);
            } else {
              start = Number(match[1]);
              if (match[2]) end = Math.min(Number(match[2]), end);
            }
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) {
              await handle.close();
              return response.status(416).set("Content-Range", `bytes */${size}`).end();
            }
            response.status(206).set("Content-Range", `bytes ${start}-${end}/${size}`);
          }
          response.set("Accept-Ranges", "bytes").set("Content-Length", String(end - start + 1));
          if (request.method === "HEAD") {
            await handle.close();
            return response.end();
          }
          const stream = handle.createReadStream({ start, end });
          response.once("close", () => stream.destroy());
          stream.once("error", (error) => {
            logServerEvent("error", "folder_video_read_failed", { id, error: safeLogErrorMessage(error) });
            if (response.headersSent) response.destroy(error);
            else response.status(500).send("A videófájl nem olvasható.");
          });
          return stream.pipe(response);
        } catch (error) {
          if (opened) await opened.handle.close().catch((closeError) => {
            logServerEvent("warn", "local_video_close_failed", { id, error: safeLogErrorMessage(closeError) });
          });
          if (error.code === "ENOENT" || error.code === "FOLDER_VIDEO_ROOT_CHANGED") {
            return response.status(404).send("A videófájl nem található.");
          }
          logServerEvent("error", "folder_video_read_failed", { id, error: safeLogErrorMessage(error) });
          return response.status(500).send("A videófájl nem olvasható.");
        }
      }
      response.sendFile(videoPath(id, video.extension), (error) => {
        if (!error) return;
        if (response.headersSent) return next(error);
        if (error.code === "ENOENT") return response.status(404).send("A videófájl nem található.");
        if (error.status === 416) return response.status(416).end();
        logServerEvent("error", "local_video_read_failed", { id, error: safeLogErrorMessage(error) });
        response.status(500).send("A videófájl nem olvasható.");
      });
    } catch (error) {
      next(error);
    }
  });
  return router;
};
