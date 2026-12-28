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

async function waitFor(predicate, message, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(message);
}

async function waitForServer(url, child) {
  let output = "";
  child.stderr?.on("data", (chunk) => { output += chunk.toString(); });
  child.stdout?.on("data", (chunk) => { output += chunk.toString(); });
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) {
      throw new Error(`Email test server exited with ${child.exitCode}.\n${output}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Email test server did not start.\n${output}`);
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

function startFakeSmtp() {
  return new Promise((resolve, reject) => {
    const messages = [];
    const server = net.createServer((socket) => {
      socket.setEncoding("utf8");
      let buffer = "";
      let mode = "command";
      let dataLines = [];
      let authStep = "";
      let transaction = { from: "", to: [] };

      const reply = (line) => socket.write(`${line}\r\n`);
      const resetTransaction = () => {
        transaction = { from: "", to: [] };
      };
      const handleLine = (line) => {
        if (mode === "data") {
          if (line === ".") {
            messages.push({
              from: transaction.from,
              to: [...transaction.to],
              raw: dataLines.join("\r\n")
            });
            mode = "command";
            dataLines = [];
            resetTransaction();
            reply("250 2.0.0 OK queued");
            return;
          }
          dataLines.push(line);
          return;
        }
        if (authStep === "username") {
          authStep = "password";
          reply("334 UGFzc3dvcmQ6");
          return;
        }
        if (authStep === "password" || authStep === "plain") {
          authStep = "";
          reply("235 2.7.0 Authentication successful");
          return;
        }
        if (/^EHLO\b/i.test(line)) {
          socket.write("250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 10485760\r\n");
          return;
        }
        if (/^HELO\b/i.test(line)) {
          reply("250 localhost");
          return;
        }
        if (/^AUTH\s+PLAIN(?:\s+.*)?$/i.test(line)) {
          if (/^AUTH\s+PLAIN\s+\S+/i.test(line)) reply("235 2.7.0 Authentication successful");
          else {
            authStep = "plain";
            reply("334 ");
          }
          return;
        }
        if (/^AUTH\s+LOGIN(?:\s+.*)?$/i.test(line)) {
          if (/^AUTH\s+LOGIN\s+\S+/i.test(line)) {
            authStep = "password";
            reply("334 UGFzc3dvcmQ6");
          } else {
            authStep = "username";
            reply("334 VXNlcm5hbWU6");
          }
          return;
        }
        if (/^MAIL\s+FROM:/i.test(line)) {
          const match = line.match(/<([^>]*)>/);
          transaction.from = match ? match[1] : "";
          transaction.to = [];
          reply("250 2.1.0 OK");
          return;
        }
        if (/^RCPT\s+TO:/i.test(line)) {
          const match = line.match(/<([^>]*)>/);
          if (match) transaction.to.push(match[1].toLowerCase());
          reply("250 2.1.5 OK");
          return;
        }
        if (/^DATA\b/i.test(line)) {
          mode = "data";
          dataLines = [];
          reply("354 End data with <CR><LF>.<CR><LF>");
          return;
        }
        if (/^RSET\b/i.test(line)) {
          resetTransaction();
          reply("250 OK");
          return;
        }
        if (/^NOOP\b/i.test(line)) {
          reply("250 OK");
          return;
        }
        if (/^QUIT\b/i.test(line)) {
          reply("221 2.0.0 Bye");
          socket.end();
          return;
        }
        reply("250 OK");
      };

      socket.on("data", (chunk) => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf("\r\n")) !== -1) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          handleLine(line);
        }
      });
      socket.on("error", () => {});
      reply("220 localhost ESMTP MovieX test");
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        messages,
        close: () => new Promise((done) => server.close(() => done()))
      });
    });
  });
}

