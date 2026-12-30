"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const createCatalogMergeTools = require("../js/catalog-merge");

function film(id, title, options = {}) {
  const mediaType = options.mediaType || "movie";
  return {
    key: `${mediaType}:${id}`, tmdbId: id, mediaType, title,
    year: options.year || "", isCustom: options.isCustom || false,
    posterPath: options.artwork ? "/poster.jpg" : "", backdropPath: ""
  };
}

test("planner recognizes release filenames and rejects weak or ambiguous matches", async () => {
  const tools = createCatalogMergeTools(async () => ({ results: [] }));
  const source = film(1, "Kozmosz.2021.1080p.WEB-DL");
  const target = film(2, "Kozmosz", { year: "2021", artwork: true });
  let result = await tools.planCatalogMerges([source, target]);
  assert.equal(result.plan.length, 1);
  assert.equal(result.plan[0].target.key, target.key);

  result = await tools.planCatalogMerges([
    film(13, "Kozmosz 2024.02.29"), film(14, "Kozmosz", { artwork: true })
  ]);
  assert.equal(result.plan.length, 1);

  result = await tools.planCatalogMerges([source, film(3, "Kozmosz", {
    year: "2020", artwork: true
  })]);
  assert.equal(result.plan.length, 0);

  result = await tools.planCatalogMerges([
    film(4, "A nagy kaland"), film(5, "Másik kaland", { artwork: true })
  ]);
  assert.equal(result.plan.length, 0);

  result = await tools.planCatalogMerges([
    film(9, "Másik / Kaland"), film(10, "Kaland", { artwork: true })
  ]);
  assert.equal(result.plan.length, 0);

  result = await tools.planCatalogMerges([
    film(11, "Kozmosz"), film(12, "Kozmosx", { artwork: true })
  ]);
  assert.equal(result.plan.length, 0);

  result = await tools.planCatalogMerges([
    film(15, "Nagy kaland (2021)", { isCustom: true }),
    film(16, "Nagy kaland", { mediaType: "tv", year: "2021", artwork: true })
  ]);
  assert.equal(result.plan.length, 0);

  result = await tools.planCatalogMerges([
    film(6, "Kozmosz"), film(7, "Kozmosz", { artwork: true }),
    film(8, "Kozmosz", { artwork: true })
  ]);
  assert.equal(result.plan.length, 0);
  assert.equal(result.skipped.length, 1);
});

test("planner uses cleaned title variants and exact image-less matches", async () => {
  const tools = createCatalogMergeTools(async () => ({ results: [] }));
  const cases = [
    ["Fingdal (eredeti)", "Fingdal"],
    ["Topi/Zoli katapultálj!! 2005.05.11", "Topi és Zoli katapultálj"],
    ["Michael Jackson The Verdict/Az ítélet", "Michael Jackson The Verdict"],
    ["Michael Jackson The Verdict/Az ítélet Teljes 1080p NF WEB-DL HuN-HungaryFilms",
      "Az ítélet"],
    ["Old Video 01 Soproni Károly őrnagy HF", "Soproni Károly őrnagy"],
    ["Reszkessetek betörők 1 Jó minőség a videámon: HungaryFilms", "Reszkessetek betörők"],
    ["Ne félj! - Magyar kisfilm HungaryFilms", "Ne félj!"]
  ];

  for (const [index, [sourceTitle, targetTitle]] of cases.entries()) {
    const source = film(100 + index, sourceTitle, { isCustom: true });
    const target = film(200 + index, targetTitle);
    const result = await tools.planCatalogMerges([source, target]);
    assert.equal(result.plan.length, 1, `${sourceTitle} -> ${targetTitle}`);
    assert.equal(result.plan[0].target.key, target.key);
  }
});

test("planner prefers the primary side of slash titles and resolves nearby release years", async () => {
  const tools = createCatalogMergeTools(async () => ({ results: [] }));
  const slashResult = await tools.planCatalogMerges([
    film(90, "Michael Jackson The Verdict/Az ítélet Teljes 1080p NF WEB-DL", { isCustom: true }),
    film(91, "Az ítélet", { artwork: true }),
    film(92, "Michael Jackson The Verdict", { artwork: true })
  ]);
  assert.equal(slashResult.plan.length, 1);
  assert.equal(slashResult.plan[0].target.key, "movie:92");

  const grinchResult = await tools.planCatalogMerges([
    film(93, "A grincs TELJES FILM MAGYARUL 2019 HungaryFilms", { isCustom: true }),
    film(94, "A Grincs", { year: "2018", artwork: true }),
    film(95, "A Grincs", { year: "2020", artwork: true })
  ]);
  assert.equal(grinchResult.plan.length, 1);
  assert.equal(grinchResult.plan[0].target.key, "movie:94");
});

