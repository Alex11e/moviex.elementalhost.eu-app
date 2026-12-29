(() => {
  const STATUS_VALUES = ["want-to-watch", "watching", "watched"];

  function normalizeStatus(value) {
    return STATUS_VALUES.includes(value) ? value : "want-to-watch";
  }

  function getStatusCounts(items = []) {
    const counts = { total: 0, wantToWatch: 0, watching: 0, watched: 0 };
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || typeof item !== "object") continue;
      counts.total += 1;
      const status = normalizeStatus(item.listStatus);
      if (status === "watching") counts.watching += 1;
      else if (status === "watched") counts.watched += 1;
      else counts.wantToWatch += 1;
    }
    return counts;
  }

  function getCompletionPercent(counts) {
    const total = Math.max(0, Number(counts?.total) || 0);
    const watched = Math.max(0, Math.min(total, Number(counts?.watched) || 0));
    if (!total) return 0;
    return Math.round((watched / total) * 100);
  }

  function getWatchedTitles(items = [], limit = 12) {
    const max = Math.max(1, Math.min(30, Number(limit) || 12));
    return (Array.isArray(items) ? items : [])
      .filter((item) => item && typeof item === "object" &&
        typeof item.key === "string" && item.key &&
        item.listStatus === "watched")
      .slice(0, max);
  }

  function pickTasteAnchor(history = [], saved = []) {
    const candidates = [
      ...(Array.isArray(history) ? history : []),
      ...(Array.isArray(saved) ? saved : [])
    ];
    return candidates.find((item) => item && typeof item === "object" &&
      typeof item.key === "string" && item.key &&
      Array.isArray(item.genres) && item.genres.length) || null;
  }

  window.moviexLibrary = {
    STATUS_VALUES,
    getCompletionPercent,
    getStatusCounts,
    getWatchedTitles,
    normalizeStatus,
    pickTasteAnchor
  };
})();
