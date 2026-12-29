const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "library.js"), "utf8");

function loadHelper() {
  const context = { window: {} };
  vm.runInNewContext(helper, context);
  return context.window.moviexLibrary;
}

test("watchlist status counts and completion percentage summarize saved titles", () => {
  const library = loadHelper();
  const items = [
    { key: "movie:1", listStatus: "watched" },
    { key: "movie:2", listStatus: "watched" },
    { key: "tv:3", listStatus: "watching" },
    { key: "movie:4" },
    { key: "tv:5", listStatus: "unknown-status" },
    null,
    { key: "movie:6", listStatus: "want-to-watch" }
  ];
  const counts = library.getStatusCounts(items);
  assert.deepEqual({ ...counts }, { total: 6, wantToWatch: 3, watching: 1, watched: 2 });
  assert.equal(library.getCompletionPercent(counts), 33);
  assert.equal(library.getCompletionPercent({ total: 0, watched: 4 }), 0);
  assert.equal(library.getCompletionPercent({ total: 4, watched: 9 }), 100);
  assert.equal(library.getCompletionPercent(null), 0);
});

test("watched titles and taste anchor respect limits and fall back safely", () => {
  const library = loadHelper();
  const items = [
    { key: "movie:1", listStatus: "want-to-watch", genres: ["Dráma"] },
    { key: "movie:2", listStatus: "watched" },
    { key: "tv:3", listStatus: "watched" },
    { key: "tv:4", listStatus: "watching" }
  ];
  assert.deepEqual(
    Array.from(library.getWatchedTitles(items), (item) => item.key),
    ["movie:2", "tv:3"]
  );
  assert.deepEqual(
    Array.from(library.getWatchedTitles(items, 1), (item) => item.key),
    ["movie:2"]
  );
  assert.deepEqual(Array.from(library.getWatchedTitles(null)), []);

  const anchor = library.pickTasteAnchor(
    [{ key: "a", genres: [] }, { key: "b", genres: ["Akció"] }],
    [{ key: "c", genres: ["Dráma"] }]
  );
  assert.equal(anchor.key, "b");
  assert.equal(library.pickTasteAnchor([], [{ key: "c", genres: ["Dráma"] }]).key, "c");
  assert.equal(library.pickTasteAnchor([{ key: "x" }], [{ key: "y", genres: [] }]), null);
  assert.equal(library.pickTasteAnchor(null, null), null);
});
