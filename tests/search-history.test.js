const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "search-history.js"), "utf8");

function createHistory() {
  const store = new Map();
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
  const context = { window: {}, localStorage };
  vm.runInNewContext(helper, context);
  return { api: context.window.moviexSearchHistory, store };
}

test("search history normalizes whitespace and trims terms", () => {
  const { api } = createHistory();
  assert.equal(api.normalizeTerm("  Dűne   rész  "), "Dűne rész");
  assert.equal(api.normalizeTerm(null), "");
  assert.equal(api.normalizeTerm(42), "");
});

test("search history remembers unique terms newest first and respects the limit", () => {
  const { api } = createHistory();
  api.remember("Dűne");
  api.remember("Interstellar");
  api.remember("  dűne ");
  const terms = api.load();
  assert.deepEqual(Array.from(terms), Array.from(["dűne", "Interstellar"]));
  for (let index = 0; index < api.MAX_ITEMS + 5; index++) {
    api.remember(`Keresés ${index}`);
  }
  const capped = api.load();
  assert.equal(capped.length, api.MAX_ITEMS);
  assert.equal(capped[0], `Keresés ${api.MAX_ITEMS + 4}`);
  assert.equal(capped.at(-1), "Keresés 5");
});

test("search history ignores blank terms and clears stored values", () => {
  const { api, store } = createHistory();
  api.remember("   ");
  assert.equal(api.load().length, 0);
  api.remember("Dűne");
  api.remember("Alien");
  api.clear();
  assert.equal(api.load().length, 0);
  assert.equal(store.has("moviex-search-history"), false);
});

test("search history survives malformed storage and cleans mixed arrays directly", () => {
  const { api, store } = createHistory();
  store.set("moviex-search-history", "{not json");
  assert.deepEqual(Array.from(api.load()), []);
  store.set("moviex-search-history", JSON.stringify(["Alien", "  ", "alien", 42, null, "Dűne"]));
  assert.deepEqual(Array.from(api.load()), ["Alien", "Dűne"]);
  const trimmed = api.addTerm(["Első", "Második", "Harmadik"], "Első", 2);
  assert.deepEqual(Array.from(trimmed), ["Első", "Második"]);
});
