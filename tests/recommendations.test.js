const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "recommendations.js"), "utf8");

function loadHelper() {
  const context = { window: {} };
  vm.runInNewContext(helper, context);
  return context.window.moviexRecommendations;
}

test("match percentage rewards favorite genres and parses localized ratings", () => {
  const recommendations = loadHelper();
  const film = { genres: ["Akció", "Sci-fi"], rating: "8" };
  assert.equal(recommendations.calculateMatchPercentage(film), 84);

  const preferences = recommendations.buildGenrePreferences({
    saved: [{ genres: ["Akció"] }],
    history: [{ genres: ["Dráma"] }],
    progress: []
  });
  assert.equal(preferences.get("akció"), 2);
  assert.equal(preferences.get("dráma"), 1);
  assert.equal(recommendations.calculateMatchPercentage(film, preferences), 90);
  assert.equal(recommendations.calculateMatchPercentage({ genres: ["Akció"], rating: "8,5" }, preferences), 96);
  assert.equal(recommendations.calculateMatchPercentage({ genres: [], rating: "-" }, preferences), 60);
});

test("explicit favorite genres seed and boost the taste profile", () => {
  const recommendations = loadHelper();
  const preferences = recommendations.buildGenrePreferences({
    favoriteGenres: ["Sci-fi", "Akció", "sci-fi", "  ", null]
  });
  assert.equal(preferences.get("sci-fi"), 3);
  assert.equal(preferences.get("akció"), 3);
  const film = { genres: ["Sci-fi", "Dráma"], rating: "7" };
  assert.equal(recommendations.calculateMatchPercentage(film, preferences), 88);
  const empty = recommendations.buildGenrePreferences({ favoriteGenres: "invalid" });
  assert.equal(empty.size, 0);
});

test("similar titles are unique, genre-based and sorted by relevance", () => {
  const recommendations = loadHelper();
  const film = { key: "movie:1", mediaType: "movie", genres: ["Akció", "Sci-fi"], rating: "8" };
  const catalog = [
    film,
    { key: "movie:2", mediaType: "movie", genres: ["Akció", "Sci-fi"], rating: "7.5" },
    { key: "tv:3", mediaType: "tv", genres: ["Akció", "Dráma"], rating: "9" },
    { key: "movie:4", mediaType: "movie", genres: ["Vígjáték"], rating: "9.5" },
    null,
    { key: "movie:2", mediaType: "movie", genres: ["Akció"], rating: "10" }
  ];
  const similar = recommendations.getSimilarTitles(film, catalog, 2);
  assert.deepEqual(Array.from(similar, (item) => item.key), ["movie:2", "tv:3"]);
  assert.equal(recommendations.getSimilarTitles(film, []).length, 0);
});

test("daily pick is deterministic for a date key and handles empty pools", () => {
  const recommendations = loadHelper();
  const items = [{ key: "movie:1" }, { key: "movie:2" }, { key: "movie:3" }];
  const first = recommendations.pickDailyTitle(items, "2026-12-29");
  const second = recommendations.pickDailyTitle(items, "2026-12-29");
  assert.equal(first, second);
  assert.ok(items.includes(first));
  assert.equal(recommendations.pickDailyTitle([], "2026-12-29"), null);
  assert.equal(recommendations.pickDailyTitle(null, "2026-12-29"), null);
});

test("mood presets require a matching genre and minimum rating", () => {
  const recommendations = loadHelper();
  assert.equal(recommendations.moods.length, 6);
  assert.equal(recommendations.matchesMood({ genres: ["Thriller"], rating: "7.2" }, "thrilling"), true);
  assert.equal(recommendations.matchesMood({ genres: ["Thriller"], rating: "5.2" }, "thrilling"), false);
  assert.equal(recommendations.matchesMood({ genres: ["Vígjáték"], rating: "5,5" }, "funny"), true);
  assert.equal(recommendations.matchesMood({ genres: ["Akció"], rating: "9" }, "thrilling"), false);
  assert.equal(recommendations.matchesMood({ genres: ["Dráma"], rating: "8" }, "thoughtful"), true);
  assert.equal(recommendations.matchesMood({ genres: [], rating: "10" }, "unknown"), true);
  assert.equal(recommendations.getMood("unknown"), null);
});
