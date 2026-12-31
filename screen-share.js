"use strict";

const crypto = require("node:crypto");
const express = require("express");
const { rateLimit } = require("express-rate-limit");

function parseIceUrlList(value, protocols) {
  const seen = new Set();
  const urls = [];
  for (const raw of String(value || "").split(",")) {
    const candidate = raw.trim();
    if (!candidate || candidate.length > 400) continue;
    const pattern = protocols === "turn"
      ? /^turns?:[a-z0-9.-]+(?::\d{1,5})?(?:\?transport=(?:udp|tcp))?$/i
      : /^stuns?:[a-z0-9.-]+(?::\d{1,5})?$/i;
    if (!pattern.test(candidate) || seen.has(candidate)) continue;
    seen.add(candidate);
    urls.push(candidate);
    if (urls.length >= 4) break;
  }
  return urls;
}

function configuredIceServers() {
  const iceServers = [];
  const stunUrls = parseIceUrlList(
    process.env.SCREEN_SHARE_STUN_URLS || "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302",
    "stun"
  );
  if (stunUrls.length) iceServers.push({ urls: stunUrls });
  const turnUrls = parseIceUrlList(process.env.SCREEN_SHARE_TURN_URLS || "", "turn");
  if (turnUrls.length) {
    const turn = { urls: turnUrls };
    const username = String(process.env.SCREEN_SHARE_TURN_USERNAME || "").trim().slice(0, 200);
    const credential = String(process.env.SCREEN_SHARE_TURN_CREDENTIAL || "").slice(0, 400);
    if (username) turn.username = username;
    if (credential) turn.credential = credential;
    iceServers.push(turn);
  }
  return iceServers;
}

