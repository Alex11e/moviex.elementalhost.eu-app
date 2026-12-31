const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, child) {
  let output = "";
  child.stderr?.on("data", (chunk) => { output += chunk.toString(); });
  child.stdout?.on("data", (chunk) => { output += chunk.toString(); });
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) {
      throw new Error(`Community test server exited with ${child.exitCode}.\n${output}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Community test server did not start.");
}

async function api(baseUrl, pathname, { method = "GET", body, cookie, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const setCookie = response.headers.getSetCookie?.()[0] || response.headers.get("set-cookie") || "";
  const data = await response.json().catch(() => null);
  return {
    status: response.status,
    data,
    cookie: setCookie ? setCookie.split(";")[0] : ""
  };
}

test("account, review, shared-list and admin management endpoints work together", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "moviex-community-"));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = childProcess.spawn(process.execPath, [path.join(root, "server.js")], {
    cwd: root,
    env: {
      ...process.env,
      DB_DRIVER: "sqlite",
      DATABASE_PATH: path.join(directory, "moviex.sqlite"),
      HOST: "127.0.0.1",
      PORT: String(port),
      PUBLIC_BASE_URL: baseUrl,
      TURNSTILE_REQUIRED: "false",
      ADMIN_EMAIL: "admin@example.com",
      ADMIN_PASSWORD: "AdminPassword123!"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  t.after(async () => {
    child.kill();
    await new Promise((resolve) => setTimeout(resolve, 100));
    fs.rmSync(directory, { recursive: true, force: true });
  });

  await waitForServer(`${baseUrl}/api/health`, child);

  const registered = await api(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: "user@example.com", password: "UserPassword123!" }
  });
  assert.equal(registered.status, 201);
  const userCookie = registered.cookie;
  const userId = registered.data.user.id;

  const refreshedSession = await api(baseUrl, "/api/auth/refresh", {
    method: "POST",
    body: {},
    cookie: userCookie
  });
  assert.equal(refreshedSession.status, 200);
  assert.equal(refreshedSession.data.user.id, userId);
  assert.equal(refreshedSession.data.expiresAt > Date.now(), true);
  assert.equal(refreshedSession.cookie, userCookie);
  assert.equal((await api(baseUrl, "/api/auth/refresh", { method: "POST", body: {} })).status, 401);

  const pairing = await api(baseUrl, "/api/devices/pairing", { method: "POST", body: {} });
  assert.equal(pairing.status, 201);
  assert.match(pairing.data.code, /^[A-F0-9]{10}$/);
  assert.match(pairing.data.pollToken, /^[A-Za-z0-9_-]{43}$/);
  const claimedPairing = await api(baseUrl, "/api/devices/pairing/claim", {
    method: "POST",
    body: { code: pairing.data.code },
    cookie: userCookie
  });
  assert.equal(claimedPairing.status, 200);
  const pairingStatus = await api(baseUrl, `/api/devices/pairing/status/${pairing.data.pollToken}`);
  assert.equal(pairingStatus.status, 200);
  assert.equal(pairingStatus.data.status, "paired");
  assert.equal(pairingStatus.data.user.id, userId);
  assert.match(pairingStatus.cookie, /^moviex\.tvsid=/);
  const tvSession = await api(baseUrl, "/api/auth/me", {
    cookie: pairingStatus.cookie,
    headers: { "X-MovieX-Client": "tv" }
  });
  assert.equal(tvSession.status, 200);
  assert.equal(tvSession.data.user.id, userId);
  assert.equal((await api(baseUrl, "/api/auth/me", { cookie: userCookie })).status, 200);
  const tvLogout = await api(baseUrl, "/api/auth/logout", {
    method: "POST",
    body: {},
    cookie: pairingStatus.cookie,
    headers: { "X-MovieX-Client": "tv" }
  });
  assert.equal(tvLogout.status, 200);
  assert.match(tvLogout.cookie, /^moviex\.tvsid=$/);
  assert.equal((await api(baseUrl, "/api/auth/me", { cookie: userCookie })).status, 200);
  const endedTvSession = await api(baseUrl, "/api/auth/me", {
    cookie: pairingStatus.cookie,
    headers: { "X-MovieX-Client": "tv" }
  });
  assert.equal(endedTvSession.status, 200);
  assert.equal(endedTvSession.data.user, null);

  const renamed = await api(baseUrl, "/api/auth/me", {
    method: "PATCH",
    body: { displayName: "Teszt Elek" },
    cookie: userCookie
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.user.displayName, "Teszt Elek");

  const record = {
    title: "Fight Club",
    year: "1999",
    genres: ["Dráma"],
    rating: "8.4",
    description: "Teszt leírás"
  };
  const saved = await api(baseUrl, "/api/favorites", {
    method: "POST",
    body: { tmdbId: 550, mediaType: "movie", record },
    cookie: userCookie
  });
  assert.equal(saved.status, 201);

  const review = await api(baseUrl, "/api/reviews/movie/550", {
    method: "PUT",
    body: { rating: 9, comment: "Remek film.", title: "Fight Club", record },
    cookie: userCookie
  });
  assert.equal(review.status, 200);

  const reviews = await api(baseUrl, "/api/reviews/movie/550", { cookie: userCookie });
  assert.equal(reviews.status, 200);
  assert.equal(reviews.data.reviewCount, 1);
  assert.equal(reviews.data.averageRating, 9);
  assert.equal(reviews.data.reviews[0].author, "Teszt Elek");
  assert.equal(reviews.data.ownReview.rating, 9);

  const myReviews = await api(baseUrl, "/api/reviews/mine", { cookie: userCookie });
  assert.equal(myReviews.status, 200);
  assert.equal(myReviews.data.reviews.length, 1);
  assert.equal(myReviews.data.reviews[0].title, "Fight Club");
  assert.equal(myReviews.data.reviews[0].rating, 9);
  assert.equal(myReviews.data.reviews[0].record.title, "Fight Club");

  const community = await api(baseUrl, "/api/community/top");
  assert.equal(community.status, 200);
  assert.equal(community.data.titles.length, 1);
  assert.equal(community.data.titles[0].title, "Fight Club");

  const shared = await api(baseUrl, "/api/shared-list", { method: "POST", cookie: userCookie });
  assert.equal(shared.status, 200);
  assert.match(shared.data.token, /^[a-f0-9]{32}$/);
  const publicList = await api(baseUrl, `/api/shared-list/${shared.data.token}`);
  assert.equal(publicList.status, 200);
  assert.equal(publicList.data.owner.displayName, "Teszt Elek");
  assert.equal(publicList.data.items.length, 1);
  const revoked = await api(baseUrl, "/api/shared-list", { method: "DELETE", cookie: userCookie });
  assert.equal(revoked.status, 200);
  const goneList = await api(baseUrl, `/api/shared-list/${shared.data.token}`);
  assert.equal(goneList.status, 404);

  const adminLogin = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "admin@example.com", password: "AdminPassword123!" }
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.cookie;

  const adminClient = "11111111-1111-4111-8111-111111111111";
  const userClient = "22222222-2222-4222-8222-222222222222";
  const otherClient = "33333333-3333-4333-8333-333333333333";
  const outsider = await api(baseUrl, "/api/auth/register", {
    method: "POST", body: { email: "outsider@example.com", password: "UserPassword123!" }
  });
  assert.equal(outsider.status, 201);
  const defaultPreference = await api(baseUrl, "/api/screen-share/preference", { cookie: userCookie });
  assert.equal(defaultPreference.data.enabled, true);
  assert.equal(defaultPreference.data.autoAccept, true);
  assert.equal(defaultPreference.data.autoHideIndicator, true);
  assert.equal(defaultPreference.data.indicatorHideSeconds, 4);
  assert.equal(defaultPreference.data.autoContentOnly, true);
  assert.equal((await api(baseUrl, "/api/screen-share/preference", {
    method: "PUT", cookie: userCookie, body: { enabled: true, autoAccept: "yes" }
  })).status, 400);
  assert.equal((await api(baseUrl, "/api/screen-share/preference", {
    method: "PUT", cookie: userCookie, body: { enabled: true, indicatorHideSeconds: 1 }
  })).status, 400);
  const savedPreference = await api(baseUrl, "/api/screen-share/preference", {
    method: "PUT", cookie: userCookie,
    body: { enabled: true, autoAccept: false, autoHideIndicator: true, indicatorHideSeconds: 7, autoContentOnly: false }
  });
  assert.equal(savedPreference.status, 200);
  assert.equal(savedPreference.data.autoAccept, false);
  assert.equal(savedPreference.data.indicatorHideSeconds, 7);
  assert.equal(savedPreference.data.autoContentOnly, false);
  const reloadedPreference = await api(baseUrl, "/api/screen-share/preference", { cookie: userCookie });
  assert.equal(reloadedPreference.data.autoAccept, false);
  assert.equal(reloadedPreference.data.autoContentOnly, false);
  assert.equal((await api(baseUrl, "/api/screen-share/requests", {
    method: "POST", cookie: userCookie, body: { userId: outsider.data.user.id, clientId: userClient }
  })).status, 403);
  const share = await api(baseUrl, "/api/screen-share/requests", {
    method: "POST", cookie: adminCookie, body: { userId, clientId: adminClient }
  });
  assert.equal(share.status, 201);
  const sharePath = `/api/screen-share/requests/${share.data.id}`;
  assert.equal((await api(baseUrl, "/api/screen-share/inbox", { cookie: userCookie })).data.request.id, share.data.id);
  assert.equal((await api(baseUrl, "/api/screen-share/inbox", { cookie: outsider.cookie })).data.request, null);
  assert.equal((await api(baseUrl, `${sharePath}/accept`, {
    method: "POST", cookie: outsider.cookie, body: { clientId: otherClient, offer: "v=0\r\nfake" }
  })).status, 404);
  assert.equal((await api(baseUrl, `${sharePath}/accept`, {
    method: "POST", cookie: userCookie, body: { clientId: userClient, offer: "invalid" }
  })).status, 409);
  assert.equal((await api(baseUrl, `${sharePath}/accept`, {
    method: "POST", cookie: userCookie, body: { clientId: userClient, offer: "v=0\r\nsender" }
  })).status, 200);
  assert.equal((await api(baseUrl, `${sharePath}?clientId=${otherClient}`, { cookie: userCookie })).status, 404);
  const adminSignal = await api(baseUrl, `${sharePath}?clientId=${adminClient}`, { cookie: adminCookie });
  assert.equal(adminSignal.data.offer, "v=0\r\nsender");
  assert.equal((await api(baseUrl, `${sharePath}/answer`, {
    method: "POST", cookie: userCookie, body: { clientId: userClient, answer: "v=0\r\nviewer" }
  })).status, 403);
  assert.equal((await api(baseUrl, `${sharePath}/answer`, {
    method: "POST", cookie: adminCookie, body: { clientId: adminClient, answer: "v=0\r\nviewer" }
  })).status, 200);
  assert.equal((await api(baseUrl, `${sharePath}?clientId=${userClient}`, { cookie: userCookie })).data.answer, "v=0\r\nviewer");
  const callStart = await api(baseUrl, `${sharePath}/call`, {
    method: "POST", cookie: adminCookie,
    body: { clientId: adminClient, action: "start", offer: "v=0\r\nvoice-offer" }
  });
  assert.equal(callStart.status, 201);
  assert.equal(callStart.data.call.status, "ringing");
  assert.equal(callStart.data.call.offer, null);
  const targetCall = await api(baseUrl, `${sharePath}?clientId=${userClient}`, { cookie: userCookie });
  assert.equal(targetCall.data.call.status, "ringing");
  assert.equal(targetCall.data.call.offer, "v=0\r\nvoice-offer");
  assert.equal((await api(baseUrl, `${sharePath}/call`, {
    method: "POST", cookie: userCookie,
    body: { clientId: userClient, action: "accept", answer: "not-sdp" }
  })).status, 400);
  const callAccept = await api(baseUrl, `${sharePath}/call`, {
    method: "POST", cookie: userCookie,
    body: { clientId: userClient, action: "accept", answer: "v=0\r\nvoice-answer" }
  });
  assert.equal(callAccept.status, 200);
  assert.equal(callAccept.data.call.status, "active");
  const adminCall = await api(baseUrl, `${sharePath}?clientId=${adminClient}`, { cookie: adminCookie });
  assert.equal(adminCall.data.call.status, "active");
  assert.equal(adminCall.data.call.answer, "v=0\r\nvoice-answer");
  assert.equal(adminCall.data.call.offer, null);
  assert.equal((await api(baseUrl, `${sharePath}/call`, {
    method: "POST", cookie: outsider.cookie,
    body: { clientId: otherClient, action: "end" }
  })).status, 404);
  const callEnd = await api(baseUrl, `${sharePath}/call`, {
    method: "POST", cookie: adminCookie, body: { clientId: adminClient, action: "end" }
  });
  assert.equal(callEnd.status, 200);
  assert.equal(callEnd.data.call.status, "ended");
  assert.equal((await api(baseUrl, `${sharePath}/call`, {
    method: "POST", cookie: adminCookie,
    body: { clientId: adminClient, action: "start", offer: "v=0\r\nafter-end" }
  })).status, 201);
  const secondCall = await api(baseUrl, `${sharePath}/call`, {
    method: "POST", cookie: userCookie, body: { clientId: userClient, action: "decline" }
  });
  assert.equal(secondCall.status, 200);
  assert.equal(secondCall.data.call.status, "declined");
  await api(baseUrl, "/api/screen-share/preference", { method: "PUT", cookie: userCookie, body: { enabled: false } });
  const endedShare = await api(baseUrl, `${sharePath}?clientId=${adminClient}`, { cookie: adminCookie });
  assert.equal(endedShare.data.status, "closed");
  assert.equal(endedShare.data.reason, "disabled");
  assert.equal((await api(baseUrl, "/api/screen-share/requests", {
    method: "POST", cookie: adminCookie, body: { userId, clientId: adminClient }
  })).status, 409);
  await api(baseUrl, "/api/screen-share/preference", { method: "PUT", cookie: userCookie, body: { enabled: true } });
  const declined = await api(baseUrl, "/api/screen-share/requests", {
    method: "POST", cookie: adminCookie, body: { userId, clientId: adminClient }
  });
  const declinedPath = `/api/screen-share/requests/${declined.data.id}`;
  await api(baseUrl, `${declinedPath}/close`, { method: "POST", cookie: userCookie, body: { clientId: userClient } });
  assert.equal((await api(baseUrl, `${declinedPath}?clientId=${adminClient}`, { cookie: adminCookie })).data.reason, "declined");
  const secondAdmin = await api(baseUrl, "/api/auth/login", {
    method: "POST", body: { email: "admin@example.com", password: "AdminPassword123!" }
  });
  const abandoned = await api(baseUrl, "/api/screen-share/requests", {
    method: "POST", cookie: secondAdmin.cookie, body: { userId, clientId: otherClient }
  });
  assert.equal(abandoned.status, 201);
  const abandonedPath = `/api/screen-share/requests/${abandoned.data.id}`;
  assert.equal((await api(baseUrl, `${abandonedPath}/accept`, {
    method: "POST", cookie: userCookie, body: { clientId: userClient, offer: "v=0\r\nsender" }
  })).status, 200);
  await api(baseUrl, "/api/auth/logout", { method: "POST", cookie: secondAdmin.cookie });
  const revokedShare = await api(baseUrl, `${abandonedPath}?clientId=${userClient}`, { cookie: userCookie });
  assert.equal(revokedShare.data.status, "closed");
  assert.equal(revokedShare.data.reason, "expired");

  const thirdAdmin = await api(baseUrl, "/api/auth/login", {
    method: "POST", body: { email: "admin@example.com", password: "AdminPassword123!" }
  });
  const abandonedPending = await api(baseUrl, "/api/screen-share/requests", {
    method: "POST", cookie: thirdAdmin.cookie, body: { userId, clientId: otherClient }
  });
  assert.equal(abandonedPending.status, 201);
  await api(baseUrl, "/api/auth/logout", { method: "POST", cookie: thirdAdmin.cookie });
  assert.equal((await api(baseUrl, "/api/screen-share/inbox", { cookie: userCookie })).data.request, null);
  assert.equal((await api(baseUrl, `/api/screen-share/requests/${abandonedPending.data.id}/accept`, {
    method: "POST", cookie: userCookie, body: { clientId: userClient, offer: "v=0\r\nsender" }
  })).status, 404);

  const defaultActivity = await api(baseUrl, "/api/activity/preference", { cookie: userCookie });
  assert.equal(defaultActivity.data.enabled, true);
  assert.equal((await api(baseUrl, "/api/admin/activity", { cookie: userCookie })).status, 403);
  const started = await api(baseUrl, "/api/playbacks", {
    method: "POST", cookie: userCookie,
    body: { mediaType: "tv", tmdbId: 456, seasonNumber: 2, episodeNumber: 4 }
  });
  assert.equal(started.status, 201);
  const playbackPath = `/api/activity/playbacks/${started.data.playbackId}`;
  assert.equal((await api(baseUrl, playbackPath, {
    method: "PUT", cookie: adminCookie,
    body: { title: "Másik fiók", season: 2, episode: 4, position: 100 }
  })).status, 404);
  assert.equal((await api(baseUrl, playbackPath, {
    method: "PUT", cookie: userCookie,
    body: { title: "Teszt sorozat", season: 2, episode: 4, position: null }
  })).status, 200);
  assert.equal((await api(baseUrl, "/api/activity/events", {
    method: "POST", cookie: userCookie, body: { kind: "search", detail: "teszt keresés" }
  })).status, 200);
  const activity = await api(baseUrl, "/api/admin/activity", { cookie: adminCookie });
  assert.equal(activity.data.active[0].title, "Teszt sorozat");
  assert.equal(activity.data.active[0].season, 2);
  assert.equal(activity.data.active[0].episode, 4);
  assert.equal(activity.data.active[0].position, null);
  assert.equal(activity.data.events[0].detail, "teszt keresés");
  const adminUserId = adminLogin.data.user.id;
  await api(baseUrl, "/api/activity/events", {
    method: "POST", cookie: adminCookie, body: { kind: "page", detail: "Admin esemény" }
  });
  await api(baseUrl, "/api/activity/events", {
    method: "POST", cookie: userCookie, body: { kind: "page", detail: "Felhasználói esemény" }
  });
  const adminPlayback = await api(baseUrl, "/api/playbacks", {
    method: "POST", cookie: adminCookie, body: { mediaType: "movie", tmdbId: 550 }
  });
  await api(baseUrl, `/api/activity/playbacks/${adminPlayback.data.playbackId}`, {
    method: "PUT", cookie: adminCookie,
    body: { title: "Admin film", season: null, episode: null, position: 42 }
  });
  const filteredActivity = await api(baseUrl, `/api/admin/activity?userId=${userId}`, { cookie: adminCookie });
  assert.deepEqual(filteredActivity.data.events.map((event) => event.detail), ["Felhasználói esemény", "teszt keresés"]);
  assert.deepEqual(filteredActivity.data.active.map((item) => item.title), ["Teszt sorozat"]);
  const olderActivity = await api(baseUrl,
    `/api/admin/activity?userId=${userId}&before=${filteredActivity.data.events[0].id}`, { cookie: adminCookie });
  assert.deepEqual(olderActivity.data.events.map((event) => event.detail), ["teszt keresés"]);
  const adminActivity = await api(baseUrl, `/api/admin/activity?userId=${adminUserId}`, { cookie: adminCookie });
  assert.deepEqual(adminActivity.data.events.map((event) => event.detail), ["Admin esemény"]);
  assert.deepEqual(adminActivity.data.active.map((item) => item.title), ["Admin film"]);
  assert.equal((await api(baseUrl, "/api/admin/activity?userId=invalid", { cookie: adminCookie })).status, 400);
  assert.equal((await api(baseUrl, `/api/admin/activity?userId=${userId}`, { cookie: userCookie })).status, 403);
  await api(baseUrl, "/api/activity/preference", {
    method: "PUT", cookie: adminCookie, body: { enabled: false }
  });
  assert.equal((await api(baseUrl, "/api/activity/preference", {
    method: "PUT", cookie: userCookie, body: { enabled: false }
  })).data.enabled, false);
  await api(baseUrl, "/api/activity/events", {
    method: "POST", cookie: userCookie, body: { kind: "search", detail: "nem menthető" }
  });
  await api(baseUrl, playbackPath, {
    method: "PUT", cookie: userCookie,
    body: { title: "Teszt sorozat", season: 2, episode: 4, position: 100 }
  });
  const disabledActivity = await api(baseUrl, "/api/admin/activity", { cookie: adminCookie });
  assert.equal(disabledActivity.data.events.length, 0);
  assert.equal(disabledActivity.data.active.length, 0);
  assert.equal((await api(baseUrl, "/api/activity/preference", { cookie: userCookie })).data.enabled, false);
  assert.equal((await api(baseUrl, "/api/activity/preference", {
    method: "PUT", cookie: userCookie, body: { enabled: true }
  })).data.enabled, true);
  await api(baseUrl, "/api/activity/events", {
    method: "POST", cookie: userCookie, body: { kind: "page", detail: "Nézet: movies" }
  });
  const resumedActivity = await api(baseUrl, "/api/admin/activity", { cookie: adminCookie });
  assert.deepEqual(resumedActivity.data.events.map((event) => event.detail), ["Nézet: movies"]);
  await api(baseUrl, playbackPath, {
    method: "PUT", cookie: userCookie,
    body: { title: "Teszt sorozat", season: 2, episode: 4, position: 100 }
  });
  const updatedActivity = await api(baseUrl, "/api/admin/activity", { cookie: adminCookie });
  assert.equal(updatedActivity.data.active[0].position, 100);
  await api(baseUrl, `/api/playbacks/${started.data.playbackId}`, { method: "DELETE", cookie: userCookie });
  const stoppedActivity = await api(baseUrl, "/api/admin/activity", { cookie: adminCookie });
  assert.equal(stoppedActivity.data.active.length, 0);
  assert.equal(stoppedActivity.data.events.length, 1);

  const adminUsers = await api(baseUrl, "/api/admin/users", { cookie: adminCookie });
  assert.equal(adminUsers.status, 200);
  const listedUser = adminUsers.data.users.find((user) => user.id === userId);
  assert.equal(listedUser.displayName, "Teszt Elek");
  assert.equal(listedUser.favoritesCount, 1);
  assert.equal(listedUser.reviewsCount, 1);

  const adminReviews = await api(baseUrl, "/api/admin/reviews", { cookie: adminCookie });
  assert.equal(adminReviews.status, 200);
  assert.equal(adminReviews.data.reviews.length, 1);
  assert.equal(adminReviews.data.reviews[0].author, "Teszt Elek");

  const logoutUser = await api(baseUrl, `/api/admin/users/${userId}/logout`, {
    method: "POST",
    cookie: adminCookie
  });
  assert.equal(logoutUser.status, 200);
  assert.ok(logoutUser.data.revoked >= 1);
  const afterLogout = await api(baseUrl, "/api/auth/me", { cookie: userCookie });
  assert.equal(afterLogout.data.user, null);

  const userLogin = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "user@example.com", password: "UserPassword123!" }
  });
  assert.equal(userLogin.status, 200);
  const newCookie = userLogin.cookie;
  const changed = await api(baseUrl, "/api/auth/change-password", {
    method: "POST",
    body: { currentPassword: "UserPassword123!", newPassword: "UserPassword456!" },
    cookie: newCookie
  });
  assert.equal(changed.status, 200);
  const oldPassword = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "user@example.com", password: "UserPassword123!" }
  });
  assert.equal(oldPassword.status, 401);
  const newPassword = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "user@example.com", password: "UserPassword456!" }
  });
  assert.equal(newPassword.status, 200);

  const selfDelete = await api(baseUrl, `/api/admin/users/${adminLogin.data.user.id}`, {
    method: "DELETE",
    cookie: adminCookie
  });
  assert.equal(selfDelete.status, 409);
  const deletedUser = await api(baseUrl, `/api/admin/users/${userId}`, {
    method: "DELETE",
    cookie: adminCookie
  });
  assert.equal(deletedUser.status, 200);
  const usersAfterDelete = await api(baseUrl, "/api/admin/users", { cookie: adminCookie });
  assert.equal(usersAfterDelete.data.users.some((user) => user.id === userId), false);
  const reviewsAfterDelete = await api(baseUrl, "/api/reviews/movie/550");
  assert.equal(reviewsAfterDelete.data.reviewCount, 0);
  const adminSelfLogout = await api(baseUrl, `/api/admin/users/${adminLogin.data.user.id}/logout`, {
    method: "POST",
    cookie: adminCookie
  });
  assert.equal(adminSelfLogout.status, 200);
});
