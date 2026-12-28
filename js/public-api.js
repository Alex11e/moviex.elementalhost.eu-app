(() => {
  const inflight = new Map();
  const CACHE_PREFIX = "moviex-api:";

  function readCache(cacheKey) {
    try {
      const entry = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      if (entry && entry.expiresAt > Date.now()) return entry.value;
    } catch {}
    return undefined;
  }

  function writeCache(cacheKey, value, ttlMs) {
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({
        expiresAt: Date.now() + ttlMs,
        value
      }));
    } catch {}
  }

  async function requestJson(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const { cacheTtlMs: requestedTtlMs, headers, ...fetchOptions } = options;
    const cacheTtlMs = method === "GET" && Number.isFinite(requestedTtlMs)
      ? Math.max(0, requestedTtlMs)
      : 0;
    const cacheKey = `${CACHE_PREFIX}${path}`;
    if (cacheTtlMs) {
      const cached = readCache(cacheKey);
      if (cached !== undefined) return cached;
    }
    if (method === "GET" && inflight.has(path)) return inflight.get(path);

    const request = (async () => {
      const response = await fetch(path, {
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(headers || {}) },
        ...fetchOptions
      });
      const body = await response.json();
      if (!response.ok) {
        const error = new Error(body.message || "Nem sikerült betölteni az adatokat.");
        error.code = body.code || "api_error";
        throw error;
      }
      return body;
    })();

    if (method === "GET") inflight.set(path, request);
    try {
      const body = await request;
      if (cacheTtlMs) writeCache(cacheKey, body, cacheTtlMs);
      return body;
    } finally {
      if (method === "GET") inflight.delete(path);
    }
  }

  window.moviexRequestJson = requestJson;
})();
