const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "catalog-filter.js"), "utf8");

function matchesYear(year, filter) {
  const context = { window: {} };
  vm.runInNewContext(helper, context);
  return context.window.moviexCatalogFilter.matchesYear(year, filter);
}

test("catalog year filter supports exact years and eras", () => {
  assert.equal(matchesYear("2026", "2026"), true);
  assert.equal(matchesYear("2025", "2026"), false);
  assert.equal(matchesYear("2015", "2010s"), true);
  assert.equal(matchesYear("1999", "classic"), true);
  assert.equal(matchesYear("", "2026"), false);
});
