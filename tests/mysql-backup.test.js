"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const createMysqlBackupManager = require("../mysql-backup");

const VALID_DUMP = "-- MySQL dump 10.13 Distrib 8.0\nCREATE TABLE users (id INT);\nINSERT INTO users VALUES (1);\n-- Dump completed on 2026-01-01 10:00:00\n";

async function createHarness(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "moviex-mysql-backup-"));
  const backupsDirectory = path.join(directory, "backups");
  const configPath = path.join(directory, "settings.json");
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const calls = [];
  let dumpResult = VALID_DUMP;
  let dumpError = null;
  let restoreError = null;
  const runner = async (command, args, options = {}) => {
    calls.push({ command, args, options });
    if (args.includes("--single-transaction")) {
      if (dumpError) throw dumpError;
      return dumpResult;
    }
    if (command === "mysql") {
      if (restoreError) throw restoreError;
      return "";
    }
    throw new Error(`Unexpected command: ${command}`);
  };
  const manager = createMysqlBackupManager({
    enabled: false,
    host: "127.0.0.1",
    port: 3306,
    user: "moviex",
    password: "secret",
    database: "moviex",
    directory: backupsDirectory,
    configPath,
    mysqldumpPath: "mysqldump",
    mysqlPath: "mysql",
    runCommand: runner
  });
  await manager.initialize();
  t.after(() => manager.stop());
  return {
    manager,
    directory,
    backupsDirectory,
    configPath,
    calls,
    setDumpResult(value) { dumpResult = value; },
    setDumpError(error) { dumpError = error; },
    setRestoreError(error) { restoreError = error; }
  };
}

test("mysql backup manager creates, lists, verifies and deletes backups", async (t) => {
  const harness = await createHarness(t);
  const { manager } = harness;
  const backup = await manager.createBackup();
  assert.match(backup.name, /^moviex-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}\.sql$/);
  assert.equal(backup.sizeBytes, Buffer.byteLength(VALID_DUMP));
  assert.match(backup.checksum, /^[a-f0-9]{64}$/);
  assert.equal(harness.calls[0].command, "mysqldump");
  assert.equal(harness.calls[0].options.env.MYSQL_PWD, "secret");

  let status = manager.getStatus();
  assert.equal(status.running, false);
  assert.equal(status.lastBackup.name, backup.name);
  assert.equal(status.lastError, "");

  const listed = await manager.listBackups();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].name, backup.name);

  const verified = await manager.verifyBackup(backup.name);
  assert.equal(verified.valid, true);
  assert.equal(verified.hasHeader, true);
  assert.equal(verified.hasFooter, true);
  assert.equal(verified.hasStatements, true);
  assert.equal(verified.checksum, backup.checksum);

  const entry = await manager.getBackup(backup.name);
  assert.equal(entry.name, backup.name);
  assert.equal(entry.sizeBytes, backup.sizeBytes);
  assert.ok(entry.path.startsWith(harness.backupsDirectory));

  await manager.deleteBackup(backup.name);
  assert.deepEqual(await manager.listBackups(), []);
  status = manager.getStatus();
  assert.equal(status.lastBackup, null);

  await assert.rejects(manager.deleteBackup("../moviex.sql"), (error) => error.code === "invalid_backup_name" && error.status === 400);
  await assert.rejects(manager.getBackup("moviex-2026-01-01T00-00-00-000Z-abcdef12.sql"), (error) => error.code === "backup_not_found" && error.status === 404);
});

test("mysql backup verification detects incomplete dumps", async (t) => {
  const harness = await createHarness(t);
  const name = "moviex-2026-01-01T00-00-00-000Z-abcdef12.sql";
  await fs.mkdir(harness.backupsDirectory, { recursive: true });
  await fs.writeFile(path.join(harness.backupsDirectory, name), "CREATE TABLE users (id INT);\n", "utf8");
  const result = await harness.manager.verifyBackup(name);
  assert.equal(result.valid, false);
  assert.equal(result.hasHeader, false);
  assert.equal(result.hasFooter, false);
  assert.equal(result.hasStatements, true);
  await assert.rejects(harness.manager.verifyBackup("bad-name.sql"), (error) => error.code === "invalid_backup_name");
});

