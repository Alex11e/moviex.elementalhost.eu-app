const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("release batch calls npm commands without losing control", () => {
  const releaseBat = fs.readFileSync(
    path.join(__dirname, "..", "APP", "release.bat"),
    "utf8"
  );
  assert.match(releaseBat, /call npm --prefix \.\. ci/);
  assert.match(releaseBat, /call npm --prefix \.\. run build/);
  assert.match(releaseBat, /call npm --prefix \.\. test/);
  assert.doesNotMatch(releaseBat, /^\s*npm --prefix \.\./m);
});

test("release workflow installs npm dependencies before tests", () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, "..", ".github", "workflows", "release.yml"),
    "utf8"
  );
  const installIndex = workflow.indexOf("npm ci");
  const testIndex = workflow.indexOf("npm test");
  assert.notEqual(installIndex, -1);
  assert.ok(testIndex > installIndex);
});

test("release batch replaces existing local and remote tags", () => {
  const releaseBat = fs.readFileSync(
    path.join(__dirname, "..", "APP", "release.bat"),
    "utf8"
  );
  assert.match(releaseBat, /git tag -d "%MOVIEX_TAG%"/);
  assert.match(releaseBat, /git push --force origin ":refs\/tags\/%MOVIEX_TAG%"/);
});
