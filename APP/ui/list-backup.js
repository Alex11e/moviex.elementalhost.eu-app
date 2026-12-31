(() => {
  "use strict";

  const PAYLOAD_APP = "MovieX";
  const VERSION = 1;
  const MAX_ITEMS = 1000;
  const LIST_STATUSES = ["want-to-watch", "watching", "watched"];

  function cleanStringList(value, maxItems, maxLength) {
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => typeof item === "string" && item.trim())
      .slice(0, maxItems)
      .map((item) => item.trim().slice(0, maxLength));
  }

  function cleanImage(value) {
    if (typeof value !== "string" || value.length > 2048) return "";
    if (/^\/[\w./-]{1,250}$/.test(value)) return value;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password ? value : "";
    } catch {
      return "";
    }
  }

  function normalizeItem(item) {
    if (!item || typeof item !== "object") return null;
    const mediaType = item.mediaType;
    const tmdbId = Number(item.tmdbId);
    const title = typeof item.title === "string" ? item.title.trim().slice(0, 300) : "";
    if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1 || !title) {
      return null;
    }
    return {
      key: `${mediaType}:${tmdbId}`,
      tmdbId,
      mediaType,
      type: mediaType === "movie" ? "Film" : "Sorozat",
      title,
      listStatus: LIST_STATUSES.includes(item.listStatus) ? item.listStatus : "want-to-watch",
      year: typeof item.year === "string" && /^\d{4}$/.test(item.year) ? item.year : "",
      genres: cleanStringList(item.genres, 12, 60),
      rating: typeof item.rating === "string" && item.rating.length <= 8 ? item.rating : "—",
      description: typeof item.description === "string" ? item.description.slice(0, 3000) : "",
      posterPath: cleanImage(item.posterPath),
      backdropPath: cleanImage(item.backdropPath)
    };
  }

  function buildExport(items, now = new Date()) {
    const normalized = [];
    const seen = new Set();
    for (const item of Array.isArray(items) ? items : []) {
      const entry = normalizeItem(item);
      if (!entry || seen.has(entry.key)) continue;
      seen.add(entry.key);
      normalized.push(entry);
      if (normalized.length >= MAX_ITEMS) break;
    }
    return {
      app: PAYLOAD_APP,
      version: VERSION,
      exportedAt: now.toISOString(),
      items: normalized
    };
  }

  function parseImport(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("A fájl nem érvényes JSON.");
    }
    const rawItems = Array.isArray(data) ? data : data && Array.isArray(data.items) ? data.items : null;
    if (!rawItems) throw new Error("A fájl nem MovieX sajátlista-mentés.");
    const items = [];
    const seen = new Set();
    for (const raw of rawItems.slice(0, MAX_ITEMS)) {
      const entry = normalizeItem(raw);
      if (!entry || seen.has(entry.key)) continue;
      seen.add(entry.key);
      items.push(entry);
    }
    if (!items.length) throw new Error("A fájl nem tartalmaz importálható címet.");
    return items;
  }

  window.moviexListBackup = { buildExport, parseImport, normalizeItem, MAX_ITEMS };
})();