test("mysql backup manager restores dumps and applies retention", async (t) => {
  const harness = await createHarness(t);
  const { manager } = harness;
  await manager.updateSettings({ enabled: false, intervalMs: 120000, retention: 2 });
  for (let index = 0; index < 3; index++) {
    await manager.createBackup();
  }
  const listed = await manager.listBackups();
  assert.equal(listed.length, 2);
  assert.equal(manager.getStatus().retention, 2);
  assert.equal(manager.getStatus().intervalSeconds, 120);

  const restoreTarget = listed[0];
  await manager.restoreBackup(restoreTarget.name);
  const restoreCall = harness.calls.find((call) => call.command === "mysql");
  assert.ok(restoreCall);
  assert.equal(restoreCall.options.input.toString("utf8"), VALID_DUMP);
  assert.equal(manager.getStatus().lastRestoreName, restoreTarget.name);
  assert.ok(manager.getStatus().lastRestoreAt);

  harness.setRestoreError(new Error("mysql connection failed"));
  await assert.rejects(manager.restoreBackup(restoreTarget.name), /mysql connection failed/);
  assert.equal(manager.getStatus().restoring, false);
});

test("mysql backup manager falls back to the JS driver when CLI tools are missing", async (t) => {
  const harness = await createHarness(t);
  const calls = [];
  let closed = 0;
  const connection = {
    async end() { closed += 1; }
  };
  const manager = createMysqlBackupManager({
    enabled: false,
    host: "127.0.0.1",
    port: 3306,
    user: "moviex",
    password: "secret",
    database: "moviex",
    directory: harness.backupsDirectory,
    configPath: path.join(harness.directory, "fallback-settings.json"),
    runCommand: async (command) => {
      const error = new Error(`spawn ${command} ENOENT`);
      error.code = "ENOENT";
      throw error;
    },
    connect: async () => connection,
    dump: async (received, info) => {
      assert.equal(received, connection);
      assert.deepEqual(info, { host: "127.0.0.1", database: "moviex" });
      return VALID_DUMP;
    },
    restore: async (received, sql) => {
      calls.push({ received, sql });
    }
  });
  await manager.initialize();
  t.after(() => manager.stop());

  const backup = await manager.createBackup();
  assert.equal(backup.engine, "driver");
  assert.equal(manager.getStatus().lastBackupEngine, "driver");
  assert.equal(manager.getStatus().lastError, "");
  assert.equal(closed, 1);

  await manager.restoreBackup(backup.name);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sql, VALID_DUMP);
  assert.equal(manager.getStatus().lastRestoreEngine, "driver");
  assert.equal(closed, 2);
});

test("mysql backup manager records failures and persists settings", async (t) => {
  const harness = await createHarness(t);
  const { manager } = harness;
  harness.setDumpError(new Error("Access denied for user"));
  await assert.rejects(manager.createBackup(), /Access denied/);
  assert.equal(manager.getStatus().lastError, "Access denied for user");
  assert.equal(manager.getStatus().running, false);
  const leftovers = await fs.readdir(harness.backupsDirectory).catch(() => []);
  assert.deepEqual(leftovers.filter((name) => name.endsWith(".tmp")), []);

  harness.setDumpError(null);
  await manager.updateSettings({ enabled: true, intervalMs: 300000, retention: 7 });
  const saved = JSON.parse(await fs.readFile(harness.configPath, "utf8"));
  assert.deepEqual(saved, { enabled: true, intervalMs: 300000, retention: 7 });
  const status = manager.getStatus();
  assert.equal(status.enabled, true);
  assert.ok(status.nextRunAt);
  manager.stop();

  const reloaded = createMysqlBackupManager({
    enabled: false,
    host: "127.0.0.1",
    port: 3306,
    user: "moviex",
    password: "",
    database: "moviex",
    directory: harness.backupsDirectory,
    configPath: harness.configPath,
    runCommand: async () => VALID_DUMP
  });
  await reloaded.initialize();
  t.after(() => reloaded.stop());
  const reloadedStatus = reloaded.getStatus();
  assert.equal(reloadedStatus.enabled, true);
  assert.equal(reloadedStatus.intervalSeconds, 300);
  assert.equal(reloadedStatus.retention, 7);
});
