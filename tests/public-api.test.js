const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const helper = fs.readFileSync(path.join(__dirname, "..", "js", "public-api.js"), "utf8");

function createContext() {
  let fetchCount = 0;
  const values = new Map();
  const context = {
    Date,
    window: {},
    sessionStorage: {
      getItem: (key) => values.get(key) || null,
      setItem: (key, value) => values.set(key, value)
    },
    fetch: async () => {
      fetchCount++;
      return {
        ok: true,
        json: async () => ({ turnstile: { required: false } })
      };
    }
  };
  vm.runInNewContext(helper, context);
  return { context, getFetchCount: () => fetchCount };
}

test("public API requests are deduplicated while in flight", async () => {
  const { context, getFetchCount } = createContext();
  const first = context.window.moviexRequestJson("/api/public-config", { cacheTtlMs: 5000 });
  const second = context.window.moviexRequestJson("/api/public-config", { cacheTtlMs: 5000 });
  await Promise.all([first, second]);
  assert.equal(getFetchCount(), 1);
});

test("public API responses are reused from session storage", async () => {
  const { context, getFetchCount } = createContext();
  await context.window.moviexRequestJson("/api/public-config", { cacheTtlMs: 5000 });
  await context.window.moviexRequestJson("/api/public-config", { cacheTtlMs: 5000 });
  assert.equal(getFetchCount(), 1);
});
