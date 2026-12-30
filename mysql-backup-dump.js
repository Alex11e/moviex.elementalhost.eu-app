"use strict";

const mysql = require("mysql2/promise");

const INSERT_BATCH_SIZE = 100;

function escapeIdentifier(name) {
  return `\`${String(name).replace(/`/g, "``")}\``;
}

function singleLine(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim();
}

async function queryRows(connection, sql) {
  const [rows] = await connection.query(sql);
  return rows;
}

async function listTables(connection, tableType) {
  const rows = await queryRows(connection, `SHOW FULL TABLES WHERE Table_type = '${tableType}'`);
  return rows.map((row) => Object.values(row)[0]).filter((name) => typeof name === "string" && name);
}

function delimiterBlock(statement) {
  const cleaned = String(statement || "").trim().replace(/;\s*$/, "");
  if (!cleaned) return [];
  return ["DELIMITER ;;", `${cleaned};;`, "DELIMITER ;"];
}

async function dumpDatabase(connection, { host = "", database = "" } = {}) {
  const chunks = [];
  const now = new Date().toISOString();
  chunks.push("-- MySQL dump 10.13 (MovieX JavaScript backup)");
  chunks.push(`-- Host: ${singleLine(host)}    Database: ${singleLine(database)}`);
  chunks.push(`-- Generated at ${now}`);
  chunks.push("");
  chunks.push("/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;");
  chunks.push("/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;");
  chunks.push("/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;");
  chunks.push("/*!40101 SET NAMES utf8mb4 */;");
  chunks.push("SET FOREIGN_KEY_CHECKS=0;");
  chunks.push("SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';");
  chunks.push("SET UNIQUE_CHECKS=0;");
  chunks.push("");

  const tables = await listTables(connection, "BASE TABLE");
  for (const table of tables) {
    const identifier = escapeIdentifier(table);
    const createRows = await queryRows(connection, `SHOW CREATE TABLE ${identifier}`);
    const createSql = createRows[0]?.["Create Table"] || Object.values(createRows[0] || {}).find((value) =>
      typeof value === "string" && value.trim().toUpperCase().startsWith("CREATE TABLE"));
    if (!createSql) continue;
    chunks.push(`-- Table structure for ${table}`);
    chunks.push(`DROP TABLE IF EXISTS ${identifier};`);
    chunks.push(`${createSql};`);
    const columns = await queryRows(connection, `SHOW COLUMNS FROM ${identifier}`);
    const insertColumns = columns.filter((column) =>
      typeof column.Field === "string" && !/(VIRTUAL|STORED|PERSISTENT)\s+GENERATED/i.test(String(column.Extra || "")));
    if (!insertColumns.length) {
      chunks.push("");
      continue;
    }
    const columnList = insertColumns.map((column) => escapeIdentifier(column.Field)).join(",");
    const dataRows = await queryRows(connection, `SELECT ${columnList} FROM ${identifier}`);
    if (dataRows.length) {
      chunks.push(`-- Data for ${table}`);
      for (let offset = 0; offset < dataRows.length; offset += INSERT_BATCH_SIZE) {
        const batch = dataRows.slice(offset, offset + INSERT_BATCH_SIZE);
        const tuples = batch.map((row) =>
          `(${insertColumns.map((column) => mysql.escape(row[column.Field])).join(",")})`);
        chunks.push(`INSERT INTO ${identifier} (${columnList}) VALUES\n${tuples.join(",\n")};`);
      }
    }
    chunks.push("");
  }

  const views = await listTables(connection, "VIEW");
  for (const view of views) {
    const identifier = escapeIdentifier(view);
    let rows;
    try {
      rows = await queryRows(connection, `SHOW CREATE VIEW ${identifier}`);
    } catch {
      chunks.push(`-- View ${view} skipped (no SHOW VIEW privilege)`);
      chunks.push("");
      continue;
    }
    const createSql = rows[0]?.["Create View"] || Object.values(rows[0] || {}).find((value) =>
      typeof value === "string" && value.trim().toUpperCase().includes(" VIEW "));
    if (!createSql) continue;
    chunks.push(`-- View structure for ${view}`);
    chunks.push(`DROP VIEW IF EXISTS ${identifier};`);
    chunks.push(`${createSql};`);
    chunks.push("");
  }

  try {
    const triggers = await queryRows(connection, "SHOW TRIGGERS");
    for (const trigger of triggers) {
      if (!trigger || typeof trigger.Trigger !== "string") continue;
      let rows;
      try {
        rows = await queryRows(connection, `SHOW CREATE TRIGGER ${escapeIdentifier(trigger.Trigger)}`);
      } catch {
        continue;
      }
      const statement = rows[0]?.["SQL Original Statement"] || rows[0]?.["Create Trigger"];
      if (!statement) continue;
      chunks.push(`-- Trigger ${trigger.Trigger}`);
      chunks.push(...delimiterBlock(statement));
      chunks.push("");
    }
  } catch {
    // Trigger visibility depends on grants; table data is still a valid backup.
  }

  try {
    const routines = await queryRows(
      connection,
      "SELECT ROUTINE_NAME, ROUTINE_TYPE FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE()"
    );
    for (const routine of routines) {
      const type = routine.ROUTINE_TYPE === "FUNCTION" ? "FUNCTION" : "PROCEDURE";
      const key = type === "FUNCTION" ? "Create Function" : "Create Procedure";
      let rows;
      try {
        rows = await queryRows(connection, `SHOW CREATE ${type} ${escapeIdentifier(routine.ROUTINE_NAME)}`);
      } catch {
        continue;
      }
      const statement = rows[0]?.[key] || Object.values(rows[0] || {}).find((value) =>
        typeof value === "string" && value.trim().toUpperCase().startsWith(`CREATE`) && value.toUpperCase().includes(type));
      if (!statement) continue;
      chunks.push(`-- ${type} ${routine.ROUTINE_NAME}`);
      chunks.push(...delimiterBlock(statement));
      chunks.push("");
    }
  } catch {
    // Routines are optional metadata; keep dumping if unavailable.
  }

  try {
    const events = await queryRows(
      connection,
      "SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE()"
    );
    for (const event of events) {
      let rows;
      try {
        rows = await queryRows(connection, `SHOW CREATE EVENT ${escapeIdentifier(event.EVENT_NAME)}`);
      } catch {
        continue;
      }
      const statement = rows[0]?.["Create Event"] || Object.values(rows[0] || {}).find((value) =>
        typeof value === "string" && value.trim().toUpperCase().startsWith("CREATE") && value.toUpperCase().includes("EVENT"));
      if (!statement) continue;
      chunks.push(`-- Event ${event.EVENT_NAME}`);
      chunks.push(...delimiterBlock(statement));
      chunks.push("");
    }
  } catch {
    // Events are optional metadata; keep dumping if unavailable.
  }

  chunks.push("SET UNIQUE_CHECKS=1;");
  chunks.push("SET FOREIGN_KEY_CHECKS=1;");
  chunks.push(`-- Dump completed on ${now}`);
  return `${chunks.join("\n")}\n`;
}

