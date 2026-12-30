"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const express = require("express");
const { WebSocket } = require("ws");
const test = require("node:test");
const createRoomSignaling = require("../room-signaling");

async function createHarness() {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    const userId = Number(request.headers["x-test-user"]);
    if (Number.isSafeInteger(userId) && userId > 0) {
      request.user = { id: userId };
    }
    next();
  });
  const requireAuth = (request, response, next) => {
    if (!request.user) return response.status(401).json({ message: "Sign in required" });
    next();
  };
  const router = createRoomSignaling({
    requireAuth,
    iceServers: [{ urls: ["stun:stun.example.test:3478"] }]
  });
  app.use(router);
  const server = http.createServer(app);
  const signaling = router.attach(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    async close() {
      signaling.close();
      router.close();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

async function api(harness, userId, path, method = "GET", body) {
  const response = await fetch(`${harness.baseUrl}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-test-user": String(userId)
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json()
  };
}

function connect(harness, roomId, stream) {
  const clientId = stream.clientId;
  const socket = new WebSocket(`${harness.baseUrl.replace(/^http/, "ws")}/ws/signaling`);
  const joined = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for joined message")), 2_000);
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.type === "joined" || message.type === "error") {
        clearTimeout(timer);
        resolve(message);
      }
    });
    socket.once("error", reject);
  });
  socket.once("open", () => {
    socket.send(JSON.stringify({
      type: "join",
      roomId,
      requestId: crypto.randomUUID(),
      clientId,
      streamId: stream.streamId,
      signalingToken: stream.signalingToken
    }));
  });
  return { socket, joined };
}

function waitForMessage(socket, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error(`Timed out waiting for ${type} message`));
    }, 2_000);
    function onMessage(data) {
      const message = JSON.parse(data.toString());
      if (message.type !== type) return;
      clearTimeout(timer);
      socket.off("message", onMessage);
      resolve(message);
    }
    socket.on("message", onMessage);
  });
}

test("room REST endpoints mint one-use signaling tokens and relay room messages", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.close());

  const created = await api(harness, 1, "/api/rooms", "POST", { mode: "screen-share" });
  assert.equal(created.status, 201);
  assert.match(created.body.joinCode, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
  assert.equal(created.body.mode, "screen-share");

  const joined = await api(harness, 2, "/api/rooms/join", "POST", { joinCode: created.body.joinCode });
  assert.equal(joined.status, 200);
  assert.equal(joined.body.roomId, created.body.roomId);
  assert.equal((await api(harness, 3, `/api/rooms/${created.body.roomId}`)).status, 404);

  const hostClientId = crypto.randomUUID();
  const viewerClientId = crypto.randomUUID();
  const hostStream = await api(harness, 1, `/api/rooms/${created.body.roomId}/streams`, "POST", {
    direction: "publish", kind: "screen", clientId: hostClientId
  });
  const viewerStream = await api(harness, 2, `/api/rooms/${created.body.roomId}/streams`, "POST", {
    direction: "subscribe", kind: "screen", clientId: viewerClientId
  });
  assert.equal(hostStream.status, 201);
  assert.equal(viewerStream.status, 201);
  assert.equal(new URL(hostStream.body.signalingUrl).search, "");
  assert.deepEqual(hostStream.body.iceServers, [{ urls: ["stun:stun.example.test:3478"] }]);

  const host = connect(harness, created.body.roomId, { ...hostStream.body, clientId: hostClientId });
  const hostJoined = await host.joined;
  assert.deepEqual(hostJoined.peers, []);

  const viewer = connect(harness, created.body.roomId, { ...viewerStream.body, clientId: viewerClientId });
  const hostSeesPeer = waitForMessage(host.socket, "peer-joined");
  const viewerJoined = await viewer.joined;
  assert.deepEqual(viewerJoined.peers, [hostClientId]);
  assert.equal((await hostSeesPeer).clientId, viewerClientId);

  const offer = waitForMessage(viewer.socket, "offer");
  host.socket.send(JSON.stringify({
    type: "offer",
    roomId: created.body.roomId,
    requestId: crypto.randomUUID(),
    from: hostClientId,
    to: viewerClientId,
    sdp: "v=0\r\n"
  }));
  assert.equal((await offer).from, hostClientId);

  const closed = await api(harness, 1, `/api/streams/${hostStream.body.streamId}`, "DELETE");
  assert.equal(closed.status, 204);
  host.socket.close();
  viewer.socket.close();
});

test("room creation and signaling reject invalid or replayed credentials", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.close());

  const noMedia = await api(harness, 1, "/api/rooms", "POST", { mode: "watch-party" });
  assert.equal(noMedia.status, 400);
  const created = await api(harness, 1, "/api/rooms", "POST", {
    mode: "watch-party",
    media: { mediaType: "movie", tmdbId: 42 }
  });
  assert.equal(created.status, 201);
  assert.equal((await api(harness, 2, "/api/rooms/join", "POST", { joinCode: "INVALID!" })).status, 400);

  const clientId = crypto.randomUUID();
  const stream = await api(harness, 1, `/api/rooms/${created.body.roomId}/streams`, "POST", {
    direction: "publish", kind: "video", clientId
  });
  assert.equal(stream.status, 201);
  const first = connect(harness, created.body.roomId, { ...stream.body, clientId });
  await first.joined;

  const replay = connect(harness, created.body.roomId, { ...stream.body, clientId });
  const replayError = await replay.joined;
  assert.equal(replayError.code, "invalid_signaling_token");
  first.socket.close();
  replay.socket.close();
});
