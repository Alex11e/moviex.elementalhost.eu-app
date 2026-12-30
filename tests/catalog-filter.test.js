const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "catalog-filter.js"), "utf8");

function loadFilterHelper() {
  const context = { window: {}, URLSearchParams };
  vm.runInNewContext(helper, context);
  return context.window.moviexCatalogFilter;
}

function matchesYear(year, filter) {
  return loadFilterHelper().matchesYear(year, filter);
}

test("catalog year filter supports exact years and eras", () => {
  assert.equal(matchesYear("2026", "2026"), true);
  assert.equal(matchesYear("2025", "2026"), false);
  assert.equal(matchesYear("2015", "2010s"), true);
  assert.equal(matchesYear("1999", "classic"), true);
  assert.equal(matchesYear("", "2026"), false);
});

test("filter links serialize and restore active discovery state", () => {
  const helper = loadFilterHelper();
  const query = helper.buildFilterQuery({
    view: "discover",
    genre: "Sci-fi",
    mood: "thrilling",
    query: "Dűne",
    type: "movie",
    rating: "7",
    year: "2020s",
    sort: "match",
    watchlist: "all",
    provider: "8"
  });
  const params = new URLSearchParams(query);
  assert.equal(params.get("genre"), "Sci-fi");
  assert.equal(params.get("mood"), "thrilling");
  assert.equal(params.get("q"), "Dűne");
  assert.equal(params.get("type"), "movie");
  assert.equal(params.get("rating"), "7");
  assert.equal(params.get("year"), "2020s");
  assert.equal(params.get("sort"), "match");
  assert.equal(params.get("provider"), "8");
  assert.equal(params.has("view"), false);
  assert.equal(params.has("list"), false);
  assert.deepEqual({ ...helper.parseFilterQuery(`?${query}`) }, {
    view: "discover",
    genre: "Sci-fi",
    mood: "thrilling",
    query: "Dűne",
    type: "movie",
    rating: "7",
    year: "2020s",
    sort: "match",
    watchlist: "all",
    provider: "8"
  });
  assert.equal(helper.parseFilterQuery("?sharedList=abc&watch=tv"), null);
  const fallback = helper.parseFilterQuery("?view=unknown&mood=bad&rating=99&year=bad&sort=bad&type=bad&list=bad");
  assert.equal(fallback.view, "discover");
  assert.equal(fallback.mood, "all");
  assert.equal(fallback.rating, "0");
  assert.equal(fallback.year, "all");
  assert.equal(fallback.sort, "recent");
  assert.equal(fallback.type, "all");
  assert.equal(fallback.watchlist, "all");
  assert.equal(fallback.provider, "");
  assert.equal(helper.normalizeFilters({ provider: "12;drop" }).provider, "");
  assert.equal(helper.parseFilterQuery("?provider=8").provider, "8");
  assert.equal(helper.buildFilterQuery({}), "");
});