test("named episodes must match a unique episode within the series", async () => {
  const tools = createCatalogMergeTools(async (url) => {
    if (url.startsWith("/search?")) return { results: [] };
    if (url.includes("/seasons/")) {
      return { episodes: [{ episodeNumber: 2, name: "Kezdet" }] };
    }
    return { seasons: [{ seasonNumber: 1, episodeCount: 4, episodes: [] }] };
  });
  const source = film(24, "Sorozat / Kezdet", { isCustom: true });
  const target = film(25, "Sorozat", { mediaType: "tv", artwork: true });
  const result = await tools.planCatalogMerges([source, target]);
  assert.equal(result.plan.length, 1);
  assert.deepEqual(result.plan[0].episode, { seasonNumber: 1, episodeNumber: 2 });
  const wrongType = await tools.planCatalogMerges([
    source, film(26, "Sorozat", { artwork: true })
  ]);
  assert.equal(wrongType.plan.length, 0);
});

test("planner checks later search pages before choosing a unique match", async () => {
  const pages = [];
  const tools = createCatalogMergeTools(async (request) => {
    const url = new URL(request, "http://localhost");
    const page = Number(url.searchParams.get("page"));
    pages.push(page);
    return {
      totalPages: 2,
      results: [film(page + 30, "Kozmosz", { artwork: true })]
    };
  });
  const result = await tools.planCatalogMerges([film(29, "Kozmosz")]);
  assert.deepEqual(pages, [1, 2]);
  assert.equal(result.plan.length, 0);
  assert.equal(result.skipped.length, 1);
});

test("numbered episodes require existing season and episode", async () => {
  const tools = createCatalogMergeTools(async (url) => {
    if (url.startsWith("/search?")) return { results: [] };
    if (url.includes("/seasons/")) return { episodes: [{ episodeNumber: 2 }] };
    return { seasons: [{ seasonNumber: 1, episodeCount: 4, episodes: [] }] };
  });
  const target = film(20, "Sorozat", { mediaType: "tv", artwork: true });
  const valid = await tools.planCatalogMerges([
    film(21, "Sorozat S01E02", { isCustom: true }), target
  ]);
  assert.equal(valid.plan.length, 1);
  assert.equal(valid.plan[0].episode.episodeNumber, 2);
  const invalid = await tools.planCatalogMerges([
    film(22, "Sorozat S01E03", { isCustom: true }), target
  ]);
  assert.equal(invalid.plan.length, 0);
});

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

