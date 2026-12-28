const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("profile actions include link copy and settings reset", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(html, /data-profile-action="copy-link"/);
  assert.match(html, /data-profile-action="reset-settings"/);
  assert.match(app, /navigator\.clipboard\.writeText\(location\.href\)/);
  assert.match(app, /reduceMotion:\s*true/);
  assert.match(app, /profileAction === "reset-settings"/);
});
