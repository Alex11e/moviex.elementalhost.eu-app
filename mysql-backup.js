"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const mysql = require("mysql2/promise");
const { dumpDatabase, restoreDatabase } = require("./mysql-backup-dump");

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const MIN_INTERVAL_MS = 60 * 1000;
const MAX_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RETENTION = 24;
const BACKUP_NAME_PATTERN = /^moviex-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}\.sql$/;

function backupError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function defaultRunCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env,
      stdio: [options.input ? "pipe" : "ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    if (options.input) child.stdin.end(options.input);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim().slice(-2000) || `${command} exited with code ${code}.`));
    });
  });
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function isMissingExecutable(error) {
  return error?.code === "ENOENT" || /\bENOENT\b/.test(String(error?.message || ""));
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function createMysqlBackupManager({
  enabled,
  host,
  port,
  user,
  password,
  database,
  directory,
  configPath,
  mysqldumpPath = "mysqldump",
  mysqlPath = "mysql",
  log,
  runCommand = defaultRunCommand,
  connect,
  dump = dumpDatabase,
  restore = restoreDatabase
}) {
  let timer = null;
  let running = null;
  let restoring = false;
  let settings = {
    enabled: Boolean(enabled),
    intervalMs: DEFAULT_INTERVAL_MS,
    retention: DEFAULT_RETENTION
  };
  const state = {
    lastBackup: null,
    lastAttemptAt: null,
    lastError: "",
    lastRestoreAt: null,
    lastRestoreName: "",
    lastBackupEngine: "",
    lastRestoreEngine: "",
    nextRunAt: null
  };

  async function openConnection() {
    if (typeof connect === "function") return connect();
    return mysql.createConnection({
      host,
      port,
      user,
      password,
      database,
      charset: "utf8mb4",
      dateStrings: true,
      jsonStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true
    });
  }

  async function closeConnection(connection) {
    try {
      await connection?.end?.();
    } catch {
      // The dump or restore already finished; a failed close should not hide its result.
    }
  }

  async function dumpWithDriver() {
    const connection = await openConnection();
    try {
      return await dump(connection, { host, database });
    } finally {
      await closeConnection(connection);
    }
  }

  async function restoreWithDriver(sql) {
    const connection = await openConnection();
    try {
      return await restore(connection, sql);
    } finally {
      await closeConnection(connection);
    }
  }

  async function loadSettings() {
    try {
      const parsed = JSON.parse(await fs.readFile(configPath, "utf8"));
      settings = normalizeSettings(parsed, settings);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  async function saveSettings() {
    await fs.mkdir(path.dirname(configPath), { recursive: true });
    const temporary = `${configPath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(temporary, configPath);
  }

  function normalizeSettings(value, fallback = settings) {
    const intervalMs = Number(value?.intervalMs);
    const retention = Number(value?.retention);
    return {
      enabled: typeof value?.enabled === "boolean" ? value.enabled : fallback.enabled,
      intervalMs: Number.isInteger(intervalMs) && intervalMs >= MIN_INTERVAL_MS && intervalMs <= MAX_INTERVAL_MS
        ? intervalMs
        : fallback.intervalMs,
      retention: Number.isInteger(retention) && retention >= 1 && retention <= 100
        ? retention
        : fallback.retention
    };
  }

  function commandEnv() {
    return password ? { ...process.env, MYSQL_PWD: password } : { ...process.env };
  }

  function commandArgs() {
    return ["-h", host, "-P", String(port), "-u", user, database];
  }

  function validateBackupName(name) {
    if (typeof name !== "string" || !BACKUP_NAME_PATTERN.test(name)) {
      throw backupError("invalid_backup_name", "Érvénytelen mentési fájlnév.");
    }
  }

  function backupPath(name) {
    validateBackupName(name);
    return path.join(directory, name);
  }

  async function statBackup(name) {
    const filePath = backupPath(name);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch (error) {
      if (error.code === "ENOENT") {
        throw backupError("backup_not_found", "A mentési fájl nem található.", 404);
      }
      throw error;
    }
    if (!stat.isFile()) {
      throw backupError("backup_not_found", "A mentési fájl nem található.", 404);
    }
    return { name, path: filePath, sizeBytes: stat.size, createdAt: stat.birthtime.toISOString() };
  }

  function schedule() {
    if (timer) clearInterval(timer);
    timer = null;
    state.nextRunAt = null;
    if (!settings.enabled) return;
    state.nextRunAt = new Date(Date.now() + settings.intervalMs).toISOString();
    timer = setInterval(() => {
      state.nextRunAt = new Date(Date.now() + settings.intervalMs).toISOString();
      void createBackup().catch((error) => log?.("error", "mysql_backup_failed", { error: error.message }));
    }, settings.intervalMs);
    timer.unref?.();
  }

  async function applyRetention() {
    const files = (await fs.readdir(directory))
      .filter((name) => BACKUP_NAME_PATTERN.test(name))
      .sort()
      .reverse();
    await Promise.all(files.slice(settings.retention).map((name) => fs.unlink(path.join(directory, name))));
  }

  async function createBackup() {
    if (running) return running;
    running = (async () => {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      state.lastAttemptAt = new Date().toISOString();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const name = `moviex-${stamp}-${crypto.randomBytes(4).toString("hex")}.sql`;
      const temporary = path.join(directory, `${name}.tmp`);
      const destination = path.join(directory, name);
      try {
        let sql;
        let engine = "mysqldump";
        try {
          sql = await runCommand(mysqldumpPath, [
            "--single-transaction",
            "--routines",
            "--triggers",
            "--events",
            "--hex-blob",
            "--add-drop-table",
            "--set-gtid-purged=OFF",
            "--default-character-set=utf8mb4",
            "-h", host,
            "-P", String(port),
            "-u", user,
            database
          ], { env: commandEnv() });
        } catch (error) {
          if (!isMissingExecutable(error)) throw error;
          engine = "driver";
          log?.("warn", "mysql_backup_driver_fallback", { error: error.message });
          sql = await dumpWithDriver();
        }
        await fs.writeFile(temporary, sql, { mode: 0o600 });
        await fs.rename(temporary, destination);
        await applyRetention();
        const stat = await fs.stat(destination);
        const backup = {
          name,
          sizeBytes: stat.size,
          createdAt: stat.birthtime.toISOString(),
          checksum: sha256(sql),
          engine
        };
        state.lastBackup = backup;
        state.lastBackupEngine = engine;
        state.lastError = "";
        log?.("info", "mysql_backup_created", { name, sizeBytes: stat.size, engine });
        return backup;
      } catch (error) {
        state.lastError = error.message || "A mentés nem sikerült.";
        await fs.unlink(temporary).catch(() => {});
        throw error;
      }
    })();
    try {
      return await running;
    } finally {
      running = null;
    }
  }

  async function listBackups() {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const entries = await Promise.all((await fs.readdir(directory))
      .filter((name) => BACKUP_NAME_PATTERN.test(name))
      .map(async (name) => {
        try {
          const stat = await fs.stat(path.join(directory, name));
          return { name, sizeBytes: stat.size, createdAt: stat.birthtime.toISOString() };
        } catch (error) {
          if (error.code === "ENOENT") return null;
          throw error;
        }
      }));
    return entries
      .filter(Boolean)
      .sort((a, b) => b.name.localeCompare(a.name));
  }

  async function getBackup(name) {
    return statBackup(name);
  }

  async function restoreBackup(name) {
    validateBackupName(name);
    if (running || restoring) {
      throw backupError("backup_busy", "Amíg mentés vagy visszaállítás fut, nem indítható másik művelet.", 409);
    }
    restoring = true;
    try {
      const backup = await statBackup(name);
      const sql = await fs.readFile(backup.path);
      let engine = "mysql";
      try {
        await runCommand(mysqlPath, commandArgs(), {
          env: commandEnv(),
          input: sql
        });
      } catch (error) {
        if (!isMissingExecutable(error)) throw error;
        engine = "driver";
        log?.("warn", "mysql_restore_driver_fallback", { error: error.message });
        await restoreWithDriver(sql.toString("utf8"));
      }
      state.lastRestoreAt = new Date().toISOString();
      state.lastRestoreName = name;
      state.lastRestoreEngine = engine;
      log?.("info", "mysql_backup_restored", { name, engine });
    } finally {
      restoring = false;
    }
  }

  async function deleteBackup(name) {
    validateBackupName(name);
    if (restoring) {
      throw backupError("backup_busy", "Visszaállítás közben nem törölhető mentés.", 409);
    }
    const backup = await statBackup(name);
    await fs.unlink(backup.path);
    if (state.lastBackup?.name === name) {
      const remaining = await listBackups().catch(() => []);
      state.lastBackup = remaining[0] || null;
    }
    log?.("info", "mysql_backup_deleted", { name });
    return { name };
  }

  async function verifyBackup(name) {
    validateBackupName(name);
    const backup = await statBackup(name);
    const handle = await fs.open(backup.path, "r");
    let head = "";
    let tail = "";
    try {
      const probeLength = Math.min(4096, backup.sizeBytes);
      if (probeLength > 0) {
        const headBuffer = Buffer.alloc(probeLength);
        const headRead = await handle.read(headBuffer, 0, probeLength, 0);
        head = headBuffer.subarray(0, headRead.bytesRead).toString("utf8");
        const tailBuffer = Buffer.alloc(probeLength);
        const tailRead = await handle.read(tailBuffer, 0, probeLength, Math.max(0, backup.sizeBytes - probeLength));
        tail = tailBuffer.subarray(0, tailRead.bytesRead).toString("utf8");
      }
    } finally {
      await handle.close();
    }
    const checksum = await hashFile(backup.path);
    const hasHeader = /-- MySQL dump/i.test(head);
    const hasFooter = /-- Dump completed/i.test(tail);
    const hasStatements = /CREATE TABLE|INSERT INTO/i.test(head);
    return {
      name,
      sizeBytes: backup.sizeBytes,
      createdAt: backup.createdAt,
      checksum,
      hasHeader,
      hasFooter,
      hasStatements,
      valid: backup.sizeBytes > 0 && hasHeader && hasFooter,
      checkedAt: new Date().toISOString()
    };
  }

  async function initialize() {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await loadSettings();
    const backups = await listBackups();
    if (backups[0]) state.lastBackup = backups[0];
    schedule();
  }

  async function updateSettings(next) {
    settings = normalizeSettings(next);
    await saveSettings();
    schedule();
    return getStatus();
  }

  function isRunning() {
    return Boolean(running);
  }

  function getStatus() {
    return {
      ...settings,
      intervalSeconds: Math.round(settings.intervalMs / 1000),
      available: true,
      running: Boolean(running),
      restoring,
      lastBackup: state.lastBackup,
      lastAttemptAt: state.lastAttemptAt,
      lastError: state.lastError,
      lastRestoreAt: state.lastRestoreAt,
      lastRestoreName: state.lastRestoreName,
      lastBackupEngine: state.lastBackupEngine,
      lastRestoreEngine: state.lastRestoreEngine,
      nextRunAt: state.nextRunAt
    };
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    state.nextRunAt = null;
  }

  return {
    initialize,
    createBackup,
    listBackups,
    getBackup,
    restoreBackup,
    deleteBackup,
    verifyBackup,
    updateSettings,
    getStatus,
    isRunning,
    stop
  };
}

module.exports = createMysqlBackupManager;
