(() => {
  const STORAGE_KEY = "moviex-search-history";
  const MAX_ITEMS = 8;

  function normalizeTerm(value) {
    return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  }

  function addTerm(list, value, limit = MAX_ITEMS) {
    const term = normalizeTerm(value);
    const existing = Array.isArray(list) ? list : [];
    if (!term) return existing.slice(0, limit);
    const lower = term.toLocaleLowerCase("hu");
    return [
      term,
      ...existing.filter((item) =>
        typeof item === "string" &&
        normalizeTerm(item) &&
        normalizeTerm(item).toLocaleLowerCase("hu") !== lower)
    ].slice(0, limit);
  }

  function load() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (!Array.isArray(parsed)) return [];
      const seen = new Set();
      const result = [];
      for (const item of parsed) {
        const term = normalizeTerm(item);
        if (!term) continue;
        const lower = term.toLocaleLowerCase("hu");
        if (seen.has(lower)) continue;
        seen.add(lower);
        result.push(term);
        if (result.length >= MAX_ITEMS) break;
      }
      return result;
    } catch {
      return [];
    }
  }

  function save(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify((Array.isArray(list) ? list : []).slice(0, MAX_ITEMS)));
    } catch {}
  }

  function remember(value) {
    const list = addTerm(load(), value);
    save(list);
    return list;
  }

  function clear() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }

  window.moviexSearchHistory = { addTerm, normalizeTerm, load, save, remember, clear, MAX_ITEMS };
})();
