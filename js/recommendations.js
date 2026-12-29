(() => {
  function normalizeGenre(value) {
    return typeof value === "string" ? value.trim().toLocaleLowerCase("hu") : "";
  }

  function parseRating(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    const parsed = Number.parseFloat(String(value ?? "").replace(",", "."));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function buildGenrePreferences({ saved = [], history = [], progress = [], favoriteGenres = [] } = {}) {
    const preferences = new Map();
    const addGenre = (genre, weight) => {
      const key = normalizeGenre(genre);
      if (!key) return;
      preferences.set(key, (preferences.get(key) || 0) + weight);
    };
    const add = (items, weight) => {
      for (const film of items) {
        for (const genre of film?.genres || []) addGenre(genre, weight);
      }
    };
    add(saved, 2);
    add(history, 1);
    add(progress, 2);
    const favoriteKeys = new Set(
      (Array.isArray(favoriteGenres) ? favoriteGenres : [])
        .map(normalizeGenre)
        .filter(Boolean)
    );
    for (const genre of favoriteKeys) addGenre(genre, 3);
    return preferences;
  }

  function getPreferenceWeight(preferences, genre) {
    if (!preferences) return 0;
    if (preferences instanceof Map) return preferences.get(genre) || 0;
    return Number(preferences[genre]) || 0;
  }

  function calculateMatchPercentage(film, preferences = null) {
    const rating = Math.min(10, Math.max(0, parseRating(film?.rating)));
    let score = 60 + rating * 3;
    const genres = Array.isArray(film?.genres)
      ? film.genres.map(normalizeGenre).filter(Boolean)
      : [];
    if (preferences && genres.length) {
      const weights = genres.map((genre) => getPreferenceWeight(preferences, genre));
      const matched = weights.filter((weight) => weight > 0).length;
      if (matched) {
        score += (matched / genres.length) * 8;
        score += Math.min(5, weights.reduce((total, weight) => total + weight, 0));
      }
    }
    return Math.max(55, Math.min(99, Math.round(score)));
  }

  function getSharedGenres(left, right) {
    const rightGenres = new Set((right?.genres || []).map(normalizeGenre).filter(Boolean));
    return (left?.genres || [])
      .map(normalizeGenre)
      .filter((genre) => genre && rightGenres.has(genre));
  }

  function getSimilarTitles(film, catalog = [], limit = 8) {
    if (!film?.key) return [];
    const max = Math.max(1, Math.min(20, Number(limit) || 8));
    const seen = new Set([film.key]);
    const similar = [];
    for (const item of Array.isArray(catalog) ? catalog : []) {
      if (!item || typeof item.key !== "string" || seen.has(item.key)) continue;
      seen.add(item.key);
      const shared = getSharedGenres(film, item).length;
      if (!shared) continue;
      const rating = parseRating(item.rating);
      similar.push({
        item,
        score: shared * 80 + (item.mediaType === film.mediaType ? 12 : 0) + rating
      });
    }
    return similar
      .sort((left, right) => right.score - left.score ||
        parseRating(right.item.rating) - parseRating(left.item.rating))
      .slice(0, max)
      .map((entry) => entry.item);
  }

  const moods = [
    { id: "thrilling", label: "Feszült este", icon: "🕯️", genres: ["Thriller", "Horror", "Bűnügyi", "Rejtély"], minRating: 6 },
    { id: "funny", label: "Kacagjunk", icon: "😄", genres: ["Vígjáték", "Családi"], minRating: 5.5 },
    { id: "adventure", label: "Nagy kaland", icon: "🧭", genres: ["Kaland", "Akció", "Fantasy", "Sci-fi"], minRating: 6 },
    { id: "thoughtful", label: "Elgondolkodtató", icon: "🎭", genres: ["Dráma", "Történelmi", "Dokumentum"], minRating: 6.5 },
    { id: "romantic", label: "Romantikus est", icon: "🌙", genres: ["Romantikus", "Dráma"], minRating: 6 },
    { id: "family", label: "Kicsiknek is", icon: "🍿", genres: ["Animáció", "Családi", "Gyerek"], minRating: 5 }
  ];

  function getMood(moodId) {
    return moods.find((mood) => mood.id === moodId) || null;
  }

  function matchesMood(film, moodId) {
    const mood = getMood(moodId);
    if (!mood) return true;
    const genres = new Set((film?.genres || []).map(normalizeGenre).filter(Boolean));
    const hasGenre = mood.genres.some((genre) => genres.has(normalizeGenre(genre)));
    return hasGenre && parseRating(film?.rating) >= mood.minRating;
  }

  function pickDailyTitle(items, dateKey = "") {
    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    if (!list.length) return null;
    const key = typeof dateKey === "string" ? dateKey : "";
    let hash = 2166136261;
    for (let index = 0; index < key.length; index++) {
      hash ^= key.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return list[(hash >>> 0) % list.length];
  }

  window.moviexRecommendations = {
    buildGenrePreferences,
    calculateMatchPercentage,
    getMood,
    getSimilarTitles,
    matchesMood,
    moods,
    normalizeGenre,
    parseRating,
    pickDailyTitle
  };
})();
