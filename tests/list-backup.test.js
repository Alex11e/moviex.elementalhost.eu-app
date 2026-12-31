const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "APP", "ui", "list-backup.js"), "utf8");

function loadBackup() {
  const context = { window: {}, URL };
  vm.runInNewContext(helper, context);
  return context.window.moviexListBackup;
}

test("list backup builds a normalized, deduplicated export payload", () => {
  const backup = loadBackup();
  const now = new Date("2026-12-28T10:20:30.000Z");
  const payload = backup.buildExport([
    {
      tmdbId: 603,
      mediaType: "movie",
      title: "  Mátrix  ",
      listStatus: "watched",
      year: "1999",
      genres: ["Sci-fi", 7],
      rating: "8.7",
      posterPath: "/matrix.jpg",
      posterUrl: "javascript:alert(1)"
    },
    { mediaType: "movie", tmdbId: 603, title: "Mátrix dupla" },
    { tmdbId: 0, mediaType: "movie", title: "Érvénytelen" },
    { tmdbId: 1399, mediaType: "tv", title: "Trónok harca", listStatus: "ismeretlen", posterPath: "http://unsafe.example/a.jpg" }
  ], now);
  assert.equal(payload.app, "MovieX");
  assert.equal(payload.version, 1);
  assert.equal(payload.exportedAt, "2026-12-28T10:20:30.000Z");
  assert.equal(payload.items.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(payload.items[0])), {
    key: "movie:603",
    tmdbId: 603,
    mediaType: "movie",
    type: "Film",
    title: "Mátrix",
    listStatus: "watched",
    year: "1999",
    genres: ["Sci-fi"],
    rating: "8.7",
    description: "",
    posterPath: "/matrix.jpg",
    backdropPath: ""
  });
  assert.equal(payload.items[1].listStatus, "want-to-watch");
  assert.equal(payload.items[1].posterPath, "");
});

test("list backup parses both MovieX exports and plain arrays", () => {
  const backup = loadBackup();
  const exported = backup.buildExport([
    { tmdbId: 603, mediaType: "movie", title: "Mátrix", listStatus: "watching", genres: ["Sci-fi"] }
  ]);
  const imported = backup.parseImport(JSON.stringify(exported));
  assert.equal(imported.length, 1);
  assert.equal(imported[0].key, "movie:603");
  assert.equal(imported[0].listStatus, "watching");
  const fromArray = backup.parseImport(JSON.stringify([
    { tmdbId: 1399, mediaType: "tv", title: "Trónok harca" },
    { tmdbId: 1399, mediaType: "tv", title: "Dupla" }
  ]));
  assert.equal(fromArray.length, 1);
  assert.equal(fromArray[0].type, "Sorozat");
});

test("list backup rejects invalid files with Hungarian error messages", () => {
  const backup = loadBackup();
  assert.throws(() => backup.parseImport("{"), /JSON/);
  assert.throws(() => backup.parseImport(JSON.stringify({ items: "no" })), /MovieX/);
  assert.throws(() => backup.parseImport(JSON.stringify({ items: [{ tmdbId: 1, mediaType: "book", title: "X" }] })), /importálható/);
});
