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
      const text = typeof response.text === "function" ? await response.text() : null;
      let body;
      if (text === null) {
        body = await response.json();
      } else try {
        body = text ? JSON.parse(text) : {};
      } catch {
        const preview = text.trimStart().slice(0, 40);
        const error = new Error(
          response.status === 404
            ? "A kéréshez tartozó API-végpont nem található."
            : preview.startsWith("<")
              ? "A kiszolgáló HTML-oldalt adott vissza az API-válasz helyett."
              : "A kiszolgáló érvénytelen választ adott."
        );
        error.code = "invalid_json_response";
        error.status = response.status;
        throw error;
      }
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