function isCommentOnly(statement) {
  const stripped = statement
    .replace(/\/\*![\s\S]*?\*\//g, "X")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*(--|#).*$/gm, "")
    .trim();
  return !stripped;
}

function splitSqlStatements(sql) {
  const statements = [];
  const input = String(sql || "");
  const length = input.length;
  let delimiter = ";";
  let buffer = "";
  let state = "normal";
  let atLineStart = true;
  let index = 0;
  const pushStatement = () => {
    const trimmed = buffer.trim();
    if (trimmed && !isCommentOnly(trimmed)) statements.push(trimmed);
    buffer = "";
  };
  while (index < length) {
    if (state === "normal" && atLineStart) {
      const lineEndIndex = input.indexOf("\n", index);
      const lineEnd = lineEndIndex === -1 ? length : lineEndIndex;
      const line = input.slice(index, lineEnd).replace(/\r$/, "");
      const match = /^\s*DELIMITER\s+(\S+)\s*$/i.exec(line);
      if (match) {
        buffer = "";
        delimiter = match[1];
        index = lineEndIndex === -1 ? length : lineEndIndex + 1;
        atLineStart = true;
        continue;
      }
    }
    if (state === "normal" && input.startsWith(delimiter, index)) {
      pushStatement();
      index += delimiter.length;
      atLineStart = false;
      continue;
    }
    const char = input[index];
    if (state === "normal") {
      if (char === "'") state = "single";
      else if (char === "\"") state = "double";
      else if (char === "`") state = "backtick";
      else if (char === "-" && input[index + 1] === "-" &&
        (index + 2 >= length || /[\s]/.test(input[index + 2]))) state = "lineComment";
      else if (char === "#") state = "lineComment";
      else if (char === "/" && input[index + 1] === "*") {
        buffer += "/*";
        index += 2;
        atLineStart = false;
        state = "blockComment";
        continue;
      }
      buffer += char;
      if (char === "\n") atLineStart = true;
      else if (!/\s/.test(char)) atLineStart = false;
      index += 1;
      continue;
    }
    if (state === "single" || state === "double") {
      const quote = state === "single" ? "'" : "\"";
      buffer += char;
      if (char === "\\" && index + 1 < length) {
        buffer += input[index + 1];
        index += 2;
        atLineStart = false;
        continue;
      }
      if (char === quote) {
        if (input[index + 1] === quote) {
          buffer += quote;
          index += 2;
          continue;
        }
        state = "normal";
      }
      if (char === "\n") atLineStart = true;
      index += 1;
      continue;
    }
    if (state === "backtick") {
      buffer += char;
      if (char === "`") {
        if (input[index + 1] === "`") {
          buffer += "`";
          index += 2;
          continue;
        }
        state = "normal";
      }
      index += 1;
      continue;
    }
    if (state === "lineComment") {
      buffer += char;
      if (char === "\n") {
        state = "normal";
        atLineStart = true;
      }
      index += 1;
      continue;
    }
    if (state === "blockComment") {
      buffer += char;
      if (char === "*" && input[index + 1] === "/") {
        buffer += "/";
        index += 2;
        state = "normal";
        atLineStart = false;
        continue;
      }
      index += 1;
    }
  }
  pushStatement();
  return statements;
}

async function restoreDatabase(connection, sql) {
  const statements = splitSqlStatements(sql);
  let index = 0;
  for (const statement of statements) {
    index += 1;
    try {
      await connection.query(statement);
    } catch (error) {
      const wrapped = new Error(`A visszaállítás a(z) ${index}. utasításnál elakadt: ${error.message}`);
      wrapped.code = error.code;
      wrapped.cause = error;
      throw wrapped;
    }
  }
  return statements.length;
}

module.exports = {
  dumpDatabase,
  restoreDatabase,
  splitSqlStatements,
  escapeIdentifier
};
