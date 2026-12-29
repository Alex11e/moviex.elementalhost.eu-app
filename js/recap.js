(() => {
  function summarize({ history = [], saved = [], progress = [] } = {}) {
    const uniqueTitles = new Map();
    for (const item of [...history, ...saved, ...progress]) {
      if (!item || typeof item.key !== "string") continue;
      if (!uniqueTitles.has(item.key)) uniqueTitles.set(item.key, item);
    }
    const titles = [...uniqueTitles.values()];
    const genreCounts = new Map();
    for (const item of titles) {
      for (const genre of item.genres || []) {
        genreCounts.set(genre, (genreCounts.get(genre) || 0) + 1);
      }
    }
    const topGenre = [...genreCounts.entries()].sort((a, b) =>
      b[1] - a[1] || a[0].localeCompare(b[0], "hu")
    )[0]?.[0] || "Még nincs";
    const watchedMinutes = Math.round(progress.reduce((total, item) =>
      total + (Number(item.positionSeconds) || 0), 0) / 60);
    const recentTitle = history.find((item) => item && item.title)?.title || "";
    const genreBreakdown = [...genreCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "hu"))
      .slice(0, 6)
      .map(([genre, count]) => ({
        genre,
        count,
        share: titles.length ? Math.round((count / titles.length) * 100) : 0
      }));
    return {
      historyCount: history.length,
      savedCount: saved.length,
      progressCount: progress.length,
      movieCount: titles.filter((item) => item.mediaType === "movie").length,
      tvCount: titles.filter((item) => item.mediaType === "tv").length,
      watchedMinutes,
      topGenre,
      recentTitle,
      genreBreakdown
    };
  }

  window.moviexRecap = { summarize };
})();
