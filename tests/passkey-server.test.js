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
  let stderr = "";
  let stdout = "";
  child.stderr?.on("data", (chunk) => { stderr += chunk.toString(); });
  child.stdout?.on("data", (chunk) => { stdout += chunk.toString(); });
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) {
      throw new Error(
        `Passkey test server exited with ${child.exitCode}.\n${stderr}${stdout}`
      );
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Passkey test server did not start.");
}

test("passkey login options and registration auth are exposed", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "moviex-passkey-"));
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
      TURNSTILE_REQUIRED: "false"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  t.after(async () => {
    child.kill();
    await new Promise((resolve) => setTimeout(resolve, 100));
    fs.rmSync(directory, { recursive: true, force: true });
  });

  await waitForServer(`${baseUrl}/api/health`, child);

  const loginResponse = await fetch(`${baseUrl}/api/auth/passkey/login-options`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.equal(typeof login.challengeId, "string");
  assert.equal(login.options.rpId, "127.0.0.1");
  assert.equal(typeof login.options.challenge, "string");

  const registerResponse = await fetch(`${baseUrl}/api/auth/passkey/register-options`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(registerResponse.status, 401);
});