test("admin background merge continues without an open client and prevents concurrent jobs", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "moviex-merge-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [
    "--require", path.join(__dirname, "fixtures", "catalog-merge-tmdb.js"),
    path.join(__dirname, "..", "server.js")
  ], {
    env: {
      ...process.env, DB_DRIVER: "sqlite", DATABASE_PATH: path.join(directory, "db.sqlite"),
      HOST: "127.0.0.1", PORT: String(port), ADMIN_EMAIL: "admin@example.com",
      ADMIN_PASSWORD: "AdminPassword123!", TMDB_ACCESS_TOKEN: "test-token",
      TURNSTILE_REQUIRED: "false"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("exit", resolve));
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const api = async (url, method = "GET", body, cookie = "") => {
    const response = await fetch(base + url, {
      method, headers: { "Content-Type": "application/json", Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return {
      status: response.status, data: await response.json(),
      cookie: (response.headers.get("set-cookie") || "").split(";")[0]
    };
  };
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(output);
    try {
      if ((await fetch(`${base}/api/health`)).ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(ready, output);
  assert.equal((await api("/api/admin/catalog/merge/auto")).status, 401);
  const login = await api("/api/auth/login", "POST", {
    email: "admin@example.com", password: "AdminPassword123!"
  });
  assert.equal(login.status, 200);
  const cookie = login.cookie;
  for (const [id, record] of [
    [1, { title: "Kozmosz (2021)" }],
    [2, { title: "Kozmosz", year: "2021", posterPath: "/poster.jpg" }]
  ]) {
    const added = await api("/api/admin/catalog", "POST", { mediaType: "movie", tmdbId: id, record }, cookie);
    assert.equal(added.status, 201);
  }
  const favorite = await api("/api/favorites", "POST", {
    mediaType: "movie", tmdbId: 1, record: { title: "Kozmosz (2021)" }
  }, cookie);
  assert.equal(favorite.status, 201);
  const started = await api("/api/admin/catalog/merge/auto", "POST", undefined, cookie);
  assert.equal(started.status, 202);
  assert.equal((await api("/api/admin/catalog/merge/auto", "POST", undefined, cookie)).status, 409);

  await new Promise((resolve) => setTimeout(resolve, 1500));
  const status = await api("/api/admin/catalog/merge/auto", "GET", undefined, cookie);
  assert.equal(status.data.job.phase, "completed", JSON.stringify(status.data.job));
  assert.equal(status.data.job.merged, 1);
  assert.equal(status.data.job.failed, 0);
  const titles = await api("/api/catalog/added");
  assert.deepEqual(titles.data.titles.map((item) => item.key), ["movie:2"]);
  const favorites = await api("/api/favorites", "GET", undefined, cookie);
  assert.equal(favorites.data.favorites[0].key, "movie:2");
  assert.match(output, /catalog_auto_merge_completed/);

  for (const [id, record] of [
    [3, { title: "Alfa (2020)" }],
    [4, { title: "Alfa", year: "2020", posterPath: "/poster.jpg" }]
  ]) {
    assert.equal((await api("/api/admin/catalog", "POST", {
      mediaType: "movie", tmdbId: id, record
    }, cookie)).status, 201);
  }
  assert.equal((await api("/api/admin/catalog/merge/auto/cancel", "POST")).status, 401);
  assert.equal((await api("/api/admin/catalog/merge/auto", "POST", undefined, cookie)).status, 202);
  assert.equal((await api("/api/admin/catalog/merge/auto/cancel", "POST", undefined, cookie)).status, 202);
  let cancelled;
  for (let attempt = 0; attempt < 100; attempt++) {
    cancelled = await api("/api/admin/catalog/merge/auto", "GET", undefined, cookie);
    if (cancelled.data.job.phase === "cancelled") break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(cancelled.data.job.phase, "cancelled");
  assert.equal(cancelled.data.job.merged, 0);
  assert.equal((await api("/api/admin/catalog/merge/auto/cancel", "POST", undefined, cookie)).status, 409);

  assert.equal((await api("/api/admin/catalog/merge/auto", "POST", undefined, cookie)).status, 202);
  let searching;
  for (let attempt = 0; attempt < 30; attempt++) {
    searching = await api("/api/admin/catalog/merge/auto", "GET", undefined, cookie);
    if (searching.data.job.current > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(searching.data.job.phase, "searching");
  assert.equal((await api("/api/admin/catalog", "POST", {
    mediaType: "movie", tmdbId: 3, record: { title: "Megváltozott" }
  }, cookie)).status, 201);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const changed = await api("/api/admin/catalog/merge/auto", "GET", undefined, cookie);
  assert.equal(changed.data.job.phase, "completed");
  assert.equal(changed.data.job.failed, 1);
  assert.match(changed.data.job.failureExamples[0].message, /megváltozott/);
  const remaining = await api("/api/catalog/added");
  assert.ok(remaining.data.titles.some((item) => item.key === "movie:3" && item.title === "Megváltozott"));

  assert.equal((await api("/api/admin/catalog", "POST", {
    mediaType: "movie", tmdbId: 5, record: { title: "Hibateszt" }
  }, cookie)).status, 201);
  assert.equal((await api("/api/admin/catalog/merge/auto", "POST", undefined, cookie)).status, 202);
  await new Promise((resolve) => setTimeout(resolve, 800));
  const failed = await api("/api/admin/catalog/merge/auto", "GET", undefined, cookie);
  assert.equal(failed.data.job.phase, "failed");
  assert.match(failed.data.job.error, /TMDB/);
  const afterFailure = await api("/api/catalog/added");
  assert.ok(afterFailure.data.titles.some((item) => item.key === "movie:5"));
});
