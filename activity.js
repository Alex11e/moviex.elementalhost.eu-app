"use strict";

const express = require("express");
const { rateLimit } = require("express-rate-limit");

module.exports = function createActivityRouter({ db, requireAuth, requireAdmin, playbackLeaseMs }) {
  const router = express.Router();
  const limit = rateLimit({
    windowMs: 60_000, limit: 180, standardHeaders: "draft-8", legacyHeaders: false,
    keyGenerator: (request) => String(request.user.id),
    message: { message: "Túl sok aktivitási esemény érkezett." }
  });
  const upsertPreference = db.driver === "mysql"
    ? "INSERT INTO activity_preferences (user_id, enabled) VALUES (?, 1) ON DUPLICATE KEY UPDATE user_id = user_id"
    : "INSERT OR IGNORE INTO activity_preferences (user_id, enabled) VALUES (?, 1)";

  async function lockPreference(transaction, userId) {
    await transaction.run(upsertPreference, [userId]);
    return transaction.get(
      `SELECT enabled FROM activity_preferences WHERE user_id = ?${db.driver === "mysql" ? " FOR UPDATE" : ""}`,
      [userId]
    );
  }

  router.get("/api/activity/preference", requireAuth, async (request, response) => {
    const row = await db.get("SELECT enabled FROM activity_preferences WHERE user_id = ?", [request.user.id]);
    response.json({ enabled: row ? Boolean(Number(row.enabled)) : true });
  });

  router.put("/api/activity/preference", requireAuth, async (request, response) => {
    if (typeof request.body?.enabled !== "boolean") {
      return response.status(400).json({ message: "Érvénytelen aktivitásmegosztási beállítás." });
    }
    const enabled = request.body.enabled;
    await db.transaction(async (transaction) => {
      await lockPreference(transaction, request.user.id);
      await transaction.run("UPDATE activity_preferences SET enabled = ? WHERE user_id = ?", [Number(enabled), request.user.id]);
      if (!enabled) {
        await transaction.run("DELETE FROM activity_events WHERE user_id = ?", [request.user.id]);
        await transaction.run("DELETE FROM activity_playbacks WHERE user_id = ?", [request.user.id]);
      }
    });
    response.json({ enabled });
  });

  router.post("/api/activity/events", requireAuth, limit, async (request, response) => {
    const { kind, detail } = request.body || {};
    if (!["page", "search", "list", "watch"].includes(kind) || typeof detail !== "string" ||
        !detail.trim() || detail.length > 300 || /[\u0000-\u001f\u007f]/.test(detail)) {
      return response.status(400).json({ message: "Érvénytelen aktivitási esemény." });
    }
    await db.transaction(async (transaction) => {
      const preference = await lockPreference(transaction, request.user.id);
      if (!Number(preference.enabled)) return;
      await transaction.run("INSERT INTO activity_events (user_id, kind, detail, created_at) VALUES (?, ?, ?, ?)",
        [request.user.id, kind, detail.trim(), new Date().toISOString()]);
    });
    response.json({ ok: true });
  });

  router.put("/api/activity/playbacks/:id", requireAuth, limit, async (request, response) => {
    const id = request.params.id;
    const { title, season, episode, position } = request.body || {};
    const validNumber = (value, min, max) => value === null ||
      (Number.isSafeInteger(value) && value >= min && value <= max);
    if (!/^[0-9a-f-]{36}$/i.test(id) || typeof title !== "string" || !title.trim() ||
        title.length > 300 || /[\u0000-\u001f\u007f]/.test(title) ||
        !validNumber(season, 0, 65535) || !validNumber(episode, 1, 65535) ||
        (season === null) !== (episode === null) || !validNumber(position, 0, 604800)) {
      return response.status(400).json({ message: "Érvénytelen lejátszási állapot." });
    }
    const result = await db.transaction(async (transaction) => {
      const preference = await lockPreference(transaction, request.user.id);
      if (!Number(preference.enabled)) return "disabled";
      const lease = await transaction.get(
        "SELECT playback_id FROM active_playbacks WHERE playback_id = ? AND user_id = ? AND last_seen > ?",
        [id, request.user.id, Date.now() - playbackLeaseMs]
      );
      if (!lease) return "missing";
      const detail = JSON.stringify({ title: title.trim(), season, episode, position });
      const upsert = db.driver === "mysql"
        ? "INSERT INTO activity_playbacks (playback_id, user_id, detail) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE detail = VALUES(detail)"
        : "INSERT INTO activity_playbacks (playback_id, user_id, detail) VALUES (?, ?, ?) ON CONFLICT(playback_id) DO UPDATE SET detail = excluded.detail";
      await transaction.run(upsert, [id, request.user.id, detail]);
      return "ok";
    });
    if (result === "missing") return response.status(404).json({ message: "A lejátszás már nem aktív." });
    response.json({ enabled: result !== "disabled" });
  });

  router.get("/api/admin/activity", requireAdmin, async (request, response) => {
    const before = request.query.before === undefined ? Number.MAX_SAFE_INTEGER : Number(request.query.before);
    const rawUserId = request.query.userId;
    const userId = rawUserId === undefined ? null : Number(rawUserId);
    if (!Number.isSafeInteger(before) || before < 1 ||
        (rawUserId !== undefined && (typeof rawUserId !== "string" ||
          !/^[1-9]\d*$/.test(rawUserId) || !Number.isSafeInteger(userId)))) {
      return response.status(400).json({ message: "Érvénytelen szűrési vagy lapozási azonosító." });
    }
    const userFilter = userId === null ? "" : " AND users.id = ?";
    const activeParams = [Date.now() - playbackLeaseMs];
    const eventParams = [before];
    if (userId !== null) {
      activeParams.push(userId);
      eventParams.push(userId);
    }
    const [active, events] = await Promise.all([
      db.all(`SELECT users.id AS user_id, users.display_name, users.email, playback.detail, lease.last_seen
        FROM activity_playbacks AS playback
        JOIN active_playbacks AS lease ON lease.playback_id = playback.playback_id
        JOIN users ON users.id = playback.user_id
        WHERE lease.last_seen > ?${userFilter} ORDER BY lease.last_seen DESC`, activeParams),
      db.all(`SELECT activity_events.id, activity_events.kind, activity_events.detail, activity_events.created_at,
          users.id AS user_id, users.display_name, users.email
        FROM activity_events JOIN users ON users.id = activity_events.user_id
        WHERE activity_events.id < ?${userFilter} ORDER BY activity_events.id DESC LIMIT 51`, eventParams)
    ]);
    response.json({
      active: active.map((row) => ({
        userId: Number(row.user_id), displayName: row.display_name || row.email,
        ...JSON.parse(row.detail), lastSeen: Number(row.last_seen)
      })),
      events: events.slice(0, 50).map((row) => ({
        id: Number(row.id), userId: Number(row.user_id), displayName: row.display_name || row.email,
        kind: row.kind, detail: row.detail, createdAt: row.created_at
      })),
      hasMore: events.length > 50
    });
  });
  return router;
};
