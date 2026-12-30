"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  dumpDatabase,
  restoreDatabase,
  splitSqlStatements,
  escapeIdentifier
} = require("../mysql-backup-dump");

function mockConnection(overrides = {}) {
  const executed = [];
  const connection = {
    executed,
    async query(sql) {
      executed.push(sql);
      if (overrides.query) return overrides.query(sql);
      if (sql.startsWith("SHOW FULL TABLES")) {
        if (sql.includes("'BASE TABLE'")) {
          return [[{ Tables_in_moviex: "users", Table_type: "BASE TABLE" }]];
        }
        return [[{ Tables_in_moviex: "active_users", Table_type: "VIEW" }]];
      }
      if (sql.startsWith("SHOW CREATE TABLE")) {
        return [[{ Table: "users", "Create Table": "CREATE TABLE `users` (\n  `id` int NOT NULL,\n  `name` varchar(100) DEFAULT NULL,\n  `slug` varchar(100) GENERATED ALWAYS AS (lower(`name`)) STORED,\n  PRIMARY KEY (`id`)\n)" }]];
      }
      if (sql.startsWith("SHOW CREATE VIEW")) {
        return [[{ View: "active_users", "Create View": "CREATE ALGORITHM=UNDEFINED VIEW `active_users` AS SELECT `id` FROM `users`" }]];
      }
      if (sql.startsWith("SHOW COLUMNS")) {
        return [[
          { Field: "id", Extra: "auto_increment" },
          { Field: "name", Extra: "" },
          { Field: "created_at", Extra: "DEFAULT_GENERATED" },
          { Field: "slug", Extra: "STORED GENERATED" }
        ]];
      }
      if (sql.startsWith("SELECT `id`,`name`,`created_at` FROM")) {
        return [[
          { id: 1, name: "O'Brien; DROP TABLE users;", created_at: "2026-01-01 10:00:00" },
          { id: 2, name: null, created_at: "2026-01-01 10:01:00" }
        ]];
      }
      if (sql === "SHOW TRIGGERS") {
        return [[{ Trigger: "users_ai", Event: "INSERT" }]];
      }
      if (sql.startsWith("SHOW CREATE TRIGGER")) {
        return [[{ "SQL Original Statement": "CREATE TRIGGER `users_ai` AFTER INSERT ON `users` FOR EACH ROW BEGIN SET @seen = 1; END" }]];
      }
      if (sql.startsWith("SELECT ROUTINE_NAME")) {
        return [[{ ROUTINE_NAME: "count_users", ROUTINE_TYPE: "FUNCTION" }]];
      }
      if (sql.startsWith("SHOW CREATE FUNCTION")) {
        return [[{ "Create Function": "CREATE FUNCTION `count_users`() RETURNS int DETERMINISTIC RETURN 1" }]];
      }
      if (sql.startsWith("SELECT EVENT_NAME")) {
        return [[]];
      }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };
  return connection;
}

test("SQL dump includes structure, escaped data, triggers and footer", async () => {
  const connection = mockConnection();
  const sql = await dumpDatabase(connection, { host: "db.local", database: "moviex" });
  assert.match(sql, /^-- MySQL dump 10\.13 \(MovieX JavaScript backup\)/);
  assert.match(sql, /-- Host: db\.local\s+Database: moviex/);
  assert.match(sql, /DROP TABLE IF EXISTS `users`;/);
  assert.match(sql, /CREATE TABLE `users`/);
  assert.match(sql, /\(1,'O\\'Brien; DROP TABLE users;','2026-01-01 10:00:00'\),/);
  assert.match(sql, /INSERT INTO `users` \(`id`,`name`,`created_at`\) VALUES\n\(1,'O\\'Brien; DROP TABLE users;','2026-01-01 10:00:00'\),\n\(2,NULL,'2026-01-01 10:01:00'\);/);
  assert.doesNotMatch(sql, /INSERT INTO `users` \([^)]*`slug`/);
  assert.match(sql, /DROP VIEW IF EXISTS `active_users`;/);
  assert.match(sql, /DELIMITER ;;\nCREATE TRIGGER `users_ai`/);
  assert.match(sql, /CREATE FUNCTION `count_users`/);
  assert.match(sql, /-- Dump completed on /);
  assert.match(sql, /SET FOREIGN_KEY_CHECKS=1;/);
  assert.ok(connection.executed.some((query) => query === "SELECT `id`,`name`,`created_at` FROM `users`"));
});

test("SQL dump skips views without SHOW VIEW privilege", async () => {
  const connection = mockConnection({
    query(sql) {
      if (sql.startsWith("SHOW FULL TABLES")) {
        if (sql.includes("'BASE TABLE'")) return [[]];
        return [[{ Tables_in_moviex: "secret_view", Table_type: "VIEW" }]];
      }
      if (sql.startsWith("SHOW CREATE VIEW")) {
        const error = new Error("SHOW VIEW command denied");
        error.code = "ER_TABLEACCESS_DENIED_ERROR";
        throw error;
      }
      if (sql === "SHOW TRIGGERS") return [[]];
      if (sql.startsWith("SELECT ROUTINE_NAME")) return [[]];
      if (sql.startsWith("SELECT EVENT_NAME")) return [[]];
      throw new Error(`Unexpected query: ${sql}`);
    }
  });
  const sql = await dumpDatabase(connection, { host: "db.local", database: "moviex" });
  assert.match(sql, /-- View secret_view skipped \(no SHOW VIEW privilege\)/);
  assert.match(sql, /-- Dump completed on /);
});

test("SQL statement splitter handles comments, strings and delimiters", () => {
  const sql = [
    "-- comment with ; semicolon",
    "/*!40101 SET NAMES utf8mb4 */;",
    "INSERT INTO t VALUES ('a;b', 'it''s', \"x;y\");",
    "DELIMITER ;;",
    "CREATE TRIGGER t_ai AFTER INSERT ON t FOR EACH ROW BEGIN",
    "  SET @x = ';';",
    "END;;",
    "DELIMITER ;",
    "# another comment",
    "SELECT 1;"
  ].join("\n");
  const statements = splitSqlStatements(sql);
  assert.equal(statements.length, 4);
  assert.match(statements[0], /\/\*!40101 SET NAMES utf8mb4 \*\/$/);
  assert.match(statements[1], /INSERT INTO t/);
  assert.match(statements[2], /^CREATE TRIGGER t_ai/);
  assert.match(statements[3], /SELECT 1$/);
});

test("SQL restore executes statements and identifies failures", async () => {
  const executed = [];
  const connection = {
    async query(sql) {
      executed.push(sql);
      if (sql === "BROKEN") throw new Error("syntax error");
    }
  };
  const count = await restoreDatabase(connection, "CREATE TABLE t (id INT);\nINSERT INTO t VALUES (1);\n");
  assert.equal(count, 2);
  assert.deepEqual(executed, ["CREATE TABLE t (id INT)", "INSERT INTO t VALUES (1)"]);

  await assert.rejects(
    restoreDatabase(connection, "SELECT 1;\nBROKEN;\nSELECT 2;"),
    (error) => /2\. utasításnál/.test(error.message) && /syntax error/.test(error.message)
  );
});

test("escapeIdentifier escapes backticks", () => {
  assert.equal(escapeIdentifier("we`ird"), "`we``ird`");
});
