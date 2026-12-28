(() => {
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

  window.moviexCatalogFilter = { matchesYear };
})();