async function startApp(t, envOverrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "moviex-email-"));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    DB_DRIVER: "sqlite",
    DATABASE_PATH: path.join(directory, "moviex.sqlite"),
    HOST: "127.0.0.1",
    PORT: String(port),
    PUBLIC_BASE_URL: baseUrl,
    TURNSTILE_REQUIRED: "false",
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_PASSWORD: "AdminPassword123!",
    SMTP_HOST: "",
    SMTP_PORT: "587",
    SMTP_SECURE: "false",
    SMTP_USER: "",
    SMTP_PASS: "",
    SMTP_FROM: "",
    SMTP_FROM_NAME: "MovieX",
    ...envOverrides
  };
  const child = childProcess.spawn(process.execPath, [path.join(root, "server.js")], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(async () => {
    child.kill();
    await new Promise((resolve) => setTimeout(resolve, 120));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await waitForServer(`${baseUrl}/api/health`, child);
  return { baseUrl };
}

test("SMTP delivery, opt-out, admin email center, audit log and password-reset actions work together", async (t) => {
  const smtp = await startFakeSmtp();
  t.after(() => smtp.close());
  const { baseUrl } = await startApp(t, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: "false",
    SMTP_USER: "mailer@example.com",
    SMTP_PASS: "smtp-secret-password",
    SMTP_FROM: "noreply@example.com",
    SMTP_FROM_NAME: "MovieX Teszt"
  });

  const userOne = await api(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: "optedout@example.com", password: "UserPassword123!" }
  });
  assert.equal(userOne.status, 201);
  assert.equal(userOne.data.user.emailNotifications, true);
  await waitFor(
    () => smtp.messages.some((message) => message.to.includes("optedout@example.com")),
    "Welcome email was not sent to the first user."
  );
  const welcome = smtp.messages.find((message) => message.to.includes("optedout@example.com"));
  assert.match(welcome.raw, /MOVIEX/);
  assert.match(welcome.raw, /noreply@example\.com/);

  const userTwo = await api(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: "subscriber@example.com", password: "UserPassword123!" }
  });
  assert.equal(userTwo.status, 201);
  await waitFor(
    () => smtp.messages.some((message) => message.to.includes("subscriber@example.com")),
    "Welcome email was not sent to the second user."
  );

  const optedOut = await api(baseUrl, "/api/auth/me", {
    method: "PATCH",
    body: { emailNotifications: false },
    cookie: userOne.cookie
  });
  assert.equal(optedOut.status, 200);
  assert.equal(optedOut.data.user.emailNotifications, false);

  const renamed = await api(baseUrl, "/api/auth/me", {
    method: "PATCH",
    body: { displayName: "Leiratkozott Felhasználó" },
    cookie: userOne.cookie
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.user.displayName, "Leiratkozott Felhasználó");
  assert.equal(renamed.data.user.emailNotifications, false);

  const invalidSetting = await api(baseUrl, "/api/auth/me", {
    method: "PATCH",
    body: { emailNotifications: "nem" },
    cookie: userTwo.cookie
  });
  assert.equal(invalidSetting.status, 400);
  assert.equal(invalidSetting.data.code, "invalid_email_notifications");

  const adminLogin = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "admin@example.com", password: "AdminPassword123!" }
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.cookie;

  const emailCenter = await api(baseUrl, "/api/admin/email", { cookie: adminCookie });
  assert.equal(emailCenter.status, 200);
  assert.equal(emailCenter.data.smtp.configured, true);
  assert.equal(emailCenter.data.smtp.host, "127.0.0.1");
  assert.equal(emailCenter.data.smtp.port, smtp.port);
  assert.equal(emailCenter.data.smtp.from, "noreply@example.com");
  assert.equal(emailCenter.data.smtp.fromName, "MovieX Teszt");
  assert.equal(emailCenter.data.stats.sent, 2);
  assert.equal(emailCenter.data.stats.failed, 0);
  assert.equal(emailCenter.data.stats.subscribers, 2);
  assert.equal(emailCenter.data.stats.unsubscribed, 1);
  assert.equal(emailCenter.data.log.filter((entry) => entry.kind === "welcome" && entry.status === "sent").length, 2);

  const listedUsers = await api(baseUrl, "/api/admin/users", { cookie: adminCookie });
  assert.equal(listedUsers.status, 200);
  const listedOne = listedUsers.data.users.find((user) => user.id === userOne.data.user.id);
  const listedTwo = listedUsers.data.users.find((user) => user.id === userTwo.data.user.id);
  assert.equal(listedOne.emailNotifications, false);
  assert.equal(listedOne.activeSessions, 1);
  assert.equal(listedTwo.emailNotifications, true);
  assert.equal(listedTwo.activeSessions, 1);

  const testEmail = await api(baseUrl, "/api/admin/email/test", {
    method: "POST",
    body: { to: "test-recipient@example.com" },
    cookie: adminCookie
  });
  assert.equal(testEmail.status, 200);
  assert.equal(testEmail.data.to, "test-recipient@example.com");
  await waitFor(
    () => smtp.messages.some((message) => message.to.includes("test-recipient@example.com")),
    "Test email was not delivered."
  );
  const testMessage = smtp.messages.find((message) => message.to.includes("test-recipient@example.com"));
  assert.match(testMessage.raw, /MOVIEX/);

  const invalidBroadcast = await api(baseUrl, "/api/admin/email/broadcast", {
    method: "POST",
    body: { subject: "x", message: "short", audience: "all" },
    cookie: adminCookie
  });
  assert.equal(invalidBroadcast.status, 400);
  assert.equal(invalidBroadcast.data.code, "invalid_subject");

  const optedOutMessagesBefore = smtp.messages.filter((message) => message.to.includes("optedout@example.com")).length;
  const broadcast = await api(baseUrl, "/api/admin/email/broadcast", {
    method: "POST",
    body: {
      subject: "MovieX újdonságok",
      message: "Új funkciók érkeztek a MovieX-re.\n\nNézd meg a frissített oldalt!",
      audience: "all"
    },
    cookie: adminCookie
  });
  assert.equal(broadcast.status, 200);
  assert.equal(broadcast.data.audience, "all");
  assert.equal(broadcast.data.total, 2);
  assert.equal(broadcast.data.sent, 2);
  assert.equal(broadcast.data.failed, 0);
  assert.equal(broadcast.data.skippedUnsubscribed, 1);
  await waitFor(
    () => smtp.messages.some((message) => message.to.includes("subscriber@example.com") && message.raw.includes("MOVIEX")) &&
      smtp.messages.filter((message) => message.to.includes("subscriber@example.com")).length >= 2 &&
      smtp.messages.filter((message) => message.to.includes("admin@example.com")).length >= 1,
    "Broadcast emails were not delivered to opted-in recipients."
  );
  const optedOutMessagesAfter = smtp.messages.filter((message) => message.to.includes("optedout@example.com")).length;
  assert.equal(optedOutMessagesAfter, optedOutMessagesBefore);

  const afterBroadcast = await api(baseUrl, "/api/admin/email", { cookie: adminCookie });
  assert.equal(afterBroadcast.status, 200);
  const broadcastLogs = afterBroadcast.data.log.filter((entry) => entry.kind === "broadcast" && entry.status === "sent");
  assert.equal(broadcastLogs.length, 2);
  assert.ok(broadcastLogs.every((entry) => entry.subject === "MovieX újdonságok"));
  assert.equal(afterBroadcast.data.log.some((entry) => entry.kind === "admin_test" && entry.status === "sent"), true);

  const resetEmail = await api(baseUrl, `/api/admin/users/${userOne.data.user.id}/send-password-reset`, {
    method: "POST",
    cookie: adminCookie
  });
  assert.equal(resetEmail.status, 200);
  await waitFor(
    () => smtp.messages.some((message) => message.to.includes("optedout@example.com") && /passwordReset/i.test(message.raw)),
    "Admin password-reset email was not delivered."
  );
  const resetMessage = smtp.messages.find((message) => message.to.includes("optedout@example.com") && /passwordReset/i.test(message.raw));
  assert.match(resetMessage.raw, /MOVIEX/);

  const promoted = await api(baseUrl, `/api/admin/users/${userTwo.data.user.id}/role`, {
    method: "PATCH",
    body: { role: "admin" },
    cookie: adminCookie
  });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.data.user.role, "admin");
  assert.equal(promoted.data.user.emailNotifications, true);

  const loggedOut = await api(baseUrl, `/api/admin/users/${userTwo.data.user.id}/logout`, {
    method: "POST",
    cookie: adminCookie
  });
  assert.equal(loggedOut.status, 200);
  assert.ok(loggedOut.data.revoked >= 1);

  const deleted = await api(baseUrl, `/api/admin/users/${userOne.data.user.id}`, {
    method: "DELETE",
    cookie: adminCookie
  });
  assert.equal(deleted.status, 200);

  const audit = await api(baseUrl, "/api/admin/audit?limit=20", { cookie: adminCookie });
  assert.equal(audit.status, 200);
  const actions = audit.data.entries.map((entry) => entry.action);
  for (const action of ["email.test", "email.broadcast", "user.password_reset_email", "user.role", "user.logout", "user.delete"]) {
    assert.ok(actions.includes(action), `Missing audit action ${action}`);
  }
  assert.ok(audit.data.entries.every((entry) => entry.actorEmail === "admin@example.com"));

  const stats = await api(baseUrl, "/api/admin/stats", { cookie: adminCookie });
  assert.equal(stats.status, 200);
  assert.ok(stats.data.totalUsers >= 2);
  assert.ok(stats.data.activeSessions >= 1);
  assert.ok(stats.data.totalEmails >= 5);
  assert.equal(stats.data.failedEmails, 0);

  const overview = await api(baseUrl, "/api/admin/overview", { cookie: adminCookie });
  assert.equal(overview.status, 200);
  assert.equal(typeof overview.data.sharedLists, "number");
});

