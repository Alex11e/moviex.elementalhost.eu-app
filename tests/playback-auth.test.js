"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

function functionBetween(start, end) {
  const first = app.indexOf(start);
  const last = app.indexOf(end, first);
  assert.ok(first !== -1 && last !== -1);
  return app.slice(first, last);
}

test("guests are prompted when selecting a movie or season", async () => {
  const movie = { key: "movie:123", mediaType: "movie" };
  const series = { key: "tv:456", mediaType: "tv" };
  const prompts = [];
  let finishAccountCheck;
  const startupAccountState = new Promise((resolve) => { finishAccountCheck = resolve; });
  const context = vm.createContext({
    filmIndex: new Map([[movie.key, movie]]), saved: new Map(), currentUser: null,
    pendingPlaybackAction: null, startupAccountState,
    showToast() {}, openAuthDialog: (mode) => prompts.push(mode)
  });
  vm.runInContext(functionBetween("async function openDetails(key)", "async function loadHome()"), context);
  vm.runInContext(functionBetween("async function openWatchView(", "function reviewDateLabel("), context);

  const opening = context.openDetails(movie.key);
  assert.equal(prompts.length, 0);
  finishAccountCheck();
  await opening;
  assert.equal(prompts[0], "login");
  assert.equal(context.pendingPlaybackAction.type, "movie");
  assert.equal(context.pendingPlaybackAction.key, movie.key);

  await context.openWatchView(series, 2, 4);
  assert.equal(prompts[1], "login");
  assert.equal(context.pendingPlaybackAction.type, "episode");
  assert.equal(context.pendingPlaybackAction.film, series);
  assert.equal(context.pendingPlaybackAction.seasonNumber, 2);
  assert.equal(context.pendingPlaybackAction.episodeNumber, 4);
});

test("successful login resumes the selected movie or episode", async () => {
  const calls = [];
  const series = { key: "tv:456" };
  const context = vm.createContext({
    openDetails: async (key) => calls.push(["movie", key]),
    openWatchView: async (film, season, episode) => calls.push(["episode", film, season, episode])
  });
  vm.runInContext(functionBetween("async function resumeAfterLogin(", 'document.querySelector("#auth-form").addEventListener'), context);

  await context.resumeAfterLogin({ type: "movie", key: "movie:123" });
  await context.resumeAfterLogin({ type: "episode", film: series, seasonNumber: 2, episodeNumber: 4 });
  assert.deepEqual(calls, [["movie", "movie:123"], ["episode", series, 2, 4]]);
});
