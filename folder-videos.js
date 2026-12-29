"use strict";

const crypto = require("node:crypto");
const constants = require("node:fs").constants;
const fs = require("node:fs/promises");
const path = require("node:path");

const SCAN_INTERVAL_MS = 10000;
const STABLE_MS = 10000;

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function pathHash(root, relativePath) {
  return crypto.createHash("sha256").update(root).update("\0").update(relativePath).digest("hex");
}

module.exports = function createFolderVideos({ db, directory, importDirectory, types, idPattern, validVideoHeader, logServerEvent, safeLogErrorMessage }) {
  const state = { version: 0, lastScan: null, error: null, stats: null };
  let running;

  async function roots() {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await fs.mkdir(importDirectory, { recursive: true, mode: 0o700 });
    const managedRoot = await fs.realpath(directory);
    return { managedRoot, importRoot: await fs.realpath(importDirectory) };
  }

  async function openVideo(relativePath, expectedHash) {
    const { importRoot: root } = await roots();
    if (typeof relativePath !== "string" || path.isAbsolute(relativePath)) throw new Error("Érvénytelen mappaútvonal.");
    if (expectedHash && pathHash(root, relativePath) !== expectedHash) {
      const error = new Error("A videó másik beolvasási mappához tartozik.");
      error.code = "FOLDER_VIDEO_ROOT_CHANGED";
      throw error;
    }
    const file = path.resolve(root, relativePath);
    if (!isWithin(root, file)) throw new Error("Érvénytelen mappaútvonal.");
    let current = root;
    for (const component of path.relative(root, file).split(path.sep)) {
      current = path.join(current, component);
      if ((await fs.lstat(current)).isSymbolicLink()) throw new Error("Szimbolikus link nem olvasható be.");
    }
    const resolved = await fs.realpath(file);
    if (!isWithin(root, resolved)) throw new Error("A fájl a beolvasási mappán kívül van.");
    const handle = await fs.open(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new Error("A beolvasott elem nem fájl.");
      return { handle, stat };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  async function updateStatus(row, status) {
    if (row.status !== status) {
      await db.run("UPDATE folder_videos SET status = ? WHERE video_id = ?", [status, row.video_id]);
      row.status = status;
      state.version++;
    }
  }

  async function performScan() {
    const { importRoot: root, managedRoot } = await roots();
    const rows = await db.all(`SELECT f.video_id, f.path_hash, f.relative_path, f.mtime_ms, f.status,
      v.size_bytes FROM folder_videos f JOIN uploaded_videos v ON v.id = f.video_id`);
    const existing = new Map(rows.map((row) => [row.path_hash, row]));
    const seen = new Set();
    const stats = { added: 0, updated: 0, waiting: 0, invalid: 0, missing: 0 };
    const directories = [root];
    while (directories.length) {
      const current = directories.pop();
      for (const entry of await fs.readdir(current, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const absolute = path.join(current, entry.name);
        if (entry.isDirectory()) {
          directories.push(absolute);
          continue;
        }
        const extension = path.extname(entry.name).toLowerCase();
        if (!entry.isFile() || !types[extension] || entry.name.length > 255 || /[\u0000-\u001f\u007f]/.test(entry.name)) continue;
        const sameManagedDirectory = process.platform === "win32"
          ? current.toLowerCase() === managedRoot.toLowerCase()
          : current === managedRoot;
        const possibleId = entry.name.slice(0, -extension.length).toLowerCase();
        if (sameManagedDirectory && idPattern.test(possibleId)) {
          try {
            await fs.lstat(path.join(managedRoot, `${possibleId}.uploading`));
            continue;
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
          const managed = await db.get(`SELECT v.id FROM uploaded_videos v
            LEFT JOIN folder_videos f ON f.video_id = v.id
            WHERE v.id = ? AND v.extension = ? AND f.video_id IS NULL`, [possibleId, extension]);
          if (managed) continue;
        }
        const relative = path.relative(root, absolute);
        if (relative.length > 4096) continue;
        const hash = pathHash(root, relative);
        const row = existing.get(hash);
        if (row && row.relative_path !== relative) throw new Error("A fájlútvonal azonosítója ütközik.");
        seen.add(hash);
        let opened;
        try {
          opened = await openVideo(relative);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          if (row) await updateStatus(row, "missing");
          continue;
        }
        try {
          const { handle, stat } = opened;
          const mtime = Math.trunc(stat.mtimeMs);
          if (Date.now() - stat.mtimeMs < STABLE_MS) {
            stats.waiting++;
            if (row) await updateStatus(row, "changing");
            continue;
          }
          if (row && Number(row.mtime_ms) === mtime && Number(row.size_bytes) === stat.size && row.status === "available") continue;
          const header = Buffer.alloc(12);
          const { bytesRead } = await handle.read(header, 0, header.length, 0);
          const after = await handle.stat();
          if (after.size !== stat.size || Math.trunc(after.mtimeMs) !== mtime) {
            stats.waiting++;
            if (row) await updateStatus(row, "changing");
            continue;
          }
          if (!Number.isSafeInteger(stat.size) || !validVideoHeader(extension, header.subarray(0, bytesRead))) {
            stats.invalid++;
            if (row) await updateStatus(row, "invalid");
            continue;
          }
          if (row) {
            await db.transaction(async (transaction) => {
              await transaction.run("UPDATE uploaded_videos SET size_bytes = ? WHERE id = ?", [stat.size, row.video_id]);
              await transaction.run("UPDATE folder_videos SET mtime_ms = ?, status = ? WHERE video_id = ?", [mtime, "available", row.video_id]);
            });
            stats.updated++;
          } else {
            const id = crypto.randomUUID();
            await db.transaction(async (transaction) => {
              await transaction.run(
                "INSERT INTO uploaded_videos (id, filename, extension, size_bytes, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)",
                [id, entry.name, extension, stat.size, new Date().toISOString(), null]
              );
              await transaction.run("INSERT INTO folder_videos (video_id, path_hash, relative_path, mtime_ms, status) VALUES (?, ?, ?, ?, ?)",
                [id, hash, relative, mtime, "available"]);
            });
            stats.added++;
          }
          state.version++;
        } finally {
          await opened.handle.close();
        }
      }
    }
    for (const row of rows) {
      if (!seen.has(row.path_hash)) {
        stats.missing++;
        await updateStatus(row, "missing");
      }
    }
    state.lastScan = new Date().toISOString();
    state.stats = stats;
    state.error = null;
    if (stats.added || stats.updated || stats.invalid) logServerEvent("info", "folder_video_scan_completed", stats);
    return { ...state };
  }

  function scan() {
    if (!running) {
      running = performScan().catch((error) => {
        state.error = "A filmmappa beolvasása nem sikerült. Ellenőrizd a szervernaplót és a mappa jogosultságait.";
        logServerEvent("error", "folder_video_scan_failed", { error: safeLogErrorMessage(error) });
        throw error;
      }).finally(() => { running = null; });
    }
    return running;
  }

  function start() {
    void scan().catch(() => {});
    const timer = setInterval(() => { void scan().catch(() => {}); }, SCAN_INTERVAL_MS);
    timer.unref();
  }

  return { scan, start, openVideo, status: () => ({ ...state }), importDirectory };
};