test("admin email center reports unconfigured SMTP, skips reset mail, and rejects email actions cleanly", async (t) => {
  const { baseUrl } = await startApp(t);

  const registered = await api(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: "solo@example.com", password: "UserPassword123!" }
  });
  assert.equal(registered.status, 201);
  const userId = registered.data.user.id;

  const adminLogin = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "admin@example.com", password: "AdminPassword123!" }
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.cookie;

  const emailCenter = await waitFor(async () => {
    const result = await api(baseUrl, "/api/admin/email", { cookie: adminCookie });
    return result.data.log.some((entry) => entry.kind === "welcome" && entry.status === "skipped") ? result : null;
  }, "Skipped welcome email was not logged.");
  assert.equal(emailCenter.status, 200);
  assert.equal(emailCenter.data.smtp.configured, false);
  assert.equal(emailCenter.data.smtp.host, "");
  assert.equal(emailCenter.data.smtp.port, null);
  assert.equal(emailCenter.data.stats.sent, 0);
  assert.equal(emailCenter.data.stats.skipped, 1);
  assert.equal(emailCenter.data.log[0].error, "SMTP nincs beállítva");

  const testEmail = await api(baseUrl, "/api/admin/email/test", {
    method: "POST",
    body: {},
    cookie: adminCookie
  });
  assert.equal(testEmail.status, 503);
  assert.equal(testEmail.data.code, "smtp_not_configured");

  const broadcast = await api(baseUrl, "/api/admin/email/broadcast", {
    method: "POST",
    body: { subject: "Teszt hírlevél", message: "Ez egy érvényes hosszúságú üzenet.", audience: "all" },
    cookie: adminCookie
  });
  assert.equal(broadcast.status, 503);
  assert.equal(broadcast.data.code, "smtp_not_configured");

  const resetEmail = await api(baseUrl, `/api/admin/users/${userId}/send-password-reset`, {
    method: "POST",
    cookie: adminCookie
  });
  assert.equal(resetEmail.status, 503);
  assert.equal(resetEmail.data.code, "smtp_not_configured");

  const publicReset = await api(baseUrl, "/api/auth/password-reset/request", {
    method: "POST",
    body: { email: "solo@example.com" }
  });
  assert.equal(publicReset.status, 200);
  assert.equal(publicReset.data.ok, true);

  const withSkippedReset = await waitFor(async () => {
    const result = await api(baseUrl, "/api/admin/email", { cookie: adminCookie });
    return result.data.log.some((entry) => entry.kind === "password_reset" && entry.status === "skipped") ? result : null;
  }, "Skipped password-reset email was not logged.");
  assert.equal(withSkippedReset.data.stats.skipped, 2);
});
