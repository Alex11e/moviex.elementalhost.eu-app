const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "recap.js"), "utf8");

function summarize(input) {
  const context = { window: {} };
  vm.runInNewContext(helper, context);
  return context.window.moviexRecap.summarize(input);
}

test("recap summarizes personal activity", () => {
  const result = summarize({
    history: [{ key: "movie:1", title: "Első film", mediaType: "movie", genres: ["Akció"] }],
    saved: [{ key: "tv:2", title: "Sorozat", mediaType: "tv", genres: ["Akció"] }],
    progress: [{ key: "movie:1", mediaType: "movie", positionSeconds: 3600 }]
  });
  assert.equal(result.historyCount, 1);
  assert.equal(result.savedCount, 1);
  assert.equal(result.progressCount, 1);
  assert.equal(result.movieCount, 1);
  assert.equal(result.tvCount, 1);
  assert.equal(result.watchedMinutes, 60);
  assert.equal(result.topGenre, "Akció");
  assert.equal(result.recentTitle, "Első film");
  assert.deepEqual(JSON.parse(JSON.stringify(result.genreBreakdown)), [
    { genre: "Akció", count: 2, share: 100 }
  ]);
});
