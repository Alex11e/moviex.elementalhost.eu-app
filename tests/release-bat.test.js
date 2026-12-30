const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("release batch calls npm commands without losing control", () => {
  const releaseBat = fs.readFileSync(
    path.join(__dirname, "..", "APP", "release.bat"),
    "utf8"
  );
  assert.match(releaseBat, /^where npm >nul 2>&1$/m);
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

test("release batch requires a clean branch that is not behind or diverged", () => {
  const releaseBat = fs.readFileSync(
    path.join(__dirname, "..", "APP", "release.bat"),
    "utf8"
  );
  assert.match(releaseBat, /working tree must be clean/i);
  assert.match(releaseBat, /git fetch --prune origin/);
  assert.match(releaseBat, /HEAD\.\.\.\@\{upstream\}/);
  assert.match(releaseBat, /counts -notmatch '\^\\d\+\\s\+0\$'/);
  assert.match(releaseBat, /local commits ahead of origin will be included/i);
  assert.match(releaseBat, /behind or diverged from origin/i);
  assert.match(releaseBat, /already exists.*never replaced/i);
  assert.doesNotMatch(releaseBat, /git tag -d/);
  assert.doesNotMatch(releaseBat, /git push --force/);
  assert.doesNotMatch(releaseBat, /git push --atomic origin ":refs\/tags/);
});

test("release batch commits only version files and pushes branch and tag atomically", () => {
  const releaseBat = fs.readFileSync(
    path.join(__dirname, "..", "APP", "release.bat"),
    "utf8"
  );
  assert.match(
    releaseBat,
    /git add -- APP\/Cargo\.toml APP\/Cargo\.lock APP\/tauri\.conf\.json/
  );
  assert.doesNotMatch(releaseBat, /git add --all/);
  assert.match(releaseBat, /git push --atomic origin/);
});

test("existing release assets can be rebuilt without moving the tag", () => {
  const releaseBat = fs.readFileSync(
    path.join(__dirname, "..", "APP", "release.bat"),
    "utf8"
  );
  assert.match(releaseBat, /--rebuild-assets/);
  assert.match(releaseBat, /gh release view "%MOVIEX_TAG%"/);
  assert.match(
    releaseBat,
    /gh workflow run release\.yml .*--ref main --field release_tag=%MOVIEX_TAG%/
  );
  assert.match(releaseBat, /keep tag %MOVIEX_TAG% unchanged/i);
  assert.match(releaseBat, /matching names will be replaced/i);
});

test("Android-only release checks out the requested release tag", () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, "..", ".github", "workflows", "release.yml"),
    "utf8"
  );
  assert.match(
    workflow,
    /description: Build only the Android TV-compatible APK/
  );
  const androidJob = workflow.slice(workflow.indexOf("  release-android:"));
  assert.match(androidJob, /ref: \$\{\{ env\.RELEASE_TAG \}\}/);
  assert.doesNotMatch(androidJob, /github\.sha/);
  assert.match(workflow, /name: Build and publish Android APK/);
});

test("macOS architectures build sequentially in one Intel runner job", () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, "..", ".github", "workflows", "release.yml"),
    "utf8"
  );
  const desktopJob = workflow.slice(
    workflow.indexOf("  release-desktop:"),
    workflow.indexOf("  release-android:")
  );
  assert.equal(
    (desktopJob.match(/platform: macos-15-intel/g) || []).length,
    1
  );
  assert.match(
    desktopJob,
    /platform: macos-15-intel\s+architecture: "arm64 \+ x86_64"/
  );
  assert.match(
    desktopJob,
    /name: Build and publish Apple Silicon macOS installer[\s\S]*?args: "--target aarch64-apple-darwin --bundles dmg"/
  );
  assert.match(
    desktopJob,
    /name: Build and publish Intel macOS installer[\s\S]*?args: "--target x86_64-apple-darwin --bundles dmg"/
  );
  assert.doesNotMatch(desktopJob, /platform: macos-15(?:\s|$)/);
});