module.exports = function createScreenShareRouter({ db, requireAuth, requireAdmin }) {
  const router = express.Router();
  const sessions = new Map();
  const pendingMs = 120_000;
  const heartbeatMs = 60_000;
  const closedMs = 30_000;
  const callRingMs = 60_000;
  const defaultIndicatorHideSeconds = 4;
  const minIndicatorHideSeconds = 2;
  const maxIndicatorHideSeconds = 60;
  const iceServers = configuredIceServers();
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

  function defaultPreferences() {
    return {
      enabled: true,
      autoAccept: true,
      autoHideIndicator: true,
      indicatorHideSeconds: defaultIndicatorHideSeconds,
      autoContentOnly: true,
      autoFullscreen: true
    };
  }
  function preferenceFromRow(row) {
    if (!row) return defaultPreferences();
    const seconds = Number(row.indicator_hide_seconds);
    return {
      enabled: row.enabled === undefined ? true : Number(row.enabled) !== 0,
      autoAccept: row.auto_accept === undefined ? true : Number(row.auto_accept) !== 0,
      autoHideIndicator: row.auto_hide_indicator === undefined
        ? true
        : Number(row.auto_hide_indicator) !== 0,
      indicatorHideSeconds: Number.isInteger(seconds) && seconds >= minIndicatorHideSeconds &&
        seconds <= maxIndicatorHideSeconds ? seconds : defaultIndicatorHideSeconds,
      autoContentOnly: row.auto_content_only === undefined ? true : Number(row.auto_content_only) !== 0,
      autoFullscreen: row.auto_fullscreen === undefined ? true : Number(row.auto_fullscreen) !== 0
    };
  }
  function endCall(session, status, reason) {
    if (!session.call) return;
    session.call.status = status;
    session.call.reason = reason || "";
    session.call.endedAt = Date.now();
    session.call.offer = null;
    session.call.answer = null;
  }
  function callView(session, side) {
    const call = session.call;
    if (!call) return null;
    return {
      id: call.id,
      status: call.status,
      caller: call.caller,
      startedAt: call.startedAt,
      endedAt: call.endedAt || null,
      reason: call.reason || null,
      offer: side !== call.caller ? call.offer || null : null,
      answer: side === call.caller ? call.answer || null : null
    };
  }
  function close(session, reason) {
    if (session.status === "closed") return;
    session.status = "closed";
    session.reason = reason;
    session.closedAt = Date.now();
    session.offer = null;
    session.answer = null;
    session.audio = false;
    if (session.call && (session.call.status === "ringing" || session.call.status === "active")) {
      endCall(session, "ended", reason);
    }
  }
  function getStats() {
    clean();
    let active = 0;
    let pending = 0;
    let connected = 0;
    let calls = 0;
    for (const session of sessions.values()) {
      if (session.status === "closed") continue;
      active++;
      if (session.status === "pending") pending++;
      if (session.status === "connected") connected++;
      if (session.call && (session.call.status === "ringing" || session.call.status === "active")) calls++;
    }
    return { active, pending, connected, calls };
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
      } else if (session.call?.status === "ringing" && now - session.call.startedAt > callRingMs) {
        endCall(session, "ended", "timeout");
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

  router.get("/api/screen-share/config", requireAuth, (request, response) => {
    response.set("Cache-Control", "private, max-age=300");
    response.json({
      iceServers: iceServers.map((server) => ({
        ...server,
        urls: Array.isArray(server.urls) ? [...server.urls] : server.urls
      })),
      audio: true
    });
  });
  router.get("/api/screen-share/preference", requireAuth, async (request, response) => {
    const row = await db.get(
      `SELECT enabled, auto_accept, auto_hide_indicator, indicator_hide_seconds, auto_content_only, auto_fullscreen
       FROM screen_share_preferences WHERE user_id = ?`,
      [request.user.id]
    );
    response.json(preferenceFromRow(row));
  });
  router.put("/api/screen-share/preference", requireAuth, async (request, response) => {
    const body = request.body || {};
    if (typeof body.enabled !== "boolean") {
      return response.status(400).json({ message: "Érvénytelen beállítás." });
    }
    if (body.autoAccept !== undefined && typeof body.autoAccept !== "boolean") {
      return response.status(400).json({ message: "Érvénytelen automatikus elfogadás beállítás." });
    }
    if (body.autoHideIndicator !== undefined && typeof body.autoHideIndicator !== "boolean") {
      return response.status(400).json({ message: "Érvénytelen automatikus elrejtés beállítás." });
    }
    if (body.autoContentOnly !== undefined && typeof body.autoContentOnly !== "boolean") {
      return response.status(400).json({ message: "Érvénytelen megtekintési beállítás." });
    }
    if (body.autoFullscreen !== undefined && typeof body.autoFullscreen !== "boolean") {
      return response.status(400).json({ message: "Érvénytelen teljes képernyős beállítás." });
    }
    let hideSeconds;
    if (body.indicatorHideSeconds !== undefined) {
      hideSeconds = Number(body.indicatorHideSeconds);
      if (!Number.isInteger(hideSeconds) || hideSeconds < minIndicatorHideSeconds ||
          hideSeconds > maxIndicatorHideSeconds) {
        return response.status(400).json({
          message: `Az automatikus elrejtés ideje ${minIndicatorHideSeconds} és ${maxIndicatorHideSeconds} másodperc között legyen.`
        });
      }
    }
    const saved = await db.transaction(async (transaction) => {
      await transaction.run(insertPreference, [request.user.id]);
      const row = await transaction.get(
        `SELECT enabled, auto_accept, auto_hide_indicator, indicator_hide_seconds, auto_content_only, auto_fullscreen
         FROM screen_share_preferences WHERE user_id = ?`,
        [request.user.id]
      );
      const current = preferenceFromRow(row);
      const next = {
        enabled: body.enabled,
        autoAccept: typeof body.autoAccept === "boolean" ? body.autoAccept : current.autoAccept,
        autoHideIndicator: typeof body.autoHideIndicator === "boolean"
          ? body.autoHideIndicator
          : current.autoHideIndicator,
        indicatorHideSeconds: hideSeconds !== undefined ? hideSeconds : current.indicatorHideSeconds,
        autoContentOnly: typeof body.autoContentOnly === "boolean"
          ? body.autoContentOnly
          : current.autoContentOnly,
        autoFullscreen: typeof body.autoFullscreen === "boolean"
          ? body.autoFullscreen
          : current.autoFullscreen
      };
      await transaction.run(
        `UPDATE screen_share_preferences
         SET enabled = ?, auto_accept = ?, auto_hide_indicator = ?, indicator_hide_seconds = ?,
             auto_content_only = ?, auto_fullscreen = ?
         WHERE user_id = ?`,
        [Number(next.enabled), Number(next.autoAccept), Number(next.autoHideIndicator),
          next.indicatorHideSeconds, Number(next.autoContentOnly), Number(next.autoFullscreen),
          request.user.id]
      );
      if (!next.enabled) {
        for (const session of sessions.values()) {
          if (session.targetId === Number(request.user.id)) close(session, "disabled");
        }
      }
      return next;
    });
    response.json(saved);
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
        createdAt: now, adminSeen: now, targetSeen: now, offer: null, answer: null, audio: false,
        call: null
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
      audio: Boolean(session.audio),
      adminName: session.adminName,
      offer: side === "admin" ? session.offer : null,
      answer: side === "target" ? session.answer : null,
      call: callView(session, side)
    });
  });
  router.post("/api/screen-share/requests/:id/accept", requireAuth, async (request, response) => {
    const found = find(request, response, request.body?.clientId);
    if (!found) return;
    const { session, side } = found;
    if (side !== "target" || session.status !== "pending" || !sdp(request.body?.offer)) {
      return response.status(409).json({ message: "A kérés már nem fogadható el." });
    }
    if (request.body?.audio !== undefined && typeof request.body.audio !== "boolean") {
      return response.status(400).json({ message: "Érvénytelen hangbeállítás." });
    }
    if (!await adminSessionIsActive(session)) close(session, "expired");
    if (session.status !== "pending") {
      return response.status(409).json({ message: "A kérés már nem fogadható el." });
    }
    session.targetSession = request.sessionTokenHash;
    session.targetClient = request.body.clientId;
    session.targetSeen = Date.now();
    session.offer = request.body.offer;
    session.audio = request.body?.audio === true;
    session.status = "accepted";
    response.json({ status: session.status, audio: session.audio });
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
  router.post("/api/screen-share/requests/:id/call", requireAuth, (request, response) => {
    const found = find(request, response, request.body?.clientId);
    if (!found) return;
    const { session, side } = found;
    if (session.status !== "connected") {
      return response.status(409).json({ message: "A hanghívás csak aktív képernyőmegosztás közben indítható." });
    }
    const action = request.body?.action;
    const current = session.call;
    const activeCall = current && (current.status === "ringing" || current.status === "active");
    if (action === "start") {
      if (activeCall) {
        return response.status(409).json({ message: "Már folyamatban van hanghívás." });
      }
      if (!sdp(request.body?.offer)) {
        return response.status(400).json({ message: "Érvénytelen hanghívás-ajánlat." });
      }
      session.call = {
        id: crypto.randomUUID(),
        status: "ringing",
        caller: side,
        offer: request.body.offer,
        answer: null,
        startedAt: Date.now(),
        endedAt: null,
        reason: ""
      };
      session.adminSeen = Date.now();
      session.targetSeen = Date.now();
      return response.status(201).json({ call: callView(session, side) });
    }
    if (action === "accept") {
      if (!current || current.status !== "ringing" || current.caller === side) {
        return response.status(409).json({ message: "A hanghívás már nem fogadható el." });
      }
      if (!sdp(request.body?.answer)) {
        return response.status(400).json({ message: "Érvénytelen hanghívás-válasz." });
      }
      current.answer = request.body.answer;
      current.offer = null;
      current.status = "active";
      current.connectedAt = Date.now();
      session.adminSeen = Date.now();
      session.targetSeen = Date.now();
      return response.json({ call: callView(session, side) });
    }
    if (action === "decline") {
      if (!current || current.status !== "ringing" || current.caller === side) {
        return response.status(409).json({ message: "A hanghívás már nem utasítható el." });
      }
      endCall(session, "declined", "declined");
      return response.json({ call: callView(session, side) });
    }
    if (action === "end") {
      if (activeCall) {
        const reason = current.status === "ringing" && current.caller === side ? "cancelled" : "ended";
        endCall(session, "ended", reason);
      }
      return response.json({ call: callView(session, side) });
    }
    return response.status(400).json({ message: "Érvénytelen hanghívás-művelet." });
  });
  router.post("/api/screen-share/requests/:id/close", requireAuth, (request, response) => {
    const found = find(request, response, request.body?.clientId);
    if (!found) return;
    const { session, side } = found;
    close(session, side === "target" && session.status === "pending" ? "declined" : "stopped");
    response.json({ status: session.status });
  });
  router.getStats = getStats;
  router.getIceServers = () => iceServers.map((server) => ({
    ...server,
    urls: Array.isArray(server.urls) ? [...server.urls] : server.urls
  }));
  return router;
};
