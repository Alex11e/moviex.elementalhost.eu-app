"use strict";

const express = require("express");
const { rateLimit } = require("express-rate-limit");

module.exports = function createDirectMessagesRouter({ db, requireAuth }) {
  const router = express.Router();
  const sendLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    keyGenerator: (request) => String(request.user.id),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Túl sok üzenetet küldtél. Próbáld újra később." }
  });
  const displayName = (row) => {
    const name = row.display_name?.trim();
    return row.role === "admin"
      ? `Admin · ${name || `#${row.id}`}`
      : name || `Felhasználó #${row.id}`;
  };
  const validId = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0;

  router.get("/api/messages/users", requireAuth, async (request, response) => {
    const query = request.query.q;
    if (typeof query !== "string" || query.trim().length < 2 || query.length > 40) {
      return response.status(400).json({ message: "Adj meg legalább két karaktert a név kereséséhez." });
    }
    const term = query.trim();
    const filter = db.driver === "sqlite"
      ? "moviex_filename_contains(display_name, ?) = 1"
      : "LOWER(display_name) LIKE LOWER(?) ESCAPE '!'";
    const parameter = db.driver === "sqlite" ? term : `%${term.replace(/[!%_]/g, "!$&")}%`;
    const includeAdmin = Number("admin".includes(term.toLocaleLowerCase("hu")));
    const rows = await db.all(
      `SELECT id, display_name, role FROM users WHERE id <> ? AND
       ((display_name <> '' AND ${filter}) OR (role = 'admin' AND display_name = '' AND ? = 1))
       ORDER BY display_name, id LIMIT 30`, [request.user.id, parameter, includeAdmin]
    );
    response.json({ users: rows.map((row) => ({ id: Number(row.id), displayName: displayName(row) })) });
  });

  router.get("/api/messages/conversations", requireAuth, async (request, response) => {
    const id = request.user.id;
    const rows = await db.all(`
      SELECT grouped.peer_id, grouped.unread, latest.body, latest.created_at, latest.sender_id,
             users.display_name, users.role, users.id AS user_id
      FROM (
        SELECT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS peer_id,
               MAX(id) AS latest_id,
               SUM(CASE WHEN recipient_id = ? AND read_at IS NULL THEN 1 ELSE 0 END) AS unread
        FROM direct_messages WHERE sender_id = ? OR recipient_id = ?
        GROUP BY peer_id
      ) AS grouped
      JOIN direct_messages AS latest ON latest.id = grouped.latest_id
      LEFT JOIN users ON users.id = grouped.peer_id
      ORDER BY latest.id DESC
    `, [id, id, id, id]);
    response.json({ conversations: rows.map((row) => ({
      peerId: Number(row.peer_id),
      displayName: row.user_id ? displayName({ id: row.user_id, display_name: row.display_name, role: row.role }) : "Törölt felhasználó",
      unread: Number(row.unread),
      lastMessage: row.body,
      lastAt: row.created_at,
      lastSenderId: Number(row.sender_id)
    })) });
  });

  router.get("/api/messages/:peerId", requireAuth, async (request, response) => {
    const peer = Number(request.params.peerId);
    const before = request.query.before === undefined ? Number.MAX_SAFE_INTEGER : Number(request.query.before);
    if (!validId(peer) || peer === Number(request.user.id) || !validId(before)) {
      return response.status(400).json({ message: "Érvénytelen beszélgetés." });
    }
    const rows = await db.all(`
      SELECT id, sender_id, body, created_at FROM direct_messages
      WHERE ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))
        AND id < ? ORDER BY id DESC LIMIT 51
    `, [request.user.id, peer, peer, request.user.id, before]);
    response.json({
      hasMore: rows.length > 50,
      messages: rows.slice(0, 50).reverse().map((row) => ({
        id: Number(row.id), senderId: Number(row.sender_id), body: row.body, createdAt: row.created_at
      }))
    });
  });

  router.post("/api/messages/:peerId/read", requireAuth, async (request, response) => {
    const peer = Number(request.params.peerId);
    const through = Number(request.body?.through);
    if (!validId(peer) || peer === Number(request.user.id) || !validId(through)) {
      return response.status(400).json({ message: "Érvénytelen olvasási állapot." });
    }
    await db.run(
      "UPDATE direct_messages SET read_at = ? WHERE recipient_id = ? AND sender_id = ? AND id <= ? AND read_at IS NULL",
      [new Date().toISOString(), request.user.id, peer, through]
    );
    response.json({ ok: true });
  });

  router.post("/api/messages/:peerId", requireAuth, sendLimit, async (request, response) => {
    const peer = Number(request.params.peerId);
    const body = typeof request.body?.body === "string" ? request.body.body.trim() : "";
    if (!validId(peer) || peer === Number(request.user.id) || !body || body.length > 2000 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body)) {
      return response.status(400).json({ message: "Adj meg egy érvényes, legfeljebb 2000 karakteres üzenetet." });
    }
    const createdAt = new Date().toISOString();
    const result = await db.transaction(async (transaction) => {
      const lock = db.driver === "mysql" ? " FOR UPDATE" : "";
      const users = await transaction.all(`SELECT id FROM users WHERE id IN (?, ?) ORDER BY id${lock}`,
        [request.user.id, peer]);
      if (!users.some((item) => Number(item.id) === Number(request.user.id))) return "sender_missing";
      if (!users.some((item) => Number(item.id) === peer)) return "recipient_missing";
      return transaction.run(
        "INSERT INTO direct_messages (sender_id, recipient_id, body, created_at, read_at) VALUES (?, ?, ?, ?, NULL)",
        [request.user.id, peer, body, createdAt]
      );
    });
    if (result === "sender_missing") return response.status(401).json({ message: "A fiók nem található." });
    if (result === "recipient_missing") return response.status(404).json({ message: "A felhasználó nem található." });
    response.status(201).json({ message: { id: result.insertId, senderId: Number(request.user.id), body, createdAt } });
  });
  return router;
};
