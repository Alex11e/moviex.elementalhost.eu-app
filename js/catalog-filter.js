(() => {
  const VIEW_VALUES = ["discover", "movies", "series", "saved", "history"];
  const TYPE_VALUES = ["all", "movie", "tv"];
  const RATING_VALUES = ["0", "6", "7", "8"];
  const SORT_VALUES = ["recent", "match", "title", "rating", "year"];
  const WATCHLIST_VALUES = ["all", "want-to-watch", "watching", "watched"];
  const MOOD_VALUES = ["all", "thrilling", "funny", "adventure", "thoughtful", "romantic", "family"];
  const FILTER_PARAM_KEYS = ["view", "genre", "mood", "q", "type", "rating", "year", "sort", "list", "provider"];

  function matchesYear(year, filter) {
    if (!filter || filter === "all") return true;
    const value = Number.parseInt(String(year || ""), 10);
    if (!Number.isFinite(value)) return false;
    if (/^\d{4}$/.test(filter)) return value === Number(filter);
    if (filter === "2020s") return value >= 2020 && value <= 2029;
    if (filter === "2010s") return value >= 2010 && value <= 2019;
    if (filter === "2000s") return value >= 2000 && value <= 2009;
    if (filter === "classic") return value < 2000;
    return true;
  }

  function normalizeFilters(input = {}) {
    const safeGenre = typeof input?.genre === "string" ? input.genre.trim().slice(0, 40) : "";
    const safeQuery = typeof input?.query === "string" ? input.query.trim().slice(0, 100) : "";
    const rawYear = String(input?.year ?? "all");
    const validYear = rawYear === "all" || /^\d{4}$/.test(rawYear) ||
      ["2020s", "2010s", "2000s", "classic"].includes(rawYear);
    const rawProvider = input?.provider === undefined || input?.provider === null
      ? "" : String(input.provider).trim();
    const safeProvider = /^\d{1,7}$/.test(rawProvider) ? rawProvider : "";
    return {
      provider: safeProvider,
      view: VIEW_VALUES.includes(input?.view) ? input.view : "discover",
      genre: safeGenre || "all",
      mood: MOOD_VALUES.includes(input?.mood) ? input.mood : "all",
      query: safeQuery,
      type: TYPE_VALUES.includes(input?.type) ? input.type : "all",
      rating: RATING_VALUES.includes(String(input?.rating)) ? String(input.rating) : "0",
      year: validYear ? rawYear : "all",
      sort: SORT_VALUES.includes(input?.sort) ? input.sort : "recent",
      watchlist: WATCHLIST_VALUES.includes(input?.watchlist) ? input.watchlist : "all"
    };
  }

  function buildFilterQuery(filters = {}) {
    const normalized = normalizeFilters(filters);
    const params = new URLSearchParams();
    if (normalized.view !== "discover") params.set("view", normalized.view);
    if (normalized.genre !== "all") params.set("genre", normalized.genre);
    if (normalized.mood !== "all") params.set("mood", normalized.mood);
    if (normalized.query) params.set("q", normalized.query);
    if (normalized.type !== "all") params.set("type", normalized.type);
    if (normalized.rating !== "0") params.set("rating", normalized.rating);
    if (normalized.year !== "all") params.set("year", normalized.year);
    if (normalized.sort !== "recent") params.set("sort", normalized.sort);
    if (normalized.provider) params.set("provider", normalized.provider);
    if (normalized.watchlist !== "all") params.set("list", normalized.watchlist);
    return params.toString();
  }

  function parseFilterQuery(search = "") {
    const params = new URLSearchParams(search);
    if (!FILTER_PARAM_KEYS.some((key) => params.has(key))) return null;
    return normalizeFilters({
      view: params.get("view") || undefined,
      genre: params.get("genre") || undefined,
      mood: params.get("mood") || undefined,
      query: params.get("q") || "",
      type: params.get("type") || undefined,
      rating: params.get("rating") || undefined,
      year: params.get("year") || undefined,
      sort: params.get("sort") || undefined,
      provider: params.get("provider") || undefined,
      watchlist: params.get("list") || undefined
    });
  }

  window.moviexCatalogFilter = {
    buildFilterQuery,
    matchesYear,
    normalizeFilters,
    parseFilterQuery
  };
})();
