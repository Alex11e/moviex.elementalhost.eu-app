"use strict";

const crypto = require("node:crypto");
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const { WebSocket, WebSocketServer } = require("ws");

const JOIN_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const ROOM_TTL_MS = 4 * 60 * 60 * 1000;
const SIGNAL_TOKEN_TTL_MS = 60 * 1000;
const MAX_ACTIVE_ROOMS = 2_000;
const MAX_ROOM_MEMBERS = 8;
const MAX_WEBSOCKET_CONNECTIONS = 250;
const MAX_MESSAGE_BYTES = 64 * 1024;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function digest(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function validSdp(value) {
  return typeof value === "string" && value.startsWith("v=0\r\n") &&
    value.length <= 60_000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

function generateJoinCode() {
  return Array.from(crypto.randomBytes(8), (byte) => JOIN_CODE_ALPHABET[byte & 31]).join("");
}

module.exports = function createRoomSignaling({ requireAuth, iceServers = [], publicBaseUrl = "" }) {
  const router = express.Router();
  const rooms = new Map();
  const joinCodes = new Map();
  const streams = new Map();
  const clientsByRoom = new Map();
  const writeLimit = rateLimit({
    windowMs: 60_000,
    limit: 20,
    keyGenerator: (request) => String(request.user.id),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { code: "room_rate_limited", message: "Túl sok szobaműveletet indítottál. Próbáld később." }
  });
  const joinIpLimit = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { code: "room_join_rate_limited", message: "Túl sok kódpróbálkozás. Próbáld később." }
  });

  function removeRoom(room) {
    rooms.delete(room.id);
    joinCodes.delete(room.joinCodeHash);
    for (const [streamId, stream] of streams) {
      if (stream.roomId === room.id) {
        streams.delete(streamId);
        stream.tokenHash = null;
      }
    }
    const clients = clientsByRoom.get(room.id);
    if (clients) {
      for (const client of clients.values()) {
        if (client.readyState === WebSocket.OPEN) client.close(1001, "room expired");
      }
      clientsByRoom.delete(room.id);
    }
  }

  function cleanExpired() {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.expiresAt <= now) removeRoom(room);
    }
    for (const [streamId, stream] of streams) {
      if (!stream.consumed && stream.tokenExpiresAt <= now) {
        streams.delete(streamId);
        stream.tokenHash = null;
      }
    }
  }

  function getRoom(roomId, userId) {
    cleanExpired();
    const room = rooms.get(roomId);
    if (!room || !room.members.has(Number(userId))) return null;
    return room;
  }

  function roomPayload(room, includeJoinCode = false) {
    const payload = {
      roomId: room.id,
      mode: room.mode,
      expiresAt: room.expiresAt,
      media: room.media,
      memberCount: room.members.size
    };
    if (includeJoinCode) payload.joinCode = room.joinCode;
    return payload;
  }

  function signalingUrl(request) {
    const base = publicBaseUrl
      ? new URL(publicBaseUrl)
      : new URL(`${request.protocol}://${request.get("host")}`);
    base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    base.pathname = "/ws/signaling";
    base.search = "";
    base.hash = "";
    return base.toString();
  }

  router.post("/api/rooms", requireAuth, writeLimit, (request, response) => {
    cleanExpired();
    if (rooms.size >= MAX_ACTIVE_ROOMS) {
      return response.status(503).json({
        code: "room_capacity",
        message: "A szobaszolgáltatás most elérte a kapacitását. Próbáld később."
      });
    }
    const body = request.body || {};
    if (!["watch-party", "screen-share"].includes(body.mode)) {
      return response.status(400).json({
        code: "invalid_room_mode",
        message: "A szoba típusa watch-party vagy screen-share lehet."
      });
    }
    let media = null;
    if (body.media !== undefined && body.media !== null) {
      if (!body.media || !["movie", "tv"].includes(body.media.mediaType) ||
          !Number.isSafeInteger(body.media.tmdbId) || body.media.tmdbId < 1) {
        return response.status(400).json({ code: "invalid_media", message: "Érvénytelen médiatartalom." });
      }
      media = { mediaType: body.media.mediaType, tmdbId: body.media.tmdbId };
    }
    if (body.mode === "watch-party" && !media) {
      return response.status(400).json({
        code: "media_required",
        message: "Watch party szobához válassz médiatartalmat."
      });
    }

    let joinCode;
    let joinCodeHash;
    do {
      joinCode = generateJoinCode();
      joinCodeHash = digest(joinCode);
    } while (joinCodes.has(joinCodeHash));

    const userId = Number(request.user.id);
    const room = {
      id: crypto.randomUUID(),
      mode: body.mode,
      media,
      ownerId: userId,
      members: new Map([[userId, { role: "host" }]]),
      joinCode: null,
      joinCodeHash,
      expiresAt: Date.now() + ROOM_TTL_MS
    };
    room.joinCode = joinCode;
    rooms.set(room.id, room);
    joinCodes.set(joinCodeHash, room.id);
    const payload = roomPayload(room, true);
    room.joinCode = null;
    response.status(201).json(payload);
  });

  router.post("/api/rooms/join", requireAuth, writeLimit, joinIpLimit, (request, response) => {
    cleanExpired();
    const code = typeof request.body?.joinCode === "string"
      ? request.body.joinCode.trim().toUpperCase()
      : "";
    if (!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(code)) {
      return response.status(400).json({ code: "invalid_join_code", message: "Érvénytelen szobakód." });
    }
    const roomId = joinCodes.get(digest(code));
    const room = roomId && rooms.get(roomId);
    if (!room || room.expiresAt <= Date.now()) {
      return response.status(404).json({ code: "room_not_found", message: "A szoba nem található vagy lejárt." });
    }
    const userId = Number(request.user.id);
    if (!room.members.has(userId) && room.members.size >= MAX_ROOM_MEMBERS) {
      return response.status(409).json({ code: "room_full", message: "A szoba megtelt." });
    }
    if (!room.members.has(userId)) room.members.set(userId, { role: "viewer" });
    response.json(roomPayload(room));
  });

  router.get("/api/rooms/:roomId", requireAuth, (request, response) => {
    const room = getRoom(request.params.roomId, request.user.id);
    if (!room) {
      return response.status(404).json({ code: "room_not_found", message: "A szoba nem található." });
    }
    response.json(roomPayload(room));
  });

  router.post("/api/rooms/:roomId/streams", requireAuth, writeLimit, (request, response) => {
    const room = getRoom(request.params.roomId, request.user.id);
    if (!room) {
      return response.status(404).json({ code: "room_not_found", message: "A szoba nem található." });
    }
    const { direction, kind, clientId } = request.body || {};
    if (!["publish", "subscribe"].includes(direction) || !["screen", "video"].includes(kind) ||
        typeof clientId !== "string" || !UUID_V4.test(clientId)) {
      return response.status(400).json({ code: "invalid_stream", message: "Érvénytelen stream-beállítás." });
    }
    const existing = [...streams.values()].find((stream) =>
      stream.roomId === room.id && stream.userId === Number(request.user.id) &&
      stream.clientId === clientId);
    if (existing && clientsByRoom.get(room.id)?.has(clientId)) {
      return response.status(409).json({
        code: "stream_exists",
        message: "Ehhez a klienshez már tartozik aktív stream. Zárd le, majd próbáld újra."
      });
    }
    if (existing) streams.delete(existing.id);

    const token = crypto.randomBytes(32).toString("base64url");
    const streamId = crypto.randomUUID();
    const tokenExpiresAt = Math.min(Date.now() + SIGNAL_TOKEN_TTL_MS, room.expiresAt);
    streams.set(streamId, {
      id: streamId,
      roomId: room.id,
      userId: Number(request.user.id),
      clientId,
      direction,
      kind,
      tokenHash: digest(token),
      tokenExpiresAt,
      consumed: false
    });
    response.status(201).json({
      streamId,
      signalingUrl: signalingUrl(request),
      signalingToken: token,
      tokenExpiresAt,
      iceServers
    });
  });

  router.delete("/api/streams/:streamId", requireAuth, (request, response) => {
    cleanExpired();
    const stream = streams.get(request.params.streamId);
    if (!stream) return response.status(204).end();
    if (stream.userId !== Number(request.user.id)) {
      return response.status(404).json({ code: "stream_not_found", message: "A stream nem található." });
    }
    streams.delete(stream.id);
    stream.tokenHash = null;
    const clients = clientsByRoom.get(stream.roomId);
    const client = clients?.get(stream.clientId);
    if (client) client.socket.close(1000, "stream closed");
    response.status(204).end();
  });

  function send(socket, payload) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  }

  function sendError(socket, roomId, requestId, code, message) {
    send(socket, {
      type: "error",
      roomId: UUID_V4.test(roomId || "") ? roomId : crypto.randomUUID(),
      requestId: UUID_V4.test(requestId || "") ? requestId : crypto.randomUUID(),
      code,
      message
    });
  }

  function broadcastState(room, clients) {
    const participants = [...clients.entries()].map(([clientId, client]) => ({
      clientId,
      role: room.members.get(client.userId)?.role || "viewer"
    }));
    const message = {
      type: "room-state",
      roomId: room.id,
      requestId: crypto.randomUUID(),
      participants
    };
    for (const client of clients.values()) send(client.socket, message);
  }

  function detach(socket) {
    const state = socket.roomState;
    if (!state) return;
    socket.roomState = null;
    const clients = clientsByRoom.get(state.roomId);
    if (!clients || clients.get(state.clientId)?.socket !== socket) return;
    clients.delete(state.clientId);
    streams.delete(state.streamId);
    if (!clients.size) clientsByRoom.delete(state.roomId);
    const peerLeft = {
      type: "peer-left",
      roomId: state.roomId,
      requestId: crypto.randomUUID(),
      clientId: state.clientId
    };
    for (const client of clients.values()) send(client.socket, peerLeft);
    const room = rooms.get(state.roomId);
    if (room) broadcastState(room, clients);
  }

  function handleJoin(socket, message) {
    const roomId = message.roomId;
    const requestId = message.requestId;
    if (!UUID_V4.test(roomId || "") || !UUID_V4.test(requestId || "") ||
        !UUID_V4.test(message.clientId || "") || !UUID_V4.test(message.streamId || "") ||
        typeof message.signalingToken !== "string" || message.signalingToken.length > 128) {
      sendError(socket, roomId, requestId, "invalid_join", "Érvénytelen csatlakozási üzenet.");
      socket.close(1008, "invalid join");
      return;
    }
    cleanExpired();
    const room = rooms.get(roomId);
    const stream = streams.get(message.streamId);
    if (!room || room.expiresAt <= Date.now() || !stream || stream.roomId !== roomId ||
        stream.clientId !== message.clientId || stream.tokenExpiresAt <= Date.now() ||
        stream.consumed || stream.tokenHash !== digest(message.signalingToken) ||
        !room.members.has(stream.userId)) {
      sendError(socket, roomId, requestId, "invalid_signaling_token", "A signaling token érvénytelen vagy lejárt.");
      socket.close(1008, "invalid signaling token");
      return;
    }
    const clients = clientsByRoom.get(room.id) || new Map();
    if (clients.has(message.clientId)) {
      sendError(socket, roomId, requestId, "client_already_connected", "Ez a kliens már csatlakozott a szobához.");
      socket.close(1008, "client already connected");
      return;
    }

    stream.consumed = true;
    stream.tokenHash = null;
    clearTimeout(socket.joinTimer);
    socket.roomState = {
      roomId,
      clientId: message.clientId,
      userId: stream.userId,
      streamId: stream.id
    };
    const peers = [...clients.keys()];
    clients.set(message.clientId, { socket, userId: stream.userId });
    clientsByRoom.set(room.id, clients);
    send(socket, { type: "joined", roomId, requestId, clientId: message.clientId, peers });
    const peerJoined = {
      type: "peer-joined",
      roomId,
      requestId: crypto.randomUUID(),
      clientId: message.clientId
    };
    for (const [clientId, client] of clients) {
      if (clientId !== message.clientId) send(client.socket, peerJoined);
    }
    broadcastState(room, clients);
  }

  function handleMessage(socket, data) {
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      sendError(socket, null, null, "invalid_json", "A signaling üzenet nem érvényes JSON.");
      socket.close(1003, "invalid JSON");
      return;
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      sendError(socket, null, null, "invalid_message", "Érvénytelen signaling üzenet.");
      socket.close(1008, "invalid message");
      return;
    }
    if (!socket.roomState) {
      if (message.type !== "join") {
        sendError(socket, message.roomId, message.requestId, "join_required", "Előbb csatlakozz egy szobához.");
        socket.close(1008, "join required");
        return;
      }
      handleJoin(socket, message);
      return;
    }

    const state = socket.roomState;
    const room = rooms.get(state.roomId);
    const clients = clientsByRoom.get(state.roomId);
    if (!room || !clients || !UUID_V4.test(message.requestId || "") ||
        message.roomId !== state.roomId) {
      sendError(socket, state.roomId, message.requestId, "invalid_envelope", "Érvénytelen signaling üzenet.");
      return;
    }
    if (message.type === "ping") {
      send(socket, { type: "pong", roomId: state.roomId, requestId: message.requestId });
      return;
    }
    if (message.type === "leave") {
      if (message.clientId !== state.clientId) {
        sendError(socket, state.roomId, message.requestId, "invalid_client", "A kliensazonosító nem egyezik.");
        return;
      }
      socket.close(1000, "left room");
      return;
    }
    if (!["offer", "answer", "ice-candidate"].includes(message.type) ||
        message.from !== state.clientId || typeof message.to !== "string" ||
        !UUID_V4.test(message.to) || message.to === state.clientId) {
      sendError(socket, state.roomId, message.requestId, "invalid_signal", "Érvénytelen signaling adat.");
      return;
    }
    const recipient = clients.get(message.to);
    if (!recipient) {
      sendError(socket, state.roomId, message.requestId, "peer_unavailable", "A másik kliens már nincs a szobában.");
      return;
    }
    if (message.type === "offer" || message.type === "answer") {
      if (!validSdp(message.sdp)) {
        sendError(socket, state.roomId, message.requestId, "invalid_sdp", "Érvénytelen SDP.");
        return;
      }
      send(recipient.socket, {
        type: message.type,
        roomId: state.roomId,
        requestId: message.requestId,
        from: state.clientId,
        to: message.to,
        sdp: message.sdp
      });
      return;
    }
    const candidate = message.candidate;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate) ||
        typeof candidate.candidate !== "string" || candidate.candidate.length > 4096 ||
        (candidate.sdpMid !== undefined && candidate.sdpMid !== null &&
          (typeof candidate.sdpMid !== "string" || candidate.sdpMid.length > 256)) ||
        (candidate.sdpMLineIndex !== undefined && candidate.sdpMLineIndex !== null &&
          (!Number.isInteger(candidate.sdpMLineIndex) || candidate.sdpMLineIndex < 0))) {
      sendError(socket, state.roomId, message.requestId, "invalid_candidate", "Érvénytelen ICE candidate.");
      return;
    }
    send(recipient.socket, {
      type: "ice-candidate",
      roomId: state.roomId,
      requestId: message.requestId,
      from: state.clientId,
      to: message.to,
      candidate: {
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null
      }
    });
  }

  function attach(server) {
    const websocketServer = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_MESSAGE_BYTES,
      perMessageDeflate: false
    });
    const onUpgrade = (request, socket, head) => {
      let pathname;
      try {
        pathname = new URL(request.url, "http://localhost").pathname;
      } catch {
        socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      if (pathname !== "/ws/signaling") {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      if (websocketServer.clients.size >= MAX_WEBSOCKET_CONNECTIONS) {
        socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      websocketServer.handleUpgrade(request, socket, head, (client) => {
        websocketServer.emit("connection", client, request);
      });
    };
    websocketServer.on("connection", (socket) => {
      const joinTimeout = setTimeout(() => {
        if (!socket.roomState) socket.close(1008, "join timeout");
      }, 5_000);
      joinTimeout.unref();
      socket.joinTimer = joinTimeout;
      socket.on("message", (data) => handleMessage(socket, data));
      socket.on("close", () => {
        clearTimeout(socket.joinTimer);
        detach(socket);
      });
      socket.on("error", () => detach(socket));
      socket.on("pong", () => {
        socket.isAlive = true;
      });
    });
    server.on("upgrade", onUpgrade);
    const heartbeat = setInterval(() => {
      for (const socket of websocketServer.clients) {
        if (socket.isAlive === false) {
          socket.terminate();
          continue;
        }
        socket.isAlive = false;
        socket.ping();
      }
    }, 30_000);
    heartbeat.unref();
    return {
      close() {
        clearInterval(heartbeat);
        server.off("upgrade", onUpgrade);
        for (const socket of websocketServer.clients) socket.close(1001, "server closing");
        websocketServer.close();
      }
    };
  }

  router.attach = attach;
  router.close = () => {
    for (const room of rooms.values()) removeRoom(room);
  };
  router.getStats = () => {
    cleanExpired();
    return {
      rooms: rooms.size,
      streams: streams.size,
      connectedClients: [...clientsByRoom.values()].reduce((total, clients) => total + clients.size, 0)
    };
  };
  return router;
};
