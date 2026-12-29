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

async function api(baseUrl, pathname, { method = "GET", body, cookie } = {}) {
  const headers = {};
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
