"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "js", "site-effects.js"), "utf8");

function createElement(selector) {
  const handlers = {};
  const classes = new Set();
  const context2d = {
    setTransform() {}, clearRect() {}, save() {}, translate() {}, rotate() {}, fillText() {}, restore() {}
  };
  return {
    selector,
    hidden: selector !== "#site-effect-title",
    textContent: "",
    width: 0,
    height: 0,
    style: {},
    dataset: {},
    checked: selector === 'input[data-setting="seasonalEffects"]',
    handlers,
    addEventListener(name, handler) { (handlers[name] ||= []).push(handler); },
    dispatchEvent(event) {
      for (const handler of handlers[event.type] || []) handler(event);
      return true;
    },
    getContext() { return context2d; },
    setAttribute() {},
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) classes.add(name);
        else classes.delete(name);
      },
      contains(name) { return classes.has(name); }
    },
    click() {
      for (const handler of handlers.click || []) handler({ preventDefault() {} });
    }
  };
}

test("ambient site effects persist, user opt-out disables them, and admin preview restores them", async () => {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, createElement(selector));
    return elements.get(selector);
  };
  const storage = new Map();
  const timers = new Map();
  let nextTimer = 0;
  const documentHandlers = {};
  const windowHandlers = {};
  let toggleChanges = 0;
  element('input[data-setting="seasonalEffects"]').addEventListener("change", () => { toggleChanges++; });
  const document = {
    hidden: false,
    fullscreenElement: null,
    body: {
      classList: {
        add() {},
        remove() {}
      }
    },
    documentElement: { requestFullscreen: () => Promise.resolve() },
    exitFullscreen: () => Promise.resolve(),
    querySelector: element,
    addEventListener(name, handler) { documentHandlers[name] = handler; },
    removeEventListener(name) { delete documentHandlers[name]; }
  };
  const window = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    setTimeout(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame() { return ++nextTimer; },
    cancelAnimationFrame() {},
    matchMedia: () => ({ matches: false }),
    addEventListener(name, handler) { windowHandlers[name] = handler; }
  };
  const context = vm.createContext({
    window,
    document,
    localStorage: {
      getItem: (key) => storage.has(key) ? storage.get(key) : null,
      setItem: (key, value) => { storage.set(key, String(value)); }
    },
    fetch: async () => ({
      ok: true,
      json: async () => ({
        siteEffects: {
          enabled: true, effect: "christmas", sound: false, autoStart: true,
          ambient: true, allowUserDisable: true, durationSeconds: 12
        }
      })
    }),
    Event: class Event { constructor(type) { this.type = type; } },
    console: { warn() {} }
  });
  vm.runInContext(source, context);
  await new Promise(setImmediate);
  await new Promise(setImmediate);

  const overlay = element("#site-effect-overlay");
  const ambient = element("#site-effect-ambient");
  assert.equal(overlay.hidden, false);
  assert.equal(overlay.dataset.effect, "christmas");
  assert.equal(ambient.hidden, false);
  assert.equal(ambient.dataset.effect, "christmas");
  assert.match(element("#site-effect-title").textContent, /karácsonyi/i);

  element("#site-effect-disable").click();
  assert.equal(JSON.parse(storage.get("moviex-settings")).seasonalEffects, false);
  assert.equal(element('input[data-setting="seasonalEffects"]').checked, false);
  assert.equal(toggleChanges, 1);
  assert.equal(overlay.hidden, true);
  assert.equal(ambient.hidden, true);

  context.window.moviexSiteEffects.preview({
    effect: "halloween", sound: false, ambient: true, allowUserDisable: true, durationSeconds: 6
  });
  assert.equal(overlay.hidden, false);
  assert.equal(overlay.dataset.effect, "halloween");
  assert.equal(ambient.hidden, false);
  assert.equal(ambient.dataset.effect, "halloween");
  assert.match(element("#site-effect-title").textContent, /Halloween/i);

  const restore = [...timers.entries()].find(([, timer]) => timer.delay === 6700);
  assert.ok(restore);
  timers.delete(restore[0]);
  restore[1].callback();
  assert.equal(overlay.hidden, true);
  assert.equal(ambient.hidden, true);
});
