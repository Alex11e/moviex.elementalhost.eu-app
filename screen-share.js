"use strict";

const crypto = require("node:crypto");
const express = require("express");
const { rateLimit } = require("express-rate-limit");

module.exports = function createScreenShareRouter({ db, requireAuth, requireAdmin }) {
  const router = express.Router();
  const sessions = new Map();
  const pendingMs = 120_000;
  const heartbeatMs = 60_000;
  const closedMs = 30_000;
  const limit = rateLimit({
    windowMs: 60_000, limit: 10, keyGenerator: (request) => String(request.user.id),
    standardHeaders: "draft-8", legacyHeaders: false,
    message: { message: "Túl sok képernyőmegosztási kérés érkezett." }
  });
  const uuid = (value) => typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  const sdp = (value) => typeof value === "string" && value.startsWith("v=0\r\n") &&
    value.length <= 60_000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
  const insertPreference = db.driver === "mysql"
    ? "INSERT INTO screen_share_preferences (user_id, enabled) VALUES (?, 1) ON DUPLICATE KEY UPDATE user_id = user_id"
    : "INSERT OR IGNORE INTO screen_share_preferences (user_id, enabled) VALUES (?, 1)";

  function close(session, reason) {
    if (session.status === "closed") return;
    session.status = "closed";
    session.reason = reason;
    session.closedAt = Date.now();
    session.offer = null;
    session.answer = null;
  }
  function clean() {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (session.status === "closed") {
        if (now - session.closedAt > closedMs) sessions.delete(id);
      } else if (now - session.adminSeen > heartbeatMs ||
          (session.status === "pending" && now - session.createdAt > pendingMs) ||
          (session.status !== "pending" && now - session.targetSeen > heartbeatMs)) {
        close(session, "expired");
      }
    }
  }
  const cleanupTimer = setInterval(clean, 30_000);
  cleanupTimer.unref();

  function participant(request, session, clientId) {
    if (!uuid(clientId)) return null;
    if (Number(request.user.id) === session.adminId && request.user.role === "admin" &&
        request.sessionTokenHash === session.adminSession && clientId === session.adminClient) return "admin";
    if (Number(request.user.id) !== session.targetId) return null;
    if (session.status === "pending") return "target";
    if (request.sessionTokenHash === session.targetSession && clientId === session.targetClient) return "target";
    return null;
  }
  function find(request, response, clientId) {
    clean();
    const session = sessions.get(request.params.id);
    const side = session && participant(request, session, clientId);
    if (!side) {
      response.status(404).json({ message: "A megosztási kérés nem található." });
      return null;
    }
    return { session, side };
  }
  async function adminSessionIsActive(session) {
    const row = await db.get(`SELECT users.id FROM users JOIN sessions ON sessions.user_id = users.id
      WHERE users.id = ? AND users.role = 'admin' AND sessions.token_hash = ? AND sessions.expires_at > ?`,
    [session.adminId, session.adminSession, Date.now()]);
    return Boolean(row);
  }

  router.get("/api/screen-share/preference", requireAuth, async (request, response) => {
    const row = await db.get("SELECT enabled FROM screen_share_preferences WHERE user_id = ?", [request.user.id]);
    response.json({ enabled: row ? Boolean(Number(row.enabled)) : true });
  });
  router.put("/api/screen-share/preference", requireAuth, async (request, response) => {
    if (typeof request.body?.enabled !== "boolean") {
      return response.status(400).json({ message: "Érvénytelen beállítás." });
    }
    await db.transaction(async (transaction) => {
      await transaction.run(insertPreference, [request.user.id]);
      await transaction.run("UPDATE screen_share_preferences SET enabled = ? WHERE user_id = ?",
        [Number(request.body.enabled), request.user.id]);
      if (!request.body.enabled) {
        for (const session of sessions.values()) {
          if (session.targetId === Number(request.user.id)) close(session, "disabled");
        }
      }
    });
    response.json({ enabled: request.body.enabled });
  });
  router.post("/api/screen-share/requests", requireAdmin, limit, async (request, response) => {
    const targetId = Number(request.body?.userId);
    const clientId = request.body?.clientId;
    if (!Number.isSafeInteger(targetId) || targetId < 1 || targetId === Number(request.user.id) || !uuid(clientId)) {
      return response.status(400).json({ message: "Válassz másik felhasználót." });
    }
    clean();
    const result = await db.transaction(async (transaction) => {
      const target = await transaction.get("SELECT id FROM users WHERE id = ?", [targetId]);
      if (!target) return "missing";
      await transaction.run(insertPreference, [targetId]);
      const preference = await transaction.get(
        `SELECT enabled FROM screen_share_preferences WHERE user_id = ?${db.driver === "mysql" ? " FOR UPDATE" : ""}`,
        [targetId]
      );
      if (!Number(preference.enabled)) return "disabled";
      if ([...sessions.values()].some((item) => item.targetId === targetId && item.status !== "closed")) return "busy";
      const now = Date.now();
      const session = {
        id: crypto.randomUUID(), adminId: Number(request.user.id), adminSession: request.sessionTokenHash,
        adminClient: clientId, adminName: request.user.displayName || `Admin #${request.user.id}`,
        targetId, targetSession: null, targetClient: null, status: "pending",
        createdAt: now, adminSeen: now, targetSeen: now, offer: null, answer: null
      };
      sessions.set(session.id, session);
      return session;
    });
    if (typeof result === "string") {
      const message = result === "missing" ? "A felhasználó nem található."
        : result === "disabled" ? "A felhasználó kikapcsolta a megosztási kéréseket."
          : "A felhasználónak már van folyamatban lévő megosztási kérése.";
      return response.status(result === "missing" ? 404 : 409).json({ message });
    }
    response.status(201).json({ id: result.id, status: result.status });
  });
  router.get("/api/screen-share/inbox", requireAuth, async (request, response) => {
    clean();
    const item = [...sessions.values()].find((session) =>
      session.targetId === Number(request.user.id) && session.status === "pending");
    if (item && !await adminSessionIsActive(item)) close(item, "expired");
    response.json({ request: item?.status === "pending" ? { id: item.id, adminName: item.adminName } : null });
  });
  router.get("/api/screen-share/requests/:id", requireAuth, async (request, response) => {
    const found = find(request, response, request.query.clientId);
    if (!found) return;
    const { session, side } = found;
    if (side === "target" && session.status !== "closed" && !await adminSessionIsActive(session)) {
      close(session, "expired");
    }
    if (session.status !== "closed") {
      if (side === "admin") session.adminSeen = Date.now();
      else if (session.status !== "pending") session.targetSeen = Date.now();
    }
    response.json({
      status: session.status, reason: session.reason || null,
      offer: side === "admin" ? session.offer : null,
      answer: side === "target" ? session.answer : null
    });
  });
  router.post("/api/screen-share/requests/:id/accept", requireAuth, async (request, response) => {
    const found = find(request, response, request.body?.clientId);
    if (!found) return;
    const { session, side } = found;
    if (side !== "target" || session.status !== "pending" || !sdp(request.body?.offer)) {
      return response.status(409).json({ message: "A kérés már nem fogadható el." });
    }
    if (!await adminSessionIsActive(session)) close(session, "expired");
    if (session.status !== "pending") {
      return response.status(409).json({ message: "A kérés már nem fogadható el." });
    }
    session.targetSession = request.sessionTokenHash;
    session.targetClient = request.body.clientId;
    session.targetSeen = Date.now();
    session.offer = request.body.offer;
    session.status = "accepted";
    response.json({ status: session.status });
  });
  router.post("/api/screen-share/requests/:id/answer", requireAdmin, (request, response) => {
    const found = find(request, response, request.body?.clientId);
    if (!found) return;
    const { session, side } = found;
    if (side !== "admin" || session.status !== "accepted" || !sdp(request.body?.answer)) {
      return response.status(409).json({ message: "A megosztás nem válaszolható meg." });
    }
    session.answer = request.body.answer;
    session.status = "connected";
    session.adminSeen = Date.now();
    response.json({ status: session.status });
  });
  router.post("/api/screen-share/requests/:id/close", requireAuth, (request, response) => {
    const found = find(request, response, request.body?.clientId);
    if (!found) return;
    const { session, side } = found;
    close(session, side === "target" && session.status === "pending" ? "declined" : "stopped");
    response.json({ status: session.status });
  });
  return router;
};
