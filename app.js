const API_BASE = "/api";
const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p";
const catalog = document.querySelector("#catalog");
const searchInput = document.querySelector("#search");
const searchRecent = document.querySelector("#search-recent");
const emptyState = document.querySelector("#empty-state");
const apiState = document.querySelector("#api-state");
const dialog = document.querySelector("#details-dialog");
const watchDialog = document.querySelector("#watch-dialog");
const toast = document.querySelector("#toast");
const watchlistFilter = document.querySelector("#watchlist-filter");
const catalogTypeFilter = document.querySelector("#catalog-type-filter");
const catalogRatingFilter = document.querySelector("#catalog-rating-filter");
const catalogYearFilter = document.querySelector("#catalog-year-filter");
const catalogSort = document.querySelector("#catalog-sort");
const providerFilterSelect = document.querySelector("#provider-filter");
const filmIndex = new Map();
const guestSaved = new Map();
let saved = new Map();

const SETTINGS_KEY = "moviex-settings";
const HISTORY_KEY = "moviex-history";
const CONNECT_DEVICE_KEY = "moviex-connect-device";
const FILTER_PRESETS_KEY = "moviex-filter-presets";
const MAX_FILTER_PRESETS = 10;
const themes = ["#c5f36b", "#62d8ff", "#ff8bc7", "#b79aff", "#ffad66"];
const tasteGenres = [
  "Akció", "Animáció", "Bűnügyi", "Családi", "Dokumentum", "Dráma", "Fantasy",
  "Gyerek", "Háborús", "Horror", "Kaland", "Rejtély", "Romantikus", "Sci-fi",
  "Thriller", "Történelmi", "TV-film", "Vígjáték", "Western", "Zene"
];
const settings = {
  autoplay: true,
  searchAsYouType: true,
  reduceMotion: true,
  highContrast: false,
  seasonalEffects: true,
  theme: "#c5f36b",
  favoriteGenres: [],
  ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")
};
settings.favoriteGenres = Array.isArray(settings.favoriteGenres)
  ? [...new Set(settings.favoriteGenres.filter((genre) => tasteGenres.includes(genre)))]
  : [];
const tvPlatform = window.moviexTvPlatform?.detect(navigator) || {
  isTv: false,
  isGoogleTv: false,
  isAndroidTv: false
};
const lowPowerConnection = navigator.connection;
const hardwareLowPowerMode = Boolean(
  (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
  (lowPowerConnection && (lowPowerConnection.saveData ||
    ["slow-2g", "2g", "3g"].includes(lowPowerConnection.effectiveType)))
);
const lowPowerMode = tvPlatform.isTv || settings.reduceMotion || hardwareLowPowerMode;
if (lowPowerMode) document.documentElement.classList.add("low-power-mode");
if (tvPlatform.isTv) document.documentElement.classList.add("tv-platform");
if (tvPlatform.isGoogleTv) document.documentElement.classList.add("google-tv");
if (!themes.includes(settings.theme)) settings.theme = "#c5f36b";
let historyItems = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]")
  .filter((item) => item && typeof item.key === "string" && typeof item.title === "string")
  .slice(0, 30);
let filterPresets = loadFilterPresets();

for (const item of JSON.parse(localStorage.getItem("moviex-guest-saved") || "[]")) {
  if (item && typeof item === "object" && item.key && item.title) guestSaved.set(item.key, item);
}
saved = new Map(guestSaved);

let homeData = { trending: [], movies: [], series: [], added: [], community: [] };
let searchResults = null;
let view = "discover";
let genre = "all";
let mood = "all";
let providerFilter = "";
let providerOptions = [];
let providerResults = null;
let providerLoading = false;
let providerLoadMoreError = null;
let providerSequence = 0;
let pickerLastKey = "";
let query = "";
let loading = false;
let homeLoaded = false;
let currentUser = null;
let startupAccountState = null;
let pendingPlaybackAction = null;
let watchProgress = new Map();
let watchedEpisodes = new Set();
let authMode = "login";
let detailsFilm = null;
let watchFilm = null;
let watchSeasons = [];
let watchSeasonNumber = null;
let watchEpisodes = [];
let watchEpisodeNumber = null;
let watchEpisodeLinks = [];
let watchSeasonSequence = 0;
let watchEpisodeSequence = 0;
let adminEpisodeSequence = 0;
let apiError = null;
let searchTimer;
let searchSequence = 0;
let toastTimer;
let detailsSequence = 0;
let sharedListSequence = 0;
let browsePages = { movie: 1, tv: 1 };
let browseTotalPages = { movie: 1, tv: 1 };
let browseTotalResults = { movie: 0, tv: 0 };
let browseResultPages = { movie: new Map(), tv: new Map() };
let searchPage = 1;
let searchTotalPages = 1;
let searchTotalResults = 0;
let searchTmdbKeys = new Set();
let loadingMore = false;
let loadMoreError = null;
let selectedMediaTitle = null;
let adminCatalogTitles = [];
let catalogMergeSearchResults = [];
let creatingCustomTitle = false;
let currentPlaybackId = null;
let currentPlaybackKey = null;
let latestLocalVideoPosition = null;
let currentPlaybackContext = null;
let playbackHeartbeat = null;
let tvPairPollTimer = null;
let tvPairingContext = null;
let pairedDevices = [];
let selectedConnectDevice = localStorage.getItem(CONNECT_DEVICE_KEY) || "";
let tvDeviceId = null;
let tvDevicePollTimer = null;
let tvDevicePollBusy = false;
let tvPairRequestedAfterLogin = false;
const artworkRequests = new Map();
const prefetchedDetailKeys = new Set();
let detailPrefetchTimer = null;
let detailPrefetchKey = "";
let myReviews = [];
let myReviewsLoading = false;
let myReviewsError = null;
let artworkObserver;
const requestStatusLabels = {
  pending: "Függőben",
  approved: "Elfogadva",
  rejected: "Elutasítva",
  available: "Elérhető"
};

const sections = [
  { title: "Újonnan hozzáadott adatlapok", subtitle: "Közös MovieX-katalógus", source: "added" },
  { title: "Közösségi kedvencek", subtitle: "Legjobban értékelt címek a MovieX közösségtől", source: "community" },
  { title: "Felkapott ezen a héten", subtitle: "Népszerű filmek és sorozatok", source: "trending" },
  { title: "Filmek", subtitle: "Népszerű filmek", source: "movies" },
  { title: "Sorozatok", subtitle: "Népszerű sorozatok", source: "series" },
  { title: "Kalandok új világokban", subtitle: "Kaland műfaj", genre: "Kaland" },
  { title: "Rejtett sci-fi gyöngyszemek", subtitle: "Sci-fi műfaj", genre: "Sci-fi" },
  { title: "Jólesik nevetni", subtitle: "Vígjáték műfaj", genre: "Vígjáték" },
  { title: "Akciódús történetek", subtitle: "Akció műfaj", genre: "Akció" },
  { title: "Fantasy és varázslat", subtitle: "Fantasy műfaj", genre: "Fantasy" },
  { title: "Bűnügyi rejtélyek", subtitle: "Bűnügyi műfaj", genre: "Bűnügyi" },
  { title: "Animáció minden korosztálynak", subtitle: "Animáció műfaj", genre: "Animáció" },
  { title: "Borongós estékhez", subtitle: "Horror műfaj", genre: "Horror" },
  { title: "Feszült pillanatok", subtitle: "Thriller műfaj", genre: "Thriller" },
  { title: "Történelmi kalandozások", subtitle: "Történelmi műfaj", genre: "Történelmi" },
  { title: "Családi közös filmezés", subtitle: "Családi műfaj", genre: "Családi" },
  { title: "Rejtélyes történetek", subtitle: "Rejtély műfaj", genre: "Rejtély" },
  { title: "Romantikus történetek", subtitle: "Romantikus műfaj", genre: "Romantikus" },
  { title: "Dokumentumfilmek", subtitle: "Dokumentum műfaj", genre: "Dokumentum" }
];

function allHomeFilms() {
  return uniqueFilms([
    ...homeData.trending,
    ...homeData.movies,
    ...homeData.series,
    ...homeData.added,
    ...(homeData.community || [])
  ]);
}

function uniqueFilms(items) {
  return [...new Map(items.map((film) => [film.key, film])).values()];
}

function includeAddedMatches(items, term) {
  const normalizedTerm = term.toLocaleLowerCase("hu");
  const matches = homeData.added.filter((film) => film.title.toLocaleLowerCase("hu").includes(normalizedTerm));
  return uniqueFilms([...items, ...matches]);
}

function rememberFilms(items) {
  for (const item of items) filmIndex.set(item.key, item);
}

function saveList() {
  if (!currentUser) localStorage.setItem("moviex-guest-saved", JSON.stringify([...saved.values()]));
  document.querySelector("#saved-count").textContent = String(saved.size);
}

function saveHistory() {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(historyItems));
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  window.dispatchEvent(new CustomEvent("moviex-effects-setting", {
    detail: { enabled: settings.seasonalEffects !== false }
  }));
  document.documentElement.style.setProperty("--accent", settings.highContrast ? "#fff000" : settings.theme);
  document.documentElement.style.setProperty("--accent-contrast",
    settings.highContrast || settings.theme === "#ff8bc7" || settings.theme === "#b79aff" ? "#000000" : "#1b2010");
  document.documentElement.classList.toggle("reduce-motion", settings.reduceMotion);
  document.documentElement.classList.toggle("high-contrast", settings.highContrast);
  document.documentElement.classList.toggle(
    "low-power-mode",
    settings.reduceMotion || tvPlatform.isTv || hardwareLowPowerMode
  );
  document.documentElement.classList.toggle("custom-cursor-enabled", !tvPlatform.isTv);
  const cursor = document.querySelector("#tv-cursor");
  if (cursor) cursor.hidden = tvPlatform.isTv;
  document.querySelectorAll("[data-setting]").forEach((input) => {
    input.checked = Boolean(settings[input.dataset.setting]);
  });
  document.querySelectorAll("[data-theme]").forEach((button) => {
    button.classList.toggle("is-selected", button.dataset.theme === settings.theme);
  });
  renderTasteGenres();
}

function renderTasteGenres() {
  const selected = new Set(settings.favoriteGenres || []);
  document.querySelectorAll("[data-taste-genre]").forEach((button) => {
    const active = selected.has(button.dataset.tasteGenre);
    button.classList.toggle("is-selected", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const summary = document.querySelector("#taste-summary");
  if (!summary) return;
  summary.textContent = selected.size
    ? `${selected.size} kedvenc műfaj kiválasztva — az ajánlások, a „Ma estére” választó és az egyezési százalék ezt is figyelembe veszi.`
    : "Válassz műfajokat, hogy az ajánlások és az egyezési százalék jobban illeszkedjenek az ízlésedhez.";
}

function openSettingsDialog(tab = "playback") {
  const dialogElement = document.querySelector("#settings-dialog");
  document.querySelectorAll("[data-settings-tab]").forEach((button) => {
    const active = button.dataset.settingsTab === tab;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll("[data-settings-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.settingsPanel !== tab;
  });
  if (tab === "account") void loadAccountSettings();
  if (tab === "data") void loadSharedListState();
  if (!dialogElement.open) dialogElement.showModal();
}

let activityUserId = null;
let activityEnabled = false;
let activityPreferenceVersion = 0;

async function syncActivityPreference() {
  const userId = currentUser?.id ?? null;
  const version = ++activityPreferenceVersion;
  activityUserId = userId;
  activityEnabled = false;
  document.querySelector("#activity-notice").hidden = true;
  const checkbox = document.querySelector("#account-activity-enabled");
  const submit = document.querySelector("#account-activity-submit");
  checkbox.disabled = true;
  submit.disabled = true;
  if (!userId) return;
  try {
    const result = await requestApi("/activity/preference", { deduplicate: false });
    if (version !== activityPreferenceVersion || currentUser?.id !== userId) return;
    activityEnabled = result.enabled;
    checkbox.checked = result.enabled;
    checkbox.disabled = false;
    submit.disabled = false;
    document.querySelector("#activity-notice").hidden = !result.enabled;
    setAccountStatus("#account-activity-error", "");
  } catch (error) {
    if (version === activityPreferenceVersion) {
      setAccountStatus("#account-activity-error", `Az aktivitás beállítása nem tölthető be: ${error.message}`, true);
      showToast(`Az aktivitás beállítása nem tölthető be: ${error.message}`);
    }
  }
}

function trackActivity(kind, detail) {
  if (!currentUser || !activityEnabled || activityUserId !== currentUser.id || !detail) return;
  void requestApi("/activity/events", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, detail: String(detail).slice(0, 300) })
  }).catch((error) => console.warn("Az aktivitási eseményt nem sikerült menteni:", error.message));
}

document.querySelector("#activity-open-settings").addEventListener("click", () => openSettingsDialog("account"));
document.querySelector("#account-activity-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  const userId = currentUser.id;
  const checkbox = document.querySelector("#account-activity-enabled");
  const enabled = checkbox.checked;
  const submit = document.querySelector("#account-activity-submit");
  const version = ++activityPreferenceVersion;
  activityEnabled = false;
  checkbox.disabled = true;
  submit.disabled = true;
  setAccountStatus("#account-activity-error", "");
  try {
    const result = await requestApi("/activity/preference", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled })
    });
    if (version !== activityPreferenceVersion || currentUser?.id !== userId) return;
    activityEnabled = result.enabled;
    document.querySelector("#activity-notice").hidden = !result.enabled;
    setAccountStatus("#account-activity-status", result.enabled
      ? "Az aktivitás megosztása bekapcsolva."
      : "Az aktivitás megosztása kikapcsolva, a gyűjtött események törölve.");
  } catch (error) {
    if (version === activityPreferenceVersion) {
      await syncActivityPreference();
      setAccountStatus("#account-activity-error", error.message, true);
    }
  } finally {
    if (version === activityPreferenceVersion && currentUser?.id === userId) {
      checkbox.disabled = false;
      submit.disabled = false;
    }
  }
});

function navigateToView(nextView) {
  trackActivity("page", `Nézet: ${nextView}`);
  const update = () => {
    view = nextView;
    if (providerFilter && !["discover", "movies", "series"].includes(view)) {
      providerFilter = "";
      providerResults = null;
      providerLoading = false;
      providerLoadMoreError = null;
      providerSequence++;
      syncProviderSelect();
    }
    query = "";
    searchInput.value = "";
    searchResults = null;
    searchSequence++;
    loading = false;
    loadingMore = false;
    loadMoreError = null;
    clearTimeout(searchTimer);
    if (searchRecent) searchRecent.hidden = true;
    if (!homeLoaded && ["discover", "movies", "series"].includes(view)) {
      loadHome();
      return;
    }
    apiError = null;
    render();
  };
  if (document.startViewTransition && !settings.reduceMotion) document.startViewTransition(update);
  else update();
}

function renderSearchRecent(filter = "") {
  if (!searchRecent) return;
  const all = window.moviexSearchHistory?.load() || [];
  const normalized = filter.trim().toLocaleLowerCase("hu");
  const items = normalized
    ? all.filter((item) => item.toLocaleLowerCase("hu").includes(normalized))
    : all;
  searchRecent.replaceChildren();
  if (!items.length) {
    searchRecent.hidden = true;
    return;
  }
  const heading = document.createElement("div");
  heading.className = "search-recent-heading";
  const label = document.createElement("span");
  label.textContent = normalized ? "Korábbi találatok" : "Legutóbbi keresések";
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "search-recent-clear";
  clear.dataset.clearSearchHistory = "";
  clear.textContent = "Törlés";
  heading.append(label, clear);
  searchRecent.append(heading);
  for (const term of items) {
    const row = document.createElement("div");
    row.className = "search-recent-row";
    const pick = document.createElement("button");
    pick.type = "button";
    pick.className = "search-recent-item";
    pick.dataset.searchHistory = term;
    pick.textContent = term;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "search-recent-remove";
    remove.dataset.removeSearchHistory = term;
    remove.setAttribute("aria-label", `„${term}” eltávolítása a keresési előzményekből`);
    remove.textContent = "×";
    row.append(pick, remove);
    searchRecent.append(row);
  }
  searchRecent.hidden = false;
}

function rememberSearch(term) {
  const value = String(term || "").trim();
  if (value.length < 2) return;
  window.moviexSearchHistory?.remember(value);
}

function applySearchFromHistory(term) {
  const value = String(term || "").trim();
  if (!value) return;
  searchInput.value = value;
  query = value;
  view = "discover";
  searchSequence++;
  loadingMore = false;
  loadMoreError = null;
  clearTimeout(searchTimer);
  searchRecent.hidden = true;
  searchResults = null;
  rememberSearch(value);
  searchTitles(query, searchSequence);
  searchInput.focus();
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function posterUrl(path, size = "w500") {
  if (typeof path !== "string") return "";
  if (/^\/[\w./-]+$/.test(path)) return `${TMDB_IMAGE_BASE}/${size}${path}`;
  try {
    const url = new URL(path);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

function posterImageMarkup(film) {
  const poster = posterUrl(film.posterPath);
  const backdrop = posterUrl(film.backdropPath);
  const primary = poster || backdrop;
  const fallback = poster && backdrop ? backdrop : "";
  if (!primary) return "";
  return `<img class="poster-image" src="${escapeHtml(primary)}"${fallback ? ` data-fallback="${escapeHtml(fallback)}"` : ""} alt="" aria-hidden="true" loading="lazy" decoding="async">`;
}

function requestArtworkForCard(card) {
  const mediaType = card.dataset.artworkType;
  const tmdbId = card.dataset.artworkId;
  const key = `${mediaType}:${tmdbId}`;
  if (!mediaType || !tmdbId || artworkRequests.has(key)) return;

  const request = requestApi(`/artwork/${encodeURIComponent(mediaType)}/${encodeURIComponent(tmdbId)}`)
    .then((artwork) => {
      const film = filmIndex.get(key);
      if (!film) return;
      film.posterPath = artwork.posterPath || "";
      film.backdropPath = artwork.backdropPath || "";
      for (const match of catalog.querySelectorAll("[data-artwork-key]")) {
        if (match.dataset.artworkKey !== key) continue;
        const imageMarkup = posterImageMarkup(film);
        if (!imageMarkup) continue;
        match.classList.remove("is-placeholder");
        const logo = match.querySelector(".poster-placeholder-logo");
        if (logo) logo.hidden = true;
        match.querySelector(".poster-image")?.remove();
        match.insertAdjacentHTML("afterbegin", imageMarkup);
      }
    })
    .catch((error) => {
      artworkRequests.delete(key);
      console.error(`Artwork lookup failed for ${key}:`, error.message);
    });
  artworkRequests.set(key, request);
}

function observeMissingArtwork() {
  const cards = catalog.querySelectorAll(".poster-art.is-placeholder[data-artwork-type]");
  if (!cards.length) return;
  if (!("IntersectionObserver" in window)) {
    cards.forEach(requestArtworkForCard);
    return;
  }
  if (!artworkObserver) {
    artworkObserver = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        requestArtworkForCard(entry.target);
      }
    }, { rootMargin: "300px" });
  }
  cards.forEach((card) => artworkObserver.observe(card));
}

let catalogRevealObserver;
function observeCatalogAnimations() {
  const cards = [...catalog.querySelectorAll(".poster-card")];
  if (!cards.length) return;
  if (document.documentElement.classList.contains("low-power-mode")) {
    cards.forEach((card) => card.classList.add("is-revealed"));
    catalog.querySelectorAll(".catalog-row").forEach((row) => row.classList.add("is-revealed"));
    return;
  }
  if (window.requestIdleCallback) {
    window.requestIdleCallback(() => cards.forEach((card, index) => {
      card.classList.add("catalog-reveal");
      card.style.transitionDelay = `${Math.min(index % 8, 7) * 35}ms`;
    }), { timeout: 300 });
  }
  if (!("IntersectionObserver" in window)) {
    cards.forEach((card) => card.classList.add("is-revealed"));
    return;
  }
  if (!catalogRevealObserver) {
    catalogRevealObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-revealed");
        observer.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: .12 });
  }
  cards.forEach((card, index) => {
    if (!card.classList.contains("catalog-reveal")) card.classList.add("catalog-reveal");
    if (!card.style.transitionDelay) card.style.transitionDelay = `${Math.min(index % 8, 7) * 35}ms`;
    catalogRevealObserver.observe(card);
  });
  observeCatalogRows();
}

let catalogRowObserver;
function observeCatalogRows() {
  const rows = [...catalog.querySelectorAll(".catalog-row")];
  if (!rows.length) return;
  if (document.documentElement.classList.contains("low-power-mode")) {
    rows.forEach((row) => row.classList.add("is-revealed"));
    return;
  }
  if (!("IntersectionObserver" in window)) {
    rows.forEach((row) => row.classList.add("is-revealed"));
    return;
  }
  if (!catalogRowObserver) {
    catalogRowObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-revealed");
        observer.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -10% 0px", threshold: .08 });
  }
  rows.forEach((row) => {
    row.classList.add("scroll-reveal");
    catalogRowObserver.observe(row);
  });
}

function getPublicApiCacheTtl(path) {
  if (path === "/public-config") return 5 * 60 * 1000;
  if (path === "/public-maintenance") return 30 * 1000;
  if (path === "/home") return 30 * 1000;
  if (path === "/community/top") return 60 * 1000;
  if (path.startsWith("/catalog?")) return 60 * 1000;
  if (path === "/providers") return 60 * 60 * 1000;
  if (path.startsWith("/providers/")) return 5 * 60 * 1000;
  if (path.startsWith("/search?")) return 30 * 1000;
  if (path.startsWith("/artwork/")) return 10 * 60 * 1000;
  if (path.startsWith("/details/")) return 5 * 60 * 1000;
  return 0;
}

async function requestApi(path, options = {}) {
  const { deduplicate = true, ...rawOptions } = options;
  const fetchOptions = withTvClientHeaders(rawOptions);
  const method = (fetchOptions.method || "GET").toUpperCase();
  const cacheTtlMs = method === "GET" && deduplicate ? getPublicApiCacheTtl(path) : 0;
  if (cacheTtlMs && typeof window.moviexRequestJson === "function" && !fetchOptions.headers) {
    return window.moviexRequestJson(`${API_BASE}${path}`, { cacheTtlMs });
  }
  if (method === "GET" && deduplicate) {
    requestApi.inflight ||= new Map();
    if (requestApi.inflight.has(path)) return requestApi.inflight.get(path);
  }
  const inflight = (async () => {
    const response = await fetch(`${API_BASE}${path}`, { credentials: "same-origin", ...fetchOptions });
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
  if (method === "GET" && deduplicate) requestApi.inflight.set(path, inflight);
  try {
    return await inflight;
  } finally {
    if (method === "GET" && deduplicate) requestApi.inflight.delete(path);
  }
}

function isTvConnectionClient() {
  return typeof location !== "undefined" && /^\/tv\/?$/.test(location.pathname || "");
}

function withTvClientHeaders(options) {
  if (!isTvConnectionClient()) return options;
  return {
    ...options,
    headers: { "X-MovieX-Client": "tv", ...(options.headers || {}) }
  };
}

function isProviderBrowseActive() {
  return Boolean(providerFilter) && !query && ["discover", "movies", "series"].includes(view);
}

function getProviderName(providerId = providerFilter) {
  const match = providerOptions.find((provider) => String(provider.id) === String(providerId));
  return match?.name || `Szolgáltatás #${providerId}`;
}

function syncProviderSelect() {
  if (!providerFilterSelect) return;
  if (providerFilter &&
      ![...providerFilterSelect.options].some((option) => option.value === providerFilter)) {
    const option = document.createElement("option");
    option.value = providerFilter;
    option.textContent = getProviderName(providerFilter);
    providerFilterSelect.append(option);
  }
  providerFilterSelect.value = providerFilter;
}

function getVisibleFilms() {
  const providerActive = isProviderBrowseActive();
  let items;
  if (providerActive) {
    const results = providerResults?.providerId === Number(providerFilter) ? providerResults.results : [];
    items = view === "movies"
      ? results.filter((film) => film.mediaType === "movie")
      : view === "series"
        ? results.filter((film) => film.mediaType === "tv")
        : results;
  } else {
    items = view === "saved"
      ? [...saved.values()]
      : view === "history"
        ? historyItems
      : query
        ? searchResults || []
        : view === "movies"
            ? uniqueFilms([
              ...(browseResultPages.movie.get(browsePages.movie) || homeData.movies),
              ...(browsePages.movie === 1 ? homeData.added.filter((film) => film.mediaType === "movie") : [])
            ])
          : view === "series"
              ? uniqueFilms([
                ...(browseResultPages.tv.get(browsePages.tv) || homeData.series),
                ...(browsePages.tv === 1 ? homeData.added.filter((film) => film.mediaType === "tv") : [])
              ])
            : allHomeFilms();
  }

  if (view !== "saved") {
    items = items.filter((item) => genre === "all" || item.genres.includes(genre));
  }
  if (view === "saved" && genre !== "all") {
    items = items.filter((item) => item.genres.includes(genre));
  }
  if (mood !== "all") {
    items = items.filter((item) => window.moviexRecommendations?.matchesMood(item, mood) ?? true);
  }
  const statusFilter = watchlistFilter?.value || "all";
  if (view === "saved" && statusFilter !== "all") {
    items = items.filter((item) => (item.listStatus || "want-to-watch") === statusFilter);
  }
  const typeFilter = catalogTypeFilter?.value || "all";
  if (typeFilter !== "all") items = items.filter((item) => item.mediaType === typeFilter);
  const minimumRating = Number(catalogRatingFilter?.value || 0);
  if (minimumRating > 0) {
    items = items.filter((item) => (Number.parseFloat(item.rating) || 0) >= minimumRating);
  }
  const yearFilter = catalogYearFilter?.value || "all";
  if (yearFilter !== "all") {
    items = items.filter((item) => window.moviexCatalogFilter.matchesYear(item.year, yearFilter));
  }
  items = [...items];
  const sortBy = catalogSort?.value || "recent";
  if (sortBy === "match") {
    const preferences = getUserGenrePreferences();
    items.sort((a, b) =>
      calculateMatchPercentage(b, preferences) - calculateMatchPercentage(a, preferences) ||
      (Number.parseFloat(b.rating) || 0) - (Number.parseFloat(a.rating) || 0));
  } else if (sortBy === "title") {
    items.sort((a, b) => a.title.localeCompare(b.title, "hu"));
  } else if (sortBy === "rating") {
    items.sort((a, b) => (Number.parseFloat(b.rating) || 0) - (Number.parseFloat(a.rating) || 0));
  } else if (sortBy === "year") {
    items.sort((a, b) => (b.year || "").localeCompare(a.year || ""));
  }
  return items;
}

function hasActiveFilterState() {
  return Boolean(query) || genre !== "all" || mood !== "all" || Boolean(providerFilter) ||
    view !== "discover" ||
    (catalogTypeFilter?.value || "all") !== "all" ||
    Number(catalogRatingFilter?.value || 0) > 0 ||
    (catalogYearFilter?.value || "all") !== "all" ||
    (catalogSort?.value || "recent") !== "recent";
}

function getActiveFilterEntries() {
  const entries = [];
  if (query) entries.push({ id: "query", label: `Keresés: „${query}”` });
  if (providerFilter) {
    entries.push({ id: "provider", label: `Szolgáltatás: ${getProviderName(providerFilter)}` });
  }
  if (genre !== "all") entries.push({ id: "genre", label: `Műfaj: ${genre}` });
  if (mood !== "all") entries.push({ id: "mood", label: `Hangulat: ${getMoodLabel(mood)}` });
  if (view === "saved") {
    if (watchlistFilter && watchlistFilter.value !== "all") {
      entries.push({
        id: "watchlist",
        label: `Lista állapota: ${watchlistFilter.selectedOptions[0]?.textContent || watchlistFilter.value}`
      });
    }
  }
  if (catalogTypeFilter && catalogTypeFilter.value !== "all") {
    entries.push({
      id: "type",
      label: `Típus: ${catalogTypeFilter.selectedOptions[0]?.textContent || catalogTypeFilter.value}`
    });
  }
  if (catalogRatingFilter && Number(catalogRatingFilter.value) > 0) {
    entries.push({ id: "rating", label: `Min. értékelés: ${catalogRatingFilter.value} pont` });
  }
  if (catalogYearFilter && catalogYearFilter.value !== "all") {
    entries.push({
      id: "year",
      label: `Év: ${catalogYearFilter.selectedOptions[0]?.textContent || catalogYearFilter.value}`
    });
  }
  if (catalogSort && catalogSort.value !== "recent") {
    entries.push({
      id: "sort",
      label: `Rendezés: ${catalogSort.selectedOptions[0]?.textContent || catalogSort.value}`
    });
  }
  return entries;
}

function renderActiveFilters() {
  const container = document.querySelector("#active-filters");
  if (!container) return;
  const entries = getActiveFilterEntries();
  container.hidden = entries.length === 0;
  if (!entries.length) {
    container.replaceChildren();
    return;
  }
  container.innerHTML = `<span class="active-filters-label">Aktív szűrők</span>${
    entries.map((entry) => `<button type="button" class="active-filter-chip" data-clear-filter="${escapeHtml(entry.id)}" aria-label="${escapeHtml(entry.label)} törlése">${escapeHtml(entry.label)} <span aria-hidden="true">×</span></button>`).join("")
  }<button type="button" class="active-filter-clear" data-clear-all-filters>Összes törlése</button><button type="button" class="copy-filter-link" data-copy-filter-link>🔗 Link másolása</button><button type="button" class="save-filter-preset" data-save-filter-preset>＋ Szűrő mentése</button>`;
}

function clearSingleFilter(filterId) {
  if (filterId === "query") {
    query = "";
    searchInput.value = "";
    searchSequence++;
    searchResults = null;
    searchPage = 1;
    searchTotalPages = 1;
    searchTotalResults = 0;
    loading = false;
    loadingMore = false;
    loadMoreError = null;
    clearTimeout(searchTimer);
    if (searchRecent) searchRecent.hidden = true;
  } else if (filterId === "provider") {
    providerFilter = "";
    providerResults = null;
    providerLoading = false;
    providerLoadMoreError = null;
    providerSequence++;
    syncProviderSelect();
  } else if (filterId === "genre") {
    genre = "all";
  } else if (filterId === "mood") {
    mood = "all";
  } else if (filterId === "watchlist") {
    watchlistFilter.value = "all";
  } else if (filterId === "type") {
    catalogTypeFilter.value = "all";
  } else if (filterId === "rating") {
    catalogRatingFilter.value = "0";
  } else if (filterId === "year") {
    catalogYearFilter.value = "all";
  } else if (filterId === "sort") {
    catalogSort.value = "recent";
  } else {
    return;
  }
  if (!homeLoaded) {
    loadHome();
    return;
  }
  apiError = null;
  render();
}

function resetFiltersAndSearch({ focusSearch = false } = {}) {
  genre = "all";
  mood = "all";
  providerFilter = "";
  providerResults = null;
  providerLoading = false;
  providerLoadMoreError = null;
  providerSequence++;
  syncProviderSelect();
  query = "";
  view = "discover";
  searchInput.value = "";
  watchlistFilter.value = "all";
  catalogTypeFilter.value = "all";
  catalogRatingFilter.value = "0";
  catalogSort.value = "recent";
  catalogYearFilter.value = "all";
  searchResults = null;
  searchPage = 1;
  searchTotalPages = 1;
  searchTotalResults = 0;
  searchSequence++;
  loadingMore = false;
  loadMoreError = null;
  clearTimeout(searchTimer);
  if (searchRecent) searchRecent.hidden = true;
  if (!homeLoaded) {
    loadHome();
  } else {
    apiError = null;
    render();
  }
  if (focusSearch) searchInput.focus();
}

function loadFilterPresets() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FILTER_PRESETS_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((preset) => preset && typeof preset.id === "string" && typeof preset.name === "string" &&
        preset.filters && typeof preset.filters === "object")
      .slice(0, MAX_FILTER_PRESETS)
      .map((preset) => ({
        id: preset.id.slice(0, 60),
        name: preset.name.trim().slice(0, 40),
        filters: preset.filters
      }))
      .filter((preset) => preset.name);
  } catch {
    return [];
  }
}

function persistFilterPresets() {
  try {
    localStorage.setItem(FILTER_PRESETS_KEY, JSON.stringify(filterPresets));
  } catch {
    showToast("A mentett szűrőket most nem sikerült eltárolni.");
  }
}

function captureCurrentFilters() {
  return {
    view,
    genre,
    mood,
    provider: providerFilter,
    query: query.slice(0, 100),
    watchlist: watchlistFilter?.value || "all",
    type: catalogTypeFilter?.value || "all",
    rating: catalogRatingFilter?.value || "0",
    year: catalogYearFilter?.value || "all",
    sort: catalogSort?.value || "recent"
  };
}

function applyFilterState(filters = {}) {
  const normalized = window.moviexCatalogFilter?.normalizeFilters
    ? window.moviexCatalogFilter.normalizeFilters(filters)
    : filters;
  view = normalized.view || "discover";
  genre = normalized.genre || "all";
  mood = normalized.mood || "all";
  providerFilter = normalized.provider || "";
  providerLoadMoreError = null;
  query = typeof normalized.query === "string" ? normalized.query.slice(0, 100) : "";
  searchInput.value = query;
  watchlistFilter.value = normalized.watchlist || "all";
  catalogTypeFilter.value = normalized.type || "all";
  catalogRatingFilter.value = String(normalized.rating || "0");
  const yearSelect = catalogYearFilter;
  const yearValue = String(normalized.year || "all");
  if (yearValue !== "all" && ![...yearSelect.options].some((option) => option.value === yearValue)) {
    const option = document.createElement("option");
    option.value = yearValue;
    option.textContent = yearValue;
    yearSelect.append(option);
  }
  yearSelect.value = yearValue;
  catalogSort.value = normalized.sort || "recent";
  if (providerFilter && (query || !["discover", "movies", "series"].includes(view))) {
    providerFilter = "";
    providerResults = null;
    providerLoading = false;
    providerLoadMoreError = null;
    providerSequence++;
  }
  syncProviderSelect();
  if (providerFilter) {
    providerResults = null;
    void loadProviderTitles(false);
  } else {
    providerSequence++;
    providerResults = null;
    providerLoading = false;
  }
}

function copyFilterLink() {
  if (!hasActiveFilterState()) {
    showToast("Nincs aktív szűrő, amit megoszthatnál.");
    return Promise.resolve();
  }
  const queryString = window.moviexCatalogFilter?.buildFilterQuery
    ? window.moviexCatalogFilter.buildFilterQuery(captureCurrentFilters())
    : "";
  const url = new URL(location.href);
  url.search = queryString ? `?${queryString}` : "";
  url.hash = "";
  if (!navigator.clipboard?.writeText) {
    showToast("A link másolása nem támogatott ebben a böngészőben.");
    return Promise.resolve();
  }
  return navigator.clipboard.writeText(url.toString())
    .then(() => showToast("A szűrt nézet linkje a vágólapra másolva."))
    .catch(() => showToast("A link másolása nem támogatott ebben a böngészőben."));
}

function restoreFiltersFromUrl() {
  const filters = window.moviexCatalogFilter?.parseFilterQuery?.(location.search);
  if (!filters) return null;
  applyFilterState(filters);
  return filters;
}

function applyFilterPreset(presetId) {
  const preset = filterPresets.find((item) => item.id === presetId);
  if (!preset) return;
  applyFilterState(preset.filters || {});
  const normalizedQuery = query;
  searchResults = null;
  searchPage = 1;
  searchTotalPages = 1;
  searchTotalResults = 0;
  searchSequence++;
  loading = false;
  loadingMore = false;
  loadMoreError = null;
  clearTimeout(searchTimer);
  if (searchRecent) searchRecent.hidden = true;
  const searchableView = ["discover", "movies", "series"].includes(view);
  if (query && searchableView) {
    if (!homeLoaded) {
      loadHome().then(() => {
        if (query === normalizedQuery) searchTitles(query, ++searchSequence);
      });
    } else {
      searchTitles(query, ++searchSequence);
    }
  } else if (!homeLoaded) {
    loadHome();
  } else {
    apiError = null;
    render();
  }
  showToast(`„${preset.name}” szűrő betöltve.`);
}

function renderFilterPresets() {
  const container = document.querySelector("#filter-presets");
  if (!container) return;
  container.hidden = filterPresets.length === 0;
  if (!filterPresets.length) {
    container.replaceChildren();
    return;
  }
  container.innerHTML = `<span class="filter-presets-label">Mentett szűrők</span>${
    filterPresets.map((preset) => `<span class="filter-preset-item">
      <button type="button" class="filter-preset-chip" data-apply-preset="${escapeHtml(preset.id)}">${escapeHtml(preset.name)}</button>
      <button type="button" class="filter-preset-remove" data-delete-preset="${escapeHtml(preset.id)}" aria-label="${escapeHtml(preset.name)} szűrő törlése">×</button>
    </span>`).join("")
  }<button type="button" class="filter-preset-clear" data-clear-presets>Összes törlése</button>`;
}

function renderProviderOptions() {
  if (!providerFilterSelect) return;
  const current = providerFilter;
  providerFilterSelect.replaceChildren();
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = "Minden szolgáltatás";
  providerFilterSelect.append(defaultOption);
  for (const provider of providerOptions) {
    if (!provider || !Number.isSafeInteger(Number(provider.id)) || typeof provider.name !== "string") continue;
    const option = document.createElement("option");
    option.value = String(provider.id);
    option.textContent = provider.name.trim();
    providerFilterSelect.append(option);
  }
  providerFilter = current;
  syncProviderSelect();
  if (homeLoaded) render();
}

async function loadProviderOptions() {
  try {
    const result = await requestApi("/providers");
    providerOptions = Array.isArray(result.providers)
      ? result.providers.filter((provider) => provider && Number.isSafeInteger(Number(provider.id)) &&
        typeof provider.name === "string" && provider.name.trim())
      : [];
    renderProviderOptions();
    if (providerFilter && !providerResults && !providerLoading && homeLoaded) {
      void loadProviderTitles(false);
    }
  } catch (error) {
    console.warn("A szolgáltatások listája nem tölthető be:", error.message);
  }
}

async function loadProviderTitles(append = false) {
  const providerId = providerFilter;
  if (!providerId) {
    providerResults = null;
    providerLoading = false;
    providerLoadMoreError = null;
    providerSequence++;
    render();
    return;
  }
  if (providerLoading && append) return;
  const sameProvider = providerResults?.providerId === Number(providerId);
  const page = append && sameProvider ? providerResults.page + 1 : 1;
  if (append && sameProvider && page > providerResults.totalPages) return;
  const sequence = ++providerSequence;
  providerLoading = true;
  providerLoadMoreError = null;
  render();
  try {
    const result = await requestApi(`/providers/${encodeURIComponent(providerId)}/titles?page=${page}`);
    if (sequence !== providerSequence || String(providerFilter) !== String(providerId)) return;
    const incoming = Array.isArray(result.results) ? result.results : [];
    rememberFilms(incoming);
    providerResults = {
      providerId: Number(providerId),
      results: append && providerResults?.providerId === Number(providerId)
        ? uniqueFilms([...providerResults.results, ...incoming])
        : incoming,
      page: Number(result.page) || page,
      totalPages: Math.max(1, Number(result.totalPages) || 1),
      totalResults: Math.max(0, Number(result.totalResults) || 0)
    };
  } catch (error) {
    if (sequence === providerSequence) providerLoadMoreError = error.message;
  } finally {
    if (sequence === providerSequence) {
      providerLoading = false;
      render();
    }
  }
}

function renderProviderBrowseInfo() {
  const container = document.querySelector("#provider-browse-info");
  if (!container) return;
  if (!isProviderBrowseActive()) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }
  const provider = providerOptions.find((item) => String(item.id) === String(providerFilter));
  const results = providerResults?.providerId === Number(providerFilter) ? providerResults : null;
  const logo = posterUrl(provider?.logoPath || "", "w92");
  const summary = results
    ? `${results.results.length} betöltött cím · ${results.totalResults} találat`
    : providerLoading ? "Válogatás betöltése…" : "Nincs betöltött találat.";
  const hasMore = results && results.page < results.totalPages;
  container.hidden = false;
  container.innerHTML = `${logo ? `<img src="${escapeHtml(logo)}" alt="">` : ""}
    <span><strong>${escapeHtml(getProviderName(providerFilter))}</strong> · ${escapeHtml(summary)}</span>
    ${providerLoadMoreError ? `<span class="catalog-more-error" role="alert">${escapeHtml(providerLoadMoreError)}</span>` : ""}
    ${hasMore ? `<button type="button" class="button button-quiet" data-provider-more${providerLoading ? " disabled" : ""}>${providerLoading ? "Betöltés…" : "Továbbiak"}</button>` : ""}`;
  const moreButton = container.querySelector("[data-provider-more]");
  if (moreButton) moreButton.addEventListener("click", () => void loadProviderTitles(true));
}

function openFilterPresetDialog() {
  if (!hasActiveFilterState()) {
    showToast("Nincs aktív szűrő, amit menthetnél.");
    return;
  }
  const dialogElement = document.querySelector("#filter-preset-dialog");
  const input = document.querySelector("#filter-preset-name");
  if (!dialogElement || !input) return;
  const suggestion = query
    ? `Keresés: ${query}`
    : mood !== "all"
      ? getMoodLabel(mood)
      : genre !== "all"
        ? `${genre} válogatás`
        : view === "movies" ? "Csak filmek"
          : view === "series" ? "Csak sorozatok"
            : view === "saved" ? "Saját listám" : "Mentett szűrő";
  input.value = suggestion.slice(0, 40);
  if (!dialogElement.open) dialogElement.showModal();
  input.focus();
  input.select();
}

function saveFilterPresetFromForm() {
  const input = document.querySelector("#filter-preset-name");
  const name = (input?.value || "").trim().slice(0, 40);
  if (!name) {
    input?.reportValidity?.();
    return;
  }
  const filters = captureCurrentFilters();
  const existing = filterPresets.find((item) =>
    item.name.toLocaleLowerCase("hu") === name.toLocaleLowerCase("hu"));
  if (existing) {
    existing.filters = filters;
  } else {
    filterPresets.unshift({
      id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      filters
    });
  }
  filterPresets = filterPresets.slice(0, MAX_FILTER_PRESETS);
  persistFilterPresets();
  document.querySelector("#filter-preset-dialog")?.close();
  renderFilterPresets();
  showToast(existing ? `„${name}” szűrő frissítve.` : `„${name}” szűrő elmentve.`);
}

function deleteFilterPreset(presetId) {
  const before = filterPresets.length;
  filterPresets = filterPresets.filter((item) => item.id !== presetId);
  if (filterPresets.length === before) return;
  persistFilterPresets();
  renderFilterPresets();
  showToast("A mentett szűrő törölve.");
}

function clearFilterPresets() {
  if (!filterPresets.length) return;
  filterPresets = [];
  persistFilterPresets();
  renderFilterPresets();
  showToast("Mentett szűrők törölve.");
}

function watchlistStatusControl(film) {
  if (view !== "saved") return "";
  const status = film.listStatus || "want-to-watch";
  return `<label class="watchlist-status-control">
    <span class="sr-only">„${escapeHtml(film.title)}” állapota a saját listádban</span>
    <select data-watchlist-status="${escapeHtml(film.key)}" aria-label="„${escapeHtml(film.title)}” állapota">
      <option value="want-to-watch"${status === "want-to-watch" ? " selected" : ""}>Megnézendő</option>
      <option value="watching"${status === "watching" ? " selected" : ""}>Elkezdtem</option>
      <option value="watched"${status === "watched" ? " selected" : ""}>Megnéztem</option>
    </select>
  </label>`;
}

function cardMarkup(film, options = {}) {
  const rank = Number.isInteger(options.rank) && options.rank > 0 ? options.rank : 0;
  const isSaved = saved.has(film.key);
  const progress = watchProgress.get(watchProgressKey(film.mediaType, film.tmdbId));
  const episodeAlreadyWatched = progress?.mediaType === "tv" &&
    progress.seasonNumber !== null && progress.episodeNumber !== null &&
    watchedEpisodes.has(watchedEpisodeKey(progress.tmdbId, progress.seasonNumber, progress.episodeNumber));
  const resumeButton = currentUser && progress && !episodeAlreadyWatched
    ? `<button class="card-resume" data-continue-watch="${escapeHtml(film.key)}" aria-label="„${escapeHtml(film.title)}” folytatása innen: ${formatPlaybackPosition(progress.positionSeconds)}">▶ Folytatás</button>`
    : "";
  const poster = posterUrl(film.posterPath) || posterUrl(film.backdropPath);
  const image = posterImageMarkup(film);
  const artworkAttributes = film.isCustom ? ""
    : `data-artwork-key="${escapeHtml(film.key)}" data-artwork-type="${escapeHtml(film.mediaType)}" data-artwork-id="${escapeHtml(film.tmdbId)}"`;
  const genres = film.genres.map(escapeHtml).join(" · ") || film.type;
  const rankMarkup = rank ? `<span class="card-rank" aria-hidden="true">${rank}</span>` : "";
  const rankLabel = rank ? `${rank}. helyezés, ` : "";
  return `<article class="poster-card${rank ? " has-rank" : ""}">
    <button class="card-open" data-card-open="${escapeHtml(film.key)}" aria-label="${escapeHtml(`${rankLabel}${film.title}, ${film.year || "év nélkül"}, ${film.type}, ${film.rating} pont`)}">
      <div class="poster-art${poster ? "" : " is-placeholder"}" ${artworkAttributes}>
        ${image}
        <span class="poster-placeholder-logo" aria-hidden="true"${poster ? " hidden" : ""}>M</span>
        <span class="poster-type">${escapeHtml(film.type.toLocaleUpperCase("hu"))}</span>
        <span class="poster-title-art">${escapeHtml(film.title)}</span>
        ${rankMarkup}
      </div>
      <span class="poster-info"><span class="poster-name">${escapeHtml(film.title)}</span><span class="poster-meta"><span>${escapeHtml(film.year || "—")}</span><span>${escapeHtml(genres)}</span><span class="poster-rating">★ ${escapeHtml(film.rating)}</span></span></span>
    </button>
    <button class="save-button${isSaved ? " is-saved" : ""}" data-save="${escapeHtml(film.key)}" aria-label="${isSaved ? "Eltávolítás a saját listából" : "Hozzáadás a saját listához"}" aria-pressed="${isSaved}">${isSaved ? "✓" : "+"}</button>
    ${resumeButton}
    ${watchlistStatusControl(film)}
  </article>`;
}

function getUserGenrePreferences() {
  if (!window.moviexRecommendations) return new Map();
  return window.moviexRecommendations.buildGenrePreferences({
    saved: [...saved.values()],
    history: historyItems,
    progress: [...watchProgress.values()].map((item) => item.record).filter(Boolean),
    favoriteGenres: settings.favoriteGenres || []
  });
}

function calculateMatchPercentage(film, preferences = getUserGenrePreferences()) {
  if (!window.moviexRecommendations) return 0;
  return window.moviexRecommendations.calculateMatchPercentage(film, preferences);
}

function getSimilarTitles(film, limit = 8) {
  if (!window.moviexRecommendations) return [];
  return window.moviexRecommendations.getSimilarTitles(film, allHomeFilms(), limit);
}

function renderDialogMatch(film) {
  const element = document.querySelector("#dialog-match");
  if (!element) return;
  if (!film || !window.moviexRecommendations) {
    element.hidden = true;
    return;
  }
  const preferences = getUserGenrePreferences();
  const percentage = calculateMatchPercentage(film, preferences);
  const favoriteGenre = (film.genres || []).find((genre) =>
    preferences.has(window.moviexRecommendations.normalizeGenre(genre)));
  element.textContent = `${percentage}% egyezés${favoriteGenre ? ` · kedvenc műfaj: ${favoriteGenre}` : ""}`;
  element.hidden = false;
}

function renderSimilarTitles(film) {
  const section = document.querySelector("#dialog-similar");
  const list = document.querySelector("#dialog-similar-list");
  if (!section || !list) return;
  list.replaceChildren();
  if (!film) {
    section.hidden = true;
    return;
  }
  const similar = getSimilarTitles(film);
  if (!similar.length) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  for (const item of similar) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "similar-card";
    button.dataset.cardOpen = item.key;
    button.setAttribute("aria-label", `${item.title}, ${item.year || "év nélkül"}, ${item.type}, ${item.rating} pont`);
    const artwork = document.createElement("span");
    artwork.className = "similar-art";
    const poster = posterUrl(item.posterPath, "w342") || posterUrl(item.backdropPath, "w342");
    if (poster) {
      const image = document.createElement("img");
      image.src = poster;
      image.alt = "";
      image.loading = "lazy";
      image.decoding = "async";
      artwork.append(image);
    } else {
      artwork.classList.add("is-placeholder");
      artwork.textContent = "M";
    }
    const name = document.createElement("strong");
    name.textContent = item.title;
    const meta = document.createElement("span");
    meta.className = "similar-meta";
    meta.textContent = `${item.year || "—"} · ★ ${item.rating}`;
    button.append(artwork, name, meta);
    list.append(button);
  }
}

function renderDialogCredits(credits = {}) {
  const section = document.querySelector("#dialog-cast");
  const list = document.querySelector("#dialog-cast-list");
  if (!section || !list) return;
  list.replaceChildren();
  const crew = Array.isArray(credits.crew) ? credits.crew : [];
  const cast = Array.isArray(credits.cast) ? credits.cast : [];
  const people = [
    ...crew.map((person) => ({ ...person, meta: person.role || "Alkotó" })),
    ...cast.map((person) => ({ ...person, meta: person.character || "Szereplő" }))
  ].filter((person) => person && typeof person.name === "string" && person.name.trim());
  if (!people.length) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  for (const person of people) {
    const card = document.createElement("div");
    card.className = "cast-card";
    const avatar = document.createElement("span");
    avatar.className = "cast-avatar";
    const profile = posterUrl(person.profilePath, "w185");
    if (profile) {
      const image = document.createElement("img");
      image.src = profile;
      image.alt = "";
      image.loading = "lazy";
      image.decoding = "async";
      avatar.append(image);
    } else {
      avatar.textContent = person.name.trim().charAt(0).toLocaleUpperCase("hu");
    }
    const name = document.createElement("strong");
    name.textContent = person.name.trim();
    const meta = document.createElement("span");
    meta.textContent = person.meta;
    card.append(avatar, name, meta);
    list.append(card);
  }
}

function renderDialogProviders(providers) {
  const section = document.querySelector("#dialog-providers");
  const list = document.querySelector("#dialog-provider-list");
  const link = document.querySelector("#dialog-provider-link");
  const note = document.querySelector("#dialog-provider-note");
  if (!section || !list) return;
  list.replaceChildren();
  if (link) {
    link.hidden = true;
    link.removeAttribute("href");
  }
  if (note) note.textContent = "";
  if (!providers || typeof providers !== "object") {
    section.hidden = true;
    return;
  }
  const groups = [
    ["flatrate", "Előfizetéssel"],
    ["free", "Ingyenesen"],
    ["ads", "Reklámokkal"],
    ["rent", "Kölcsönzésre"],
    ["buy", "Megvásárlásra"]
  ];
  for (const [key, label] of groups) {
    const items = Array.isArray(providers[key]) ? providers[key] : [];
    if (!items.length) continue;
    const row = document.createElement("div");
    row.className = "provider-group";
    const title = document.createElement("span");
    title.className = "provider-group-label";
    title.textContent = label;
    const chips = document.createElement("div");
    chips.className = "provider-chips";
    for (const provider of items) {
      if (!provider || typeof provider.name !== "string" || !provider.name.trim()) continue;
      const providerId = Number(provider.id);
      const canBrowseProvider = Number.isSafeInteger(providerId) && providerId > 0;
      const chip = document.createElement(canBrowseProvider ? "button" : "span");
      chip.className = "provider-chip";
      if (canBrowseProvider) {
        chip.type = "button";
        chip.dataset.providerLink = String(providerId);
        chip.title = `Filmek és sorozatok a(z) ${provider.name.trim()} szolgáltatásnál`;
      }
      const logo = posterUrl(provider.logoPath, "w92");
      if (logo) {
        const image = document.createElement("img");
        image.className = "provider-logo";
        image.src = logo;
        image.alt = "";
        image.loading = "lazy";
        image.decoding = "async";
        chip.append(image);
      }
      const name = document.createElement("span");
      name.textContent = provider.name.trim();
      chip.append(name);
      chips.append(chip);
    }
    if (!chips.children.length) continue;
    row.append(title, chips);
    list.append(row);
  }
  if (!list.children.length) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  if (link && typeof providers.link === "string" &&
      /^https:\/\/(?:www\.)?themoviedb\.org\//.test(providers.link)) {
    link.href = providers.link;
    link.hidden = false;
  }
  if (note) {
    const region = typeof providers.region === "string" && /^[A-Z]{2}$/.test(providers.region)
      ? providers.region : "nemzetközi";
    note.textContent = `Az elérhetőség a(z) ${region} régióra vonatkozik, és idővel változhat. Adatok: TMDB / JustWatch.`;
  }
}

function getMoodLabel(moodId) {
  const moodDefinition = window.moviexRecommendations?.getMood(moodId);
  return moodDefinition ? `${moodDefinition.icon} ${moodDefinition.label}` : "";
}

function getPickerCandidates({ type = "all", moodId = "all", minRating = 0, savedOnly = false, unseenOnly = false, excludeKey = "" } = {}) {
  let items = savedOnly ? [...saved.values()] : allHomeFilms();
  items = items.filter((film) => film?.key && film.key !== excludeKey);
  if (unseenOnly) {
    items = items.filter((film) => {
      if (watchProgress.has(watchProgressKey(film.mediaType, film.tmdbId))) return false;
      const savedEntry = saved.get(film.key);
      return !savedEntry || savedEntry.listStatus !== "watched";
    });
  }
  if (type === "movie" || type === "tv") {
    items = items.filter((film) => film.mediaType === type);
  }
  if (moodId !== "all") {
    items = items.filter((film) => window.moviexRecommendations?.matchesMood(film, moodId) ?? true);
  }
  if (Number(minRating) > 0) {
    items = items.filter((film) => (Number.parseFloat(film.rating) || 0) >= Number(minRating));
  }
  return items;
}

function choosePickerCandidate(pool) {
  if (!pool.length) return null;
  const preferences = getUserGenrePreferences();
  const ranked = [...pool].sort((left, right) =>
    calculateMatchPercentage(right, preferences) - calculateMatchPercentage(left, preferences) ||
    (Number.parseFloat(right.rating) || 0) - (Number.parseFloat(left.rating) || 0));
  const shortlist = ranked.slice(0, Math.min(12, ranked.length));
  return shortlist[Math.floor(Math.random() * shortlist.length)];
}

function renderMoviePick() {
  const result = document.querySelector("#pick-result");
  const submit = document.querySelector("#pick-submit");
  if (!result) return;
  const options = {
    type: document.querySelector("#pick-type")?.value || "all",
    moodId: document.querySelector("#pick-mood")?.value || "all",
    minRating: Number(document.querySelector("#pick-rating")?.value || 0),
    savedOnly: Boolean(document.querySelector("#pick-saved-only")?.checked),
    unseenOnly: Boolean(document.querySelector("#pick-unseen")?.checked)
  };
  let candidates = getPickerCandidates({ ...options, excludeKey: pickerLastKey });
  if (!candidates.length) candidates = getPickerCandidates(options);
  if (!candidates.length) {
    pickerLastKey = "";
    result.hidden = false;
    result.innerHTML = `<p class="pick-empty">${escapeHtml(
      options.savedOnly && !saved.size
        ? "A saját listád még üres. Ments el néhány címet, vagy vedd ki a „Csak a saját listámból” jelölőt."
        : options.unseenOnly
          ? "Ezekkel a feltételekkel nincs olyan cím, amit még nem láttál. Vedd ki a „Csak amit még nem láttam” jelölőt, vagy lazíts a szűrőkön."
          : "Ezekkel a feltételekkel most nincs találat. Próbálj lazábban szűrni, vagy válassz másik hangulatot."
    )}</p>`;
    if (submit) submit.textContent = "🎲 Válassz nekem egyet";
    return;
  }
  const chosen = choosePickerCandidate(candidates);
  pickerLastKey = chosen.key;
  const poster = posterUrl(chosen.posterPath, "w342") || posterUrl(chosen.backdropPath, "w342");
  const match = calculateMatchPercentage(chosen);
  const typeLabel = chosen.type || (chosen.mediaType === "tv" ? "Sorozat" : "Film");
  const description = chosen.description || "Ehhez a címhez még nincs magyar leírás.";
  const shortDescription = description.length > 190 ? `${description.slice(0, 187).trimEnd()}…` : description;
  result.hidden = false;
  result.innerHTML = `
    <div class="pick-result-art${poster ? "" : " is-placeholder"}">
      ${poster ? `<img src="${escapeHtml(poster)}" alt="" loading="lazy" decoding="async">` : '<span aria-hidden="true">M</span>'}
    </div>
    <div class="pick-result-copy">
      <p class="eyebrow">${escapeHtml(typeLabel)} · ${escapeHtml(chosen.year || "—")} · ★ ${escapeHtml(chosen.rating)}</p>
      <h3>${escapeHtml(chosen.title)}</h3>
      <p class="pick-result-match">${match}% egyezés</p>
      <p class="pick-result-description">${escapeHtml(shortDescription)}</p>
      <button type="button" class="button button-primary" data-pick-details="${escapeHtml(chosen.key)}">Részletek</button>
    </div>`;
  if (submit) submit.textContent = "🎲 Új ötlet";
}

function openMoviePicker() {
  const dialogElement = document.querySelector("#pick-dialog");
  if (!dialogElement) return;
  const moodSelect = document.querySelector("#pick-mood");
  if (moodSelect && mood !== "all") moodSelect.value = mood;
  if (!dialogElement.open) dialogElement.showModal();
  renderMoviePick();
}

function prefetchFilmDetails(key) {
  if (!key || prefetchedDetailKeys.has(key) || document.hidden) return;
  const film = filmIndex.get(key) || saved.get(key);
  if (!film) return;
  prefetchedDetailKeys.add(key);
  const load = () => {
    void requestApi(`/details/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`).catch(() => {});
    if (currentUser) {
      void requestApi(`/video-links/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}${film.mediaType === "tv" ? "?scope=title" : ""}`).catch(() => {});
    }
  };
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(load, { timeout: 600 });
  else setTimeout(load, 80);
}

function scheduleFilmDetailsPrefetch(key) {
  if (!key || prefetchedDetailKeys.has(key)) return;
  detailPrefetchKey = key;
  clearTimeout(detailPrefetchTimer);
  detailPrefetchTimer = setTimeout(() => {
    if (detailPrefetchKey) prefetchFilmDetails(detailPrefetchKey);
  }, 160);
}

function getPersonalizedRecommendations() {
  const preferences = getUserGenrePreferences();
  if (!preferences.size) return [];
  const seen = new Set();
  const sources = uniqueFilms([
    ...saved.values(),
    ...historyItems,
    ...[...watchProgress.values()].map((item) => item.record).filter(Boolean)
  ]);
  for (const film of sources) seen.add(film.key);
  return allHomeFilms()
    .filter((film) => !seen.has(film.key))
    .map((film) => ({
      film,
      score: (film.genres || []).reduce((total, item) =>
        total + (preferences.get(String(item).toLocaleLowerCase("hu")) || 0), 0)
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score ||
      (Number.parseFloat(b.film.rating) || 0) - (Number.parseFloat(a.film.rating) || 0))
    .slice(0, 12)
    .map((item) => item.film);
}

function getLocalDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getDailyPickFilm() {
  if (!homeLoaded || !window.moviexRecommendations?.pickDailyTitle) return null;
  const unseen = getUnseenRecommendations();
  const personalized = getPersonalizedRecommendations();
  const pool = unseen.length >= 3 ? unseen : personalized.length ? personalized : allHomeFilms();
  if (!pool.length) return null;
  return window.moviexRecommendations.pickDailyTitle(pool, `${getLocalDateKey()}:${pool.length}`);
}

function renderDailyPick() {
  const section = document.querySelector("#daily-pick");
  const card = document.querySelector("#daily-pick-card");
  if (!section || !card) return;
  const film = loading || hasActiveFilterState() ? null : getDailyPickFilm();
  card.replaceChildren();
  if (!film) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  const percentage = calculateMatchPercentage(film);
  const poster = posterUrl(film.posterPath, "w500") || posterUrl(film.backdropPath, "w500");
  const isSaved = saved.has(film.key);
  const description = film.description || "Ehhez a címhez még nincs magyar leírás.";
  const shortDescription = description.length > 180 ? `${description.slice(0, 177).trimEnd()}…` : description;
  const genres = (film.genres || []).slice(0, 3).map(escapeHtml).join(" · ") || escapeHtml(film.type || "");
  card.innerHTML = `
    <div class="daily-pick-art${poster ? "" : " is-placeholder"}">
      ${poster ? `<img src="${escapeHtml(poster)}" alt="" loading="lazy" decoding="async">` : '<span aria-hidden="true">M</span>'}
    </div>
    <div class="daily-pick-copy">
      <p class="eyebrow">${escapeHtml(film.type || "Cím")} · ${escapeHtml(film.year || "—")} · ★ ${escapeHtml(film.rating)}</p>
      <h3>${escapeHtml(film.title)}</h3>
      <p class="daily-pick-meta">${percentage}% egyezés az ízléseddel</p>
      <p class="daily-pick-genres">${genres}</p>
      <p class="daily-pick-description">${escapeHtml(shortDescription)}</p>
      <div class="daily-pick-actions">
        <button type="button" class="button button-primary" data-details="${escapeHtml(film.key)}">Részletek</button>
        <button type="button" class="button button-quiet" data-save="${escapeHtml(film.key)}">${isSaved ? "✓ Saját listámban" : "＋ Saját listámhoz"}</button>
      </div>
    </div>`;
}

function getUnseenRecommendations() {
  if (!historyItems.length && !saved.size && !watchProgress.size) return [];
  const seen = new Set(historyItems.map((item) => item.key));
  for (const [key, item] of saved) {
    if (item.listStatus === "watched") seen.add(key);
  }
  for (const item of watchProgress.values()) {
    seen.add(item.record?.key || `${item.mediaType}:${item.tmdbId}`);
  }
  const preferences = getUserGenrePreferences();
  const items = allHomeFilms()
    .filter((film) => film?.key && !seen.has(film.key))
    .map((film) => ({
      film,
      match: calculateMatchPercentage(film, preferences),
      rating: Number.parseFloat(film.rating) || 0
    }))
    .filter((entry) => entry.match >= 60 || entry.rating >= 7.5)
    .sort((left, right) => right.match - left.match || right.rating - left.rating)
    .slice(0, 12)
    .map((entry) => entry.film);
  return items.length >= 3 ? items : [];
}

function getRewatchTitles() {
  if (!window.moviexLibrary?.getWatchedTitles) return [];
  return window.moviexLibrary.getWatchedTitles([...saved.values()], 12);
}

function getBecauseYouWatched() {
  if (!window.moviexLibrary?.pickTasteAnchor || !window.moviexRecommendations?.getSimilarTitles) return null;
  const anchor = window.moviexLibrary.pickTasteAnchor(historyItems, [...saved.values()]);
  if (!anchor) return null;
  const items = window.moviexRecommendations.getSimilarTitles(anchor, allHomeFilms(), 12)
    .filter((film) => film.key !== anchor.key);
  return items.length ? { anchor, items } : null;
}

function catalogPaginationMarkup(type) {
  const currentPage = browsePages[type];
  const totalPages = Math.max(1, browseTotalPages[type]);
  const pageNumbers = new Set([1, totalPages]);
  for (let page = currentPage - 2; page <= currentPage + 2; page++) {
    if (page > 1 && page < totalPages) pageNumbers.add(page);
  }

  let previousPage = 0;
  const pageButtons = [...pageNumbers].sort((a, b) => a - b).map((page) => {
    const gap = page - previousPage;
    previousPage = page;
    return `${gap > 1 ? '<span class="pagination-ellipsis" aria-hidden="true">…</span>' : ""}
      <button type="button" class="page-number${page === currentPage ? " is-current" : ""}"
        data-catalog-page="${page}"${page === currentPage || loadingMore ? " disabled" : ""}
        ${page === currentPage ? 'aria-current="page"' : ""}>${page}</button>`;
  }).join("");
  const additionalTitles = homeData.added.filter((film) => film.mediaType === type).length;
  const totalResults = browseTotalResults[type] + additionalTitles;
  const label = type === "movie" ? "filmek" : "sorozatok";
  return `<nav class="catalog-pagination" aria-label="${label} lapozása" aria-busy="${loadingMore}">
    <p>${loadingMore ? "Oldal betöltése…" : `Oldal: ${currentPage} / ${totalPages} · ${totalResults} ${label}`}</p>
    ${loadMoreError ? `<p class="catalog-more-error" role="alert">${escapeHtml(loadMoreError)}</p>` : ""}
    <div class="catalog-page-buttons">
      <button type="button" class="page-step" data-catalog-page="${currentPage - 1}"${currentPage <= 1 || loadingMore ? " disabled" : ""}>← Előző</button>
      ${pageButtons}
      <button type="button" class="page-step" data-catalog-page="${currentPage + 1}"${currentPage >= totalPages || loadingMore ? " disabled" : ""}>Következő →</button>
    </div>
  </nav>`;
}

function renderHero(film) {
  const title = document.querySelector("#hero-title");
  const description = document.querySelector("#hero-description");
  const meta = document.querySelector("#hero-meta");
  const details = document.querySelector("#hero-details");
  const save = document.querySelector("#hero-save");
  const image = document.querySelector("#hero-image");

  if (!film) {
    title.textContent = loading ? "Filmek az adatbázisból" : "A katalógus most nem érhető el";
    description.textContent = loading ? "Kapcsolódás a filmes adatbázishoz…" : "Ellenőrizd a TMDB API beállításait.";
    meta.hidden = true;
    details.disabled = true;
    save.disabled = true;
    delete details.dataset.details;
    delete save.dataset.save;
    image.hidden = true;
    image.removeAttribute("src");
    image.alt = "";
    return;
  }

  title.textContent = film.title;
  description.textContent = film.description || "Ehhez a címhez még nincs magyar leírás.";
  document.querySelector("#hero-year").textContent = film.year || "—";
  document.querySelector("#hero-genres").textContent = film.genres.slice(0, 3).join(" · ") || film.type;
  document.querySelector("#hero-rating").textContent = `★ ${film.rating}`;
  meta.hidden = false;
  details.disabled = false;
  save.disabled = false;
  details.dataset.details = film.key;
  save.dataset.save = film.key;
  save.textContent = saved.has(film.key) ? "✓ Saját listámban" : "＋ Saját listámhoz";
  const backdrop = posterUrl(film.backdropPath, "w1280") || posterUrl(film.posterPath, "w780");
  image.hidden = !backdrop;
  if (backdrop) {
    const fallback = posterUrl(film.posterPath, "w780");
    if (fallback && fallback !== backdrop) image.dataset.fallback = fallback;
    else delete image.dataset.fallback;
    image.src = backdrop;
    image.alt = "";
  } else {
    image.removeAttribute("src");
    delete image.dataset.fallback;
  }
}

function render() {
  const apiUnavailable = Boolean(apiError) && view !== "saved";
  apiState.hidden = !loading && !apiUnavailable;
  if (loading) {
    document.querySelector("#api-state-title").textContent = "Betöltés…";
    document.querySelector("#api-state-message").textContent = "Filmek és sorozatok lekérése a TMDB adatbázisából.";
    document.querySelector("#retry-load").hidden = true;
  } else if (apiUnavailable) {
    document.querySelector("#api-state-title").textContent = apiError.code === "missing_tmdb_token"
      ? "A TMDB API-kulcs még nincs beállítva"
      : "Nem sikerült elérni a filmes adatbázist";
    document.querySelector("#api-state-message").textContent = apiError.message;
    document.querySelector("#retry-load").hidden = false;
  }

  const visibleFilms = getVisibleFilms();
  rememberFilms(visibleFilms);
  const hasFilters = hasActiveFilterState();
  const providerActive = isProviderBrowseActive();
  let groups = hasFilters
    ? (visibleFilms.length ? [{
      title: view === "saved" ? "Saját listám"
        : query ? `Találatok erre: „${query}”`
          : providerActive ? `Szolgáltatás: ${getProviderName(providerFilter)}`
            : (genre !== "all" || mood !== "all")
              ? [genre !== "all" ? genre : null, mood !== "all" ? getMoodLabel(mood) : null].filter(Boolean).join(" · ")
              : view === "movies" ? "Filmek"
                : view === "series" ? "Sorozatok" : "Felfedezés",
      items: visibleFilms
    }] : [])
    : sections.map((section) => {
      const items = section.source
        ? homeData[section.source]
        : allHomeFilms().filter((film) => film.genres.includes(section.genre));
      return { ...section, items };
    }).filter((section) => section.items.length);
  if (tvPlatform.isTv) {
    const preferred = ["Top 10 ezen a héten", "Neked ajánljuk", "Újonnan hozzáadott adatlapok",
      "Közösségi kedvencek", "Felkapott ezen a héten", "Filmek", "Sorozatok"];
    groups = [...groups]
      .sort((a, b) => preferred.indexOf(a.title) - preferred.indexOf(b.title))
      .filter((group, index) => preferred.includes(group.title) && index < 6)
      .map((group) => ({ ...group, items: group.items.slice(0, 12) }));
  }
  if (!hasFilters) {
    const topTen = uniqueFilms([...homeData.trending, ...homeData.movies, ...homeData.series]).slice(0, 10);
    if (topTen.length >= 3) {
      groups.unshift({
        title: "Top 10 ezen a héten",
        subtitle: "A legnépszerűbb filmek és sorozatok",
        items: topTen,
        ranked: true
      });
    }
    const recommendations = getPersonalizedRecommendations();
    if (recommendations.length) {
      groups.splice(Math.min(2, groups.length), 0, {
        title: "Neked ajánljuk",
        subtitle: "A listád és a megtekintéseid alapján",
        items: recommendations
      });
    }
    const unseenRecommendations = getUnseenRecommendations();
    if (unseenRecommendations.length) {
      groups.splice(Math.min(3, groups.length), 0, {
        title: "Neked, még nem látottakból",
        subtitle: "Új ötletek az ízlésed alapján",
        items: unseenRecommendations
      });
    }
    const rewatchTitles = getRewatchTitles();
    if (rewatchTitles.length) {
      groups.splice(Math.min(4, groups.length), 0, {
        title: "Nézd meg újra",
        subtitle: "Megnézett címek a saját listádról",
        items: rewatchTitles
      });
    }
    const becauseYouWatched = getBecauseYouWatched();
    if (becauseYouWatched) {
      groups.splice(Math.min(5, groups.length), 0, {
        title: "Mert ezt nézted",
        subtitle: `Hasonló címek: ${becauseYouWatched.anchor.title}`,
        items: becauseYouWatched.items
      });
    }
  }

  const searchMode = Boolean(query);
  const catalogType = view === "series" ? "tv" : "movie";
  const currentPage = searchMode ? searchPage : browsePages[catalogType];
  const totalPages = searchMode ? searchTotalPages : browseTotalPages[catalogType];
  const totalResults = searchMode ? searchTotalResults : browseTotalResults[catalogType];
  const isCatalogView = !searchMode && !providerActive && (view === "movies" || view === "series");
  const moreMarkup = isCatalogView
    ? catalogPaginationMarkup(catalogType)
    : searchMode && (currentPage < totalPages || loadingMore || loadMoreError)
    ? `<div class="catalog-more">
        <p>${searchMode ? "Találatok" : view === "series" ? "Sorozatok" : "Filmek"}: ${searchMode ? searchResults?.length || 0 : homeData[catalogType === "movie" ? "movies" : "series"].length} / ${totalResults}</p>
        ${loadMoreError ? `<p class="catalog-more-error" role="alert">${escapeHtml(loadMoreError)}</p>` : ""}
        <button class="button button-quiet" data-load-more${loadingMore || currentPage >= totalPages ? " disabled" : ""}>${loadingMore ? "Betöltés…" : `Továbbiak betöltése (${currentPage}/${totalPages})`}</button>
      </div>`
    : "";
  catalog.innerHTML = groups.map((group, index) => `<section class="catalog-row${group.ranked ? " is-ranked-row" : ""}" aria-label="${escapeHtml(group.title)}">
    <div class="row-heading"><div><h2>${escapeHtml(group.title)}</h2><p>${escapeHtml(group.subtitle || `${group.items.length} találat`)}</p></div>
      ${group.items.length > 4 ? `<div class="row-controls"><button class="row-arrow" data-scroll="left" data-row="${index}" aria-label="Görgetés balra">‹</button><button class="row-arrow" data-scroll="right" data-row="${index}" aria-label="Görgetés jobbra">›</button></div>` : ""}
    </div><div class="card-row${group.ranked ? " is-ranked" : ""}" data-row-content="${index}">${group.items.map((film, itemIndex) => cardMarkup(film, group.ranked ? { rank: itemIndex + 1 } : {})).join("")}</div></section>`).join("");
  catalog.insertAdjacentHTML("beforeend", moreMarkup);
  observeMissingArtwork();
  observeCatalogAnimations();
  catalog.hidden = loading || (apiUnavailable && !allHomeFilms().length) || groups.length === 0;
  emptyState.hidden = loading || providerLoading || apiUnavailable || groups.length !== 0;
  if (providerActive && !providerLoading && !visibleFilms.length) {
    document.querySelector("#empty-state h2").textContent = providerLoadMoreError
      ? "A szolgáltató válogatása nem érhető el"
      : "Ehhez a szolgáltatáshoz nincs találat";
    document.querySelector("#empty-state p").textContent = providerLoadMoreError
      ? providerLoadMoreError
      : "Próbálj másik szolgáltatást vagy módosítsd a szűrőket.";
  } else if (!query) {
    document.querySelector("#empty-state h2").textContent = "Most nincs találat";
    document.querySelector("#empty-state p").textContent = "Próbálj másik címet, műfajt vagy hangulatot keresni.";
  }
  document.querySelector("#page-title").textContent = view === "saved" ? "A te filmes polcod"
    : view === "history" ? "Előzmények"
    : view === "movies" ? "Filmek" : view === "series" ? "Sorozatok" : "Mit néznél ma?";
  document.querySelectorAll(".nav-link").forEach((button) => button.classList.toggle("is-active", button.dataset.view === view));
  document.querySelectorAll(".chip").forEach((button) => button.classList.toggle("is-selected", button.dataset.genre === genre));
  document.querySelectorAll(".mood-chip").forEach((button) => {
    const selected = button.dataset.mood === mood;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelector("#watchlist-filter").hidden = view !== "saved";
  document.querySelector("#watchlist-filter-label").hidden = view !== "saved";
  document.querySelector("#clear-history").hidden = view !== "history" || historyItems.length === 0;
  renderActiveFilters();
  renderFilterPresets();
  renderProviderBrowseInfo();
  renderSavedSummary();
  renderHero(homeData.trending[0] || homeData.movies[0] || null);
  renderDailyPick();
  renderContinueWatching();
  if (dialog.open && detailsFilm) {
    syncDialogListControls();
    syncDialogProgressControls();
  }
  saveList();
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2400);
}

function formatPlaybackPosition(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const remainingSeconds = value % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`
    : `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function renderSavedSummary() {
  const section = document.querySelector("#saved-summary");
  if (!section) return;
  const items = [...saved.values()];
  if (view !== "saved" || !items.length || !window.moviexLibrary?.getStatusCounts) {
    section.hidden = true;
    section.replaceChildren();
    return;
  }
  const summary = window.moviexLibrary.getStatusCounts(items);
  const percent = window.moviexLibrary.getCompletionPercent(summary);
  const active = document.querySelector("#watchlist-filter")?.value || "all";
  const stat = (status, label, count) => `<button type="button" class="saved-stat${active === status ? " is-active" : ""}" data-saved-summary-filter="${status}">
    <strong>${count}</strong><span>${label}</span>
  </button>`;
  section.hidden = false;
  section.innerHTML = `
    <div class="saved-summary-head">
      <div><p class="eyebrow">SAJÁT LISTA ÁLLAPOTA</p><strong>${summary.total} cím · ${percent}% megnézve</strong></div>
      <span class="saved-summary-total">${summary.watched} / ${summary.total} megnézve</span>
    </div>
    <div class="saved-progress" role="progressbar" aria-label="Megnézett címek aránya" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span style="width:${percent}%"></span></div>
    <div class="saved-stats">
      ${stat("all", "Összes", summary.total)}
      ${stat("want-to-watch", "Megnézendő", summary.wantToWatch)}
      ${stat("watching", "Elkezdtem", summary.watching)}
      ${stat("watched", "Megnéztem", summary.watched)}
    </div>`;
}

function renderContinueWatching() {
  const section = document.querySelector("#continue-watching");
  const list = document.querySelector("#continue-watching-list");
  list.replaceChildren();
  if (!currentUser) {
    section.hidden = true;
    return;
  }

  const entries = [...watchProgress.values()].filter((item) =>
    item.mediaType !== "tv" || item.seasonNumber === null || item.episodeNumber === null ||
    !watchedEpisodes.has(watchedEpisodeKey(item.tmdbId, item.seasonNumber, item.episodeNumber)));
  for (const item of entries) {
    const key = watchProgressKey(item.mediaType, item.tmdbId);
    const wrapper = document.createElement("div");
    wrapper.className = "continue-watch-item";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "continue-watch-card";
    button.dataset.continueWatch = key;
    const title = document.createElement("strong");
    title.textContent = item.title;
    const details = document.createElement("span");
    details.textContent = item.mediaType === "tv"
      ? `${item.seasonNumber}. évad · ${item.episodeNumber}. epizód`
      : "Film folytatása";
    const position = document.createElement("small");
    position.textContent = item.positionSeconds > 0
      ? `Folytatás innen: ${formatPlaybackPosition(item.positionSeconds)}`
      : "Folytatás";
    button.append(title, details, position);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "continue-watch-remove";
    remove.dataset.removeContinue = key;
    remove.setAttribute("aria-label", `„${item.title}” eltávolítása a folytatásból`);
    remove.textContent = "×";
    wrapper.append(button, remove);
    list.append(wrapper);
  }
  section.hidden = list.children.length === 0;
}

async function removeWatchProgressItem(key) {
  if (!currentUser) return;
  const progress = watchProgress.get(key);
  if (!progress) return;
  try {
    await requestApi(`/watch-progress/${encodeURIComponent(progress.mediaType)}/${encodeURIComponent(progress.tmdbId)}`, {
      method: "DELETE"
    });
    watchProgress.delete(key);
    renderContinueWatching();
    render();
    showToast(`„${progress.title || "A cím"}” eltávolítva a folytatásból.`);
  } catch (error) {
    showToast(`A folytatás eltávolítása nem sikerült: ${error.message}`);
  }
}

async function clearAllWatchProgress() {
  if (!currentUser) return;
  if (!watchProgress.size) {
    showToast("Nincs törölhető folytatás.");
    return;
  }
  if (!window.confirm("Biztosan törlöd az összes mentett folytatást?")) return;
  try {
    await requestApi("/watch-progress", { method: "DELETE" });
    watchProgress.clear();
    renderContinueWatching();
    render();
    showToast("Az összes folytatás törölve.");
  } catch (error) {
    showToast(`A folytatások törlése nem sikerült: ${error.message}`);
  }
}

async function resumeWatchProgress(key) {
  const progress = watchProgress.get(key);
  if (!progress) return;
  const film = progress.record || filmIndex.get(key) || saved.get(key);
  if (!film) {
    showToast("A folytatáshoz tartozó adatlap már nem érhető el.");
    return;
  }
  filmIndex.set(key, film);
  if (progress.mediaType === "tv" &&
      Number.isSafeInteger(progress.seasonNumber) && Number.isSafeInteger(progress.episodeNumber)) {
    try {
      const details = await requestApi(`/details/tv/${encodeURIComponent(progress.tmdbId)}`);
      film.seasons = details.seasons || [];
      await openWatchView(film, progress.seasonNumber, progress.episodeNumber);
    } catch (error) {
      showToast(`A folytatáshoz tartozó sorozat nem tölthető be: ${error.message}`);
    }
    return;
  }

  await openDetails(key);
  const source = document.querySelector("#title-video-links [data-video-source-type]");
  if (source) {
    await playVideoSource(
      source.dataset.videoSourceType,
      source.dataset.videoSourceUrl,
      progress.positionSeconds,
      source.dataset.videoSourceAdblock
    );
    return;
  }
  const trailer = document.querySelector("#trailer-play");
  if (!trailer.hidden && trailer.dataset.trailerKey) {
    await playVideoSource("youtube", `https://www.youtube-nocookie.com/embed/${trailer.dataset.trailerKey}`, progress.positionSeconds);
    return;
  }
  showToast("Ehhez a címhez most nem található lejátszható forrás.");
}

function currentUserDisplayName() {
  if (!currentUser) return "";
  const displayName = typeof currentUser.displayName === "string" ? currentUser.displayName.trim() : "";
  return displayName || currentUser.email.split("@")[0] || currentUser.email;
}

function updateAccountUi() {
  const loggedIn = Boolean(currentUser);
  if ((currentUser?.id ?? null) !== activityUserId) void syncActivityPreference();
  const isAdmin = currentUser?.role === "admin";
  const displayName = loggedIn ? currentUserDisplayName() : "";
  document.querySelector(".profile-avatar").textContent = loggedIn
    ? displayName[0].toLocaleUpperCase("hu") : "M";
  document.querySelector(".profile-label").textContent = loggedIn ? displayName : "Belépés";
  document.querySelector("#profile-button").setAttribute("aria-label", loggedIn ? `Profilmenü: ${displayName} (${currentUser.email})` : "Belépés vagy regisztráció");
  document.querySelector("#admin-nav").hidden = !isAdmin;
  document.querySelector("#profile-menu-name").textContent = loggedIn ? displayName : "Vendég";
  document.querySelector("#profile-menu-role").textContent = isAdmin ? "Admin" : loggedIn ? "Felhasználó" : "Látogató";
  document.querySelector("#profile-admin-link").hidden = !isAdmin;
  document.querySelector("#profile-pair-device").hidden = !loggedIn;
  document.querySelector("#profile-tv-devices").hidden = !loggedIn;
  document.querySelector("#profile-passkey-link").hidden = !loggedIn;
  document.querySelector("#dialog-send-tv").hidden = !loggedIn;
  document.querySelector("#watch-send-tv").hidden = !loggedIn;
  document.querySelector("#watch-connect-control").hidden = !loggedIn;
  renderPlaybackDevicePicker();
  document.querySelector("#profile-login-link").hidden = loggedIn;
  document.querySelector("#profile-logout-link").hidden = !loggedIn;
  window.moviexMessages?.setUser(currentUser);
  window.moviexScreenShare?.setUser(currentUser);
}

function setAccountStatus(selector, message, isError = false) {
  const element = document.querySelector(selector);
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle("is-error", Boolean(isError));
}

function updateAccountSettingsVisibility() {
  const loggedIn = Boolean(currentUser);
  document.querySelector("#account-guest-note").hidden = loggedIn;
  document.querySelector("#account-settings-content").hidden = !loggedIn;
  if (!loggedIn) return;
  document.querySelector("#account-email").textContent = currentUser.email;
  const displayNameInput = document.querySelector("#account-display-name");
  if (document.activeElement !== displayNameInput) {
    displayNameInput.value = currentUser.displayName || "";
  }
  const emailCheckbox = document.querySelector("#account-email-notifications");
  if (emailCheckbox && document.activeElement !== emailCheckbox) {
    emailCheckbox.checked = currentUser.emailNotifications !== false;
  }
}

async function loadAccountSettings() {
  updateAccountSettingsVisibility();
  if (!currentUser) return;
  await syncActivityPreference();
  void window.moviexScreenShare?.loadPreference();
  try {
    const result = await requestApi("/auth/sessions");
    document.querySelector("#account-session-count").textContent = String(result.activeSessions);
  } catch {
    document.querySelector("#account-session-count").textContent = "—";
  }
}

document.querySelector("#account-display-name-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  const input = document.querySelector("#account-display-name");
  const submit = document.querySelector("#account-display-name-submit");
  const displayName = input.value.trim().replace(/\s+/g, " ");
  setAccountStatus("#account-display-name-error", "");
  setAccountStatus("#account-display-name-status", "");
  if (displayName && (displayName.length < 2 || displayName.length > 40)) {
    setAccountStatus("#account-display-name-error", "A megjelenített név 2–40 karakter legyen.", true);
    return;
  }
  submit.disabled = true;
  try {
    const result = await requestApi("/auth/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName })
    });
    currentUser = result.user;
    updateAccountUi();
    updateAccountSettingsVisibility();
    setAccountStatus("#account-display-name-status",
      displayName ? "A megjelenített név frissült." : "A megjelenített név törölve.");
    showToast("A megjelenített név frissült.");
  } catch (error) {
    setAccountStatus("#account-display-name-error", error.message, true);
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#account-password-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const currentPassword = document.querySelector("#account-current-password").value;
  const newPassword = document.querySelector("#account-new-password").value;
  const confirmation = document.querySelector("#account-new-password-confirm").value;
  const submit = document.querySelector("#account-password-submit");
  setAccountStatus("#account-password-error", "");
  setAccountStatus("#account-password-status", "");
  if (newPassword !== confirmation) {
    setAccountStatus("#account-password-error", "A két új jelszó nem egyezik.", true);
    return;
  }
  submit.disabled = true;
  try {
    const result = await requestApi("/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword })
    });
    event.target.reset();
    setAccountStatus("#account-password-status", result.message || "A jelszó frissült.");
    showToast("A jelszó frissült.");
    void loadAccountSettings();
  } catch (error) {
    setAccountStatus("#account-password-error", error.message, true);
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#account-email-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  const checkbox = document.querySelector("#account-email-notifications");
  const submit = document.querySelector("#account-email-submit");
  const emailNotifications = Boolean(checkbox?.checked);
  setAccountStatus("#account-email-error", "");
  setAccountStatus("#account-email-status", "");
  submit.disabled = true;
  try {
    const result = await requestApi("/auth/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailNotifications })
    });
    currentUser = result.user;
    updateAccountSettingsVisibility();
    setAccountStatus("#account-email-status",
      emailNotifications ? "Az e-mail értesítések bekapcsolva." : "Az e-mail értesítések kikapcsolva.");
    showToast("Az e-mail beállítás mentve.");
  } catch (error) {
    setAccountStatus("#account-email-error", error.message, true);
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#account-logout-others")?.addEventListener("click", async () => {
  if (!currentUser) return;
  if (!window.confirm("Biztosan kilépteted a fiókot minden más eszközről?")) return;
  const button = document.querySelector("#account-logout-others");
  setAccountStatus("#account-sessions-status", "");
  button.disabled = true;
  try {
    const result = await requestApi("/auth/sessions", { method: "DELETE" });
    setAccountStatus("#account-sessions-status",
      result.revoked ? `${result.revoked} munkamenet lezárva.` : "Nem volt más aktív munkamenet.");
    showToast("A többi munkamenet lezárva.");
    void loadAccountSettings();
  } catch (error) {
    setAccountStatus("#account-sessions-status", error.message, true);
  } finally {
    button.disabled = false;
  }
});

function sharedListUrl(token) {
  return `${location.origin}/?sharedList=${encodeURIComponent(token)}`;
}

function setSharedListStatus(message, isError = false) {
  const element = document.querySelector("#shared-list-status");
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle("is-error", Boolean(isError));
}

async function loadSharedListState() {
  const loginNote = document.querySelector("#shared-list-login-note");
  const createButton = document.querySelector("#create-shared-list");
  const actions = document.querySelector("#shared-list-actions");
  const urlInput = document.querySelector("#shared-list-url");
  if (!loginNote || !createButton || !actions || !urlInput) return;
  const loggedIn = Boolean(currentUser);
  loginNote.hidden = loggedIn;
  setSharedListStatus("");
  if (!loggedIn) {
    createButton.hidden = true;
    actions.hidden = true;
    urlInput.value = "";
    return;
  }
  createButton.hidden = true;
  actions.hidden = true;
  try {
    const result = await requestApi("/shared-list");
    if (!currentUser) return;
    if (result.token) {
      urlInput.value = sharedListUrl(result.token);
      actions.hidden = false;
    } else {
      createButton.hidden = false;
    }
  } catch (error) {
    createButton.hidden = false;
    setSharedListStatus(error.message, true);
  }
}

document.querySelector("#create-shared-list")?.addEventListener("click", async () => {
  if (!currentUser) return;
  const button = document.querySelector("#create-shared-list");
  button.disabled = true;
  setSharedListStatus("");
  try {
    const result = await requestApi("/shared-list", { method: "POST" });
    document.querySelector("#shared-list-url").value = sharedListUrl(result.token);
    document.querySelector("#shared-list-actions").hidden = false;
    button.hidden = true;
    showToast("A megosztási link elkészült.");
  } catch (error) {
    setSharedListStatus(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#copy-shared-list")?.addEventListener("click", async () => {
  const url = document.querySelector("#shared-list-url").value;
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    showToast("A megosztott lista linkje a vágólapra másolva.");
  } catch {
    setSharedListStatus("A link másolása nem támogatott ebben a böngészőben.", true);
  }
});

document.querySelector("#delete-shared-list")?.addEventListener("click", async () => {
  if (!currentUser) return;
  if (!window.confirm("Megszünteted a lista megosztását? A korábbi link többé nem működik.")) return;
  try {
    await requestApi("/shared-list", { method: "DELETE" });
    document.querySelector("#shared-list-actions").hidden = true;
    document.querySelector("#shared-list-url").value = "";
    document.querySelector("#create-shared-list").hidden = false;
    setSharedListStatus("");
    showToast("A lista megosztása megszüntetve.");
  } catch (error) {
    setSharedListStatus(error.message, true);
  }
});

async function showSharedList(token) {
  const dialogElement = document.querySelector("#shared-list-dialog");
  const meta = document.querySelector("#shared-list-meta");
  const errorElement = document.querySelector("#shared-list-error");
  const list = document.querySelector("#shared-list-items");
  const sequence = ++sharedListSequence;
  meta.textContent = "Betöltés…";
  errorElement.hidden = true;
  list.replaceChildren();
  if (!dialogElement.open) dialogElement.showModal();
  try {
    const result = await requestApi(`/shared-list/${encodeURIComponent(token)}`);
    if (sequence !== sharedListSequence) return;
    const sharedDate = new Date(result.sharedAt);
    const dateLabel = Number.isNaN(sharedDate.getTime())
      ? "" : ` · frissítve: ${sharedDate.toLocaleDateString("hu-HU")}`;
    meta.textContent = `${result.owner.displayName} megosztott listája · ${result.items.length} cím${dateLabel}`;
    if (!result.items.length) {
      list.textContent = "Ez a megosztott lista jelenleg üres.";
      return;
    }
    rememberFilms(result.items);
    for (const film of result.items) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "shared-list-item";
      button.dataset.details = film.key;
      const poster = posterUrl(film.posterPath, "w92");
      if (poster) {
        const image = document.createElement("img");
        image.src = poster;
        image.alt = "";
        image.loading = "lazy";
        image.decoding = "async";
        button.append(image);
      }
      const copy = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = film.title;
      const info = document.createElement("small");
      info.textContent = [film.type, film.year, film.rating ? `★ ${film.rating}` : ""]
        .filter(Boolean).join(" · ");
      copy.append(title, info);
      button.append(copy);
      list.append(button);
    }
  } catch (error) {
    if (sequence !== sharedListSequence) return;
    meta.textContent = "";
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  }
}

async function openSharedListFromUrl() {
  const params = new URLSearchParams(location.search);
  const token = (params.get("sharedList") || "").trim();
  if (!token) return;
  params.delete("sharedList");
  const cleanedSearch = params.toString();
  history.replaceState(null, "", `${location.pathname}${cleanedSearch ? `?${cleanedSearch}` : ""}${location.hash}`);
  await showSharedList(token);
}

function watchProgressKey(mediaType, tmdbId) {
  return `${mediaType}:${tmdbId}`;
}

function watchedEpisodeKey(tmdbId, seasonNumber, episodeNumber) {
  return `${tmdbId}:${seasonNumber}:${episodeNumber}`;
}

function applyWatchState(state) {
  watchProgress = new Map(state.progress.map((item) => [
    watchProgressKey(item.mediaType, item.tmdbId), item
  ]));
  watchedEpisodes = new Set(state.watchedEpisodes.map((item) =>
    watchedEpisodeKey(item.tmdbId, item.seasonNumber, item.episodeNumber)));
}

async function loadPersonalState() {
  if (loadPersonalState.pending) return loadPersonalState.pending;
  loadPersonalState.pending = (async () => {
  const [favoritesResult, watchStateResult, devicesResult] = await Promise.allSettled([
    requestApi("/favorites"),
    requestApi("/watch-state"),
    requestApi("/devices")
  ]);
  if (favoritesResult.status === "fulfilled") {
    saved = new Map(favoritesResult.value.favorites.map((item) => [item.key, item]));
  } else {
    showToast(`A saját lista betöltése nem sikerült: ${favoritesResult.reason.message}`);
  }
  if (watchStateResult.status === "fulfilled") {
    applyWatchState(watchStateResult.value);
  } else {
    showToast(`A megtekintési adatok betöltése nem sikerült: ${watchStateResult.reason.message}`);
  }
  if (devicesResult.status === "fulfilled") {
    pairedDevices = devicesResult.value.devices;
    renderPlaybackDevicePicker();
  } else {
    showToast(`A csatlakoztatott TV-k betöltése nem sikerült: ${devicesResult.reason.message}`);
  }
  if (document.querySelector("#tv-devices-dialog").open) renderPairedDevices();
  })();
  try {
    return await loadPersonalState.pending;
  } finally {
    loadPersonalState.pending = null;
  }
}

function getCurrentTvCommand() {
  const film = watchFilm || detailsFilm;
  if (!film) return null;
  if (watchFilm && watchSeasonNumber !== null && watchEpisodeNumber !== null) {
    const progress = watchProgress.get(watchProgressKey(watchFilm.mediaType, watchFilm.tmdbId));
    const sameEpisode = Number(progress?.seasonNumber) === watchSeasonNumber &&
      Number(progress?.episodeNumber) === watchEpisodeNumber;
    return {
      type: "play-episode",
      mediaType: "tv",
      tmdbId: watchFilm.tmdbId,
      seasonNumber: watchSeasonNumber,
      episodeNumber: watchEpisodeNumber,
      positionSeconds: sameEpisode ? Number(progress?.positionSeconds) || 0 : 0
    };
  }
  const progress = watchProgress.get(watchProgressKey(film.mediaType, film.tmdbId));
  return {
    type: "open-title",
    mediaType: film.mediaType,
    tmdbId: film.tmdbId,
    positionSeconds: film.mediaType === "movie" ? Number(progress?.positionSeconds) || 0 : 0
  };
}

function renderPlaybackDevicePicker() {
  const select = document.querySelector("#watch-connect-device");
  const button = document.querySelector("#watch-send-tv");
  if (!select || !button) return;
  select.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = pairedDevices.length ? "Válassz eszközt" : "Nincs párosított TV";
  select.append(placeholder);
  for (const device of pairedDevices) {
    const option = document.createElement("option");
    option.value = device.id;
    option.textContent = `${device.name} · ${device.isOnline ? "elérhető" : "offline"}`;
    option.disabled = !device.isOnline;
    select.append(option);
  }
  select.value = pairedDevices.some((device) => device.id === selectedConnectDevice)
    ? selectedConnectDevice
    : "";
  button.disabled = !pairedDevices.some((device) =>
    device.id === select.value && device.isOnline) || !getCurrentTvCommand();
}

function renderPairedDevices() {
  const container = document.querySelector("#tv-device-list");
  container.replaceChildren();
  if (!pairedDevices.length) {
    const empty = document.createElement("p");
    empty.className = "device-pair-instructions";
    empty.textContent = "Még nincs TV ehhez a fiókhoz kapcsolva. A TV-n nyisd meg a /tv oldalt, és írd be a megjelenő kódot.";
    container.append(empty);
    return;
  }

  for (const device of pairedDevices) {
    const card = document.createElement("article");
    card.className = "tv-device-card";
    const heading = document.createElement("div");
    heading.className = "tv-device-heading";
    const name = document.createElement("strong");
    name.textContent = device.name;
    const status = document.createElement("small");
    status.textContent = device.isOnline ? "Elérhető" : "Nincs kapcsolat";
    status.classList.toggle("is-online", device.isOnline);
    heading.append(name, status);

    const actions = document.createElement("div");
    actions.className = "tv-device-actions";
    const addAction = (action, label, command = null) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = action === "send" ? "button button-primary" : "button button-quiet";
      button.dataset.tvDeviceAction = action;
      button.dataset.deviceId = device.id;
      if (command) button.dataset.tvCommand = command;
      button.textContent = label;
      button.disabled = !device.isOnline && action !== "disconnect";
      actions.append(button);
    };
    addAction("send", "Aktuális cím küldése");
    addAction("remote", "−10 mp", "seek-back");
    addAction("remote", "+10 mp", "seek-forward");
    addAction("remote", "Némítás be/ki", "toggle-mute");
    addAction("remote", "Előző epizód", "previous-episode");
    addAction("remote", "Következő epizód", "next-episode");
    addAction("remote", "Lejátszás / szünet", "toggle-playback");
    addAction("remote", "Lejátszó bezárása", "close-player");
    addAction("disconnect", "TV leválasztása");
    card.append(heading, actions);
    container.append(card);
  }
}

async function refreshPairedDevices() {
  try {
    const result = await requestApi("/devices");
    pairedDevices = result.devices;
    renderPairedDevices();
    renderPlaybackDevicePicker();
  } catch (error) {
    showToast(`A TV-k frissítése nem sikerült: ${error.message}`);
  }
}

function openTvDevicesDialog() {
  if (!currentUser) {
    showToast("TV vezérléséhez jelentkezz be.");
    openAuthDialog("login");
    return;
  }
  document.querySelector("#tv-devices-dialog").showModal();
  renderPairedDevices();
  void refreshPairedDevices();
}

async function sendTvCommand(deviceId, command) {
  try {
    await requestApi(`/devices/${encodeURIComponent(deviceId)}/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command })
    });
    showToast("A parancs elküldve a TV-re.");
    return true;
  } catch (error) {
    showToast(`A TV-parancs küldése nem sikerült: ${error.message}`);
    return false;
  }
}

async function sendCurrentTitleToTv(deviceId) {
  const command = getCurrentTvCommand();
  if (!command) {
    showToast("Előbb nyiss meg egy film- vagy sorozat-adatlapot.");
    return;
  }
  if (await sendTvCommand(deviceId, command)) {
    selectedConnectDevice = deviceId;
    localStorage.setItem(CONNECT_DEVICE_KEY, deviceId);
    renderPlaybackDevicePicker();
  }
}

async function removePairedDevice(deviceId) {
  try {
    await requestApi(`/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
    pairedDevices = pairedDevices.filter((device) => device.id !== deviceId);
    renderPairedDevices();
    renderPlaybackDevicePicker();
    showToast("A TV leválasztva és kijelentkeztetve.");
  } catch (error) {
    showToast(`A TV leválasztása nem sikerült: ${error.message}`);
  }
}

async function pollTvDeviceCommands() {
  if (!tvDeviceId || tvDevicePollBusy) return;
  tvDevicePollBusy = true;
  try {
    const result = await requestApi(`/devices/${encodeURIComponent(tvDeviceId)}/poll`, { method: "POST" });
    for (const command of result.commands) await handleTvDeviceCommand(command);
  } catch (error) {
    if (error.code === "unauthorized" || error.code === "device_session_mismatch") {
      clearInterval(tvDevicePollTimer);
      tvDevicePollTimer = null;
      tvDeviceId = null;
      currentUser = null;
      if (tvConnectionRoute) {
        document.body.classList.add("tv-connect-mode");
        updateAccountUi();
        void startTvPairing();
      } else {
        showToast("A TV-kapcsolat megszűnt. Párosítsd újra az eszközt.");
      }
    } else {
      showToast(`A TV vezérlése nem érhető el: ${error.message}`);
    }
  } finally {
    tvDevicePollBusy = false;
  }
}

function startTvDevicePolling(deviceId) {
  clearInterval(tvDevicePollTimer);
  tvDeviceId = deviceId;
  void pollTvDeviceCommands();
  tvDevicePollTimer = setInterval(pollTvDeviceCommands, 3000);
}

async function handleTvDeviceCommand(command) {
  if (command.type === "open-title" || command.type === "play-episode") {
    try {
      const film = await loadFilmDetails(command.mediaType, command.tmdbId);
      if (command.type === "play-episode") {
        await openWatchView(film, command.seasonNumber, command.episodeNumber);
      } else {
        await openDetails(film.key);
        if (film.mediaType === "movie") {
          const source = document.querySelector("#title-video-links [data-video-source-type]");
          if (source) {
            await playVideoSource(
              source.dataset.videoSourceType,
              source.dataset.videoSourceUrl,
              command.positionSeconds,
              source.dataset.videoSourceAdblock
            );
          }
        }
      }
    } catch (error) {
      showToast(`A TV-re küldött cím nem tölthető be: ${error.message}`);
    }
    return;
  }

  if (command.type === "previous-episode" || command.type === "next-episode") {
    const index = watchEpisodes.findIndex((episode) => episode.episodeNumber === watchEpisodeNumber);
    const nextIndex = index + (command.type === "next-episode" ? 1 : -1);
    if (!watchDialog.open || index < 0 || !watchEpisodes[nextIndex]) {
      showToast("Ehhez most nincs előző vagy következő epizód.");
      return;
    }
    await loadWatchEpisode(watchEpisodes[nextIndex].episodeNumber);
    return;
  }

  if (command.type === "toggle-playback") {
    const video = document.querySelector("#watch-player-frame video, #trailer-frame video");
    if (!video) {
      showToast("A külső lejátszó lejátszását a MovieX nem tudja távirányítani.");
      return;
    }
    if (video.paused) await video.play();
    else video.pause();
    return;
  }

  if (["seek-back", "seek-forward", "toggle-mute"].includes(command.type)) {
    const video = document.querySelector("#watch-player-frame video, #trailer-frame video");
    if (!video) {
      showToast("Ezt a vezérlést a külső lejátszó nem támogatja.");
      return;
    }
    if (command.type === "toggle-mute") {
      video.muted = !video.muted;
      return;
    }
    if (!Number.isFinite(video.duration)) {
      showToast("A videó még nem áll készen a tekerésre.");
      return;
    }
    const offset = command.type === "seek-forward" ? 10 : -10;
    video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + offset));
    return;
  }

  if (command.type === "close-player") {
    if (watchDialog.open) watchDialog.close();
    else if (dialog.open) dialog.close();
  }
}

function isTvBrowser() {
  return tvPlatform.isTv;
}

let tvCursorTarget = null;

function setupCustomCursor() {
  if (tvPlatform.isTv) {
    document.documentElement.classList.remove("custom-cursor-enabled");
    const cursor = document.querySelector("#tv-cursor");
    if (cursor) cursor.hidden = true;
    return;
  }
  const cursor = document.querySelector("#tv-cursor");
  if (!cursor) return;
  cursor.hidden = false;
  const cursorIsPopover = typeof cursor.showPopover === "function";
  if (cursorIsPopover) {
    cursor.showPopover();
  }
  let x = Math.round(innerWidth / 2);
  let y = Math.round(innerHeight / 2);
  let cursorFrame = null;

  const syncCursorContainer = () => {
    if (cursorIsPopover) return document.body;
    const topDialog = document.querySelector("dialog[open]");
    const container = topDialog || document.body;
    if (cursor.parentElement !== container) container.append(cursor);
    return container;
  };

  const updateCursor = () => {
    cursorFrame = null;
    const container = syncCursorContainer();
    const containerRect = container.getBoundingClientRect();
    const relativeX = container === document.body || cursorIsPopover ? x : x - containerRect.left;
    const relativeY = container === document.body || cursorIsPopover ? y : y - containerRect.top;
    cursor.style.left = `${relativeX}px`;
    cursor.style.top = `${relativeY}px`;
    cursor.style.zIndex = "2147483647";
    cursor.style.visibility = "visible";
    tvCursorTarget?.classList.remove("tv-cursor-target");
    const element = document.elementFromPoint(x, y)?.closest(
      "button,a,input,select,label,[role='button'],[tabindex]:not([tabindex='-1'])"
    );
    tvCursorTarget = element || null;
    if (tvCursorTarget) tvCursorTarget.classList.add("tv-cursor-target");
    cursor.classList.toggle("is-active", Boolean(tvCursorTarget));
  };
  const queueCursorUpdate = () => {
    if (cursorFrame) return;
    cursorFrame = requestAnimationFrame(updateCursor);
  };
  const configureIframeCursor = (iframe) => {
    if (iframe.dataset.moviexCustomCursor === "true") return;
    iframe.dataset.moviexCustomCursor = "true";
    iframe.style.cursor = "none";
    iframe.style.pointerEvents = "auto";
    iframe.addEventListener("pointerenter", (event) => {
      x = event.clientX;
      y = event.clientY;
      queueCursorUpdate();
    }, { passive: true });
    iframe.addEventListener("pointermove", (event) => {
      x = event.clientX;
      y = event.clientY;
      queueCursorUpdate();
    }, { passive: true });
  };
  document.querySelectorAll("iframe").forEach(configureIframeCursor);
  if ("MutationObserver" in window) {
    const iframeObserver = new MutationObserver(() => {
      document.querySelectorAll("iframe").forEach(configureIframeCursor);
    });
    iframeObserver.observe(document.body, { childList: true, subtree: true });
  }

  const move = (dx, dy) => {
    x = Math.max(10, Math.min(innerWidth - 10, x + dx));
    y = Math.max(10, Math.min(innerHeight - 10, y + dy));
    const scrollBehavior = tvPlatform.isGoogleTv ? "auto" : "smooth";
    if (x >= innerWidth - 35) scrollBy({ left: 35, behavior: scrollBehavior });
    if (x <= 35) scrollBy({ left: -35, behavior: scrollBehavior });
    if (y >= innerHeight - 35) scrollBy({ top: 35, behavior: scrollBehavior });
    if (y <= 35) scrollBy({ top: -35, behavior: scrollBehavior });
    queueCursorUpdate();
  };

  if (isTvBrowser()) window.addEventListener("keydown", (event) => {
    const direction = {
      ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24]
    }[event.key];
    if (direction) {
      event.preventDefault();
      event.stopPropagation();
      move(...direction);
      return;
    }
    if (event.key === "Backspace" && isTvBrowser()) {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else if (watchDialog.open) watchDialog.close();
      else if (document.querySelector("#profile-menu") && !document.querySelector("#profile-menu").hidden) {
        document.querySelector("#profile-menu").hidden = true;
      } else scrollBy({ top: -innerHeight * .8, behavior: "smooth" });
    }
    if (event.key === "Enter" || event.key === "NumpadEnter") {
      if (!tvCursorTarget) return;
      event.preventDefault();
      event.stopPropagation();
      cursor.classList.add("is-pressing");
      setTimeout(() => cursor.classList.remove("is-pressing"), tvPlatform.isGoogleTv ? 90 : 140);
      tvCursorTarget.click();
    }
  }, true);

  window.addEventListener("pointermove", (event) => {
    x = event.clientX;
    y = event.clientY;
    queueCursorUpdate();
  }, { passive: true });
  window.addEventListener("pointerdown", () => cursor.classList.add("is-pressing"));
  window.addEventListener("pointerup", () => cursor.classList.remove("is-pressing"));
  window.addEventListener("resize", queueCursorUpdate);
  if ("MutationObserver" in window) {
    const dialogObserver = new MutationObserver(() => {
      if (cursorIsPopover) {
        if (cursor.matches(":popover-open")) cursor.hidePopover();
        cursor.showPopover();
      }
      syncCursorContainer();
    });
    document.querySelectorAll("dialog").forEach((dialogElement) => {
      dialogObserver.observe(dialogElement, { attributes: true, attributeFilter: ["open"] });
    });
  }
  let cursorScrollFrame = null;
  window.addEventListener("scroll", () => {
    if (cursorScrollFrame) return;
    cursorScrollFrame = requestAnimationFrame(() => {
      cursorScrollFrame = null;
      queueCursorUpdate();
    });
  }, { passive: true });
  queueCursorUpdate();
}

function openDevicePairDialog(mode) {
  const dialog = document.querySelector("#device-pair-dialog");
  document.querySelector("#tv-pairing-panel").hidden = mode !== "tv";
  document.querySelector("#computer-pairing-panel").hidden = mode !== "computer";
  document.querySelector("#device-pair-error").hidden = true;
  document.querySelector("#device-pair-success").hidden = true;
  if (tvConnectionRoute && mode === "tv") {
    dialog.setAttribute("open", "");
    return;
  }
  if (!dialog.open) {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
}

function closeDevicePairDialog() {
  const dialog = document.querySelector("#device-pair-dialog");
  if (tvConnectionRoute) {
    dialog.removeAttribute("open");
    clearInterval(tvPairPollTimer);
    tvPairPollTimer = null;
    tvPairingContext = null;
    return;
  }
  if (typeof dialog.close === "function" && dialog.open) {
    dialog.close();
    return;
  }
  dialog.removeAttribute("open");
  clearInterval(tvPairPollTimer);
  tvPairPollTimer = null;
  tvPairingContext = null;
}

document.querySelector("#close-device-pair-dialog").addEventListener("click", () => {
  closeDevicePairDialog();
});
document.querySelector("#device-pair-dialog").addEventListener("close", () => {
  clearInterval(tvPairPollTimer);
  tvPairPollTimer = null;
  tvPairingContext = null;
});
document.querySelector("#refresh-tv-pairing").addEventListener("click", startTvPairing);
document.querySelector("#device-pair-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const errorElement = document.querySelector("#device-pair-error");
  const successElement = document.querySelector("#device-pair-success");
  const submitButton = document.querySelector("#device-pair-submit");
  errorElement.hidden = true;
  successElement.hidden = true;
  submitButton.disabled = true;
  try {
    await requestApi("/devices/pairing/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: document.querySelector("#device-pair-code").value })
    });
    document.querySelector("#device-pair-form").reset();
    successElement.textContent = "A TV párosítása sikerült. A TV néhány másodpercen belül bejelentkezik.";
    successElement.hidden = false;
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
});

async function startTvPairing() {
  clearInterval(tvPairPollTimer);
  tvPairPollTimer = null;
  tvPairingContext = null;
  openDevicePairDialog("tv");
  const codeElement = document.querySelector("#tv-pairing-code");
  const status = document.querySelector("#tv-pairing-status");
  codeElement.textContent = "—";
  status.textContent = "Kapcsolódási kód kérése…";
  try {
    const result = await requestApi("/devices/pairing", { method: "POST" });
    tvPairingContext = { pollToken: result.pollToken, deviceId: result.deviceId, expiresAt: result.expiresAt };
    codeElement.textContent = `${result.code.slice(0, 5)} ${result.code.slice(5)}`;
    status.textContent = "Add meg a kódot a bejelentkezett számítógépen.";
    tvPairPollTimer = setInterval(pollTvPairing, 3000);
  } catch (error) {
    status.textContent = `Nem sikerült kódot kérni: ${error.message}`;
  }
}

async function pollTvPairing() {
  if (!tvPairingContext) return;
  if (Date.now() >= tvPairingContext.expiresAt) {
    clearInterval(tvPairPollTimer);
    tvPairPollTimer = null;
    tvPairingContext = null;
    document.querySelector("#tv-pairing-status").textContent = "A kód lejárt. Új kód kérése…";
    void startTvPairing();
    return;
  }
  try {
    const result = await requestApi(`/devices/pairing/status/${encodeURIComponent(tvPairingContext.pollToken)}`);
    if (result.status !== "paired") return;
    const deviceId = tvPairingContext.deviceId || result.deviceId;
    clearInterval(tvPairPollTimer);
    tvPairPollTimer = null;
    tvPairingContext = null;
    currentUser = result.user;
    if (tvConnectionRoute) document.body.classList.remove("tv-connect-mode");
    startTvDevicePolling(deviceId);
    await loadPersonalState();
    updateAccountUi();
    render();
    closeDevicePairDialog();
    showToast("A TV összekapcsolódott a fiókoddal.");
    openSharedEpisodeFromUrl();
  } catch (error) {
    if (error.code === "pairing_expired") {
      clearInterval(tvPairPollTimer);
      tvPairPollTimer = null;
      tvPairingContext = null;
      document.querySelector("#tv-pairing-status").textContent = "A kód lejárt. Új kód kérése…";
      void startTvPairing();
    }
    document.querySelector("#tv-pairing-status").textContent = error.message;
  }
}

async function loadFilmDetails(mediaType, tmdbId) {
  const details = await requestApi(`/details/${encodeURIComponent(mediaType)}/${encodeURIComponent(tmdbId)}`);
  if (!details.title) throw new Error("A cím nem található.");
  const film = {
    key: `${mediaType}:${tmdbId}`,
    tmdbId,
    mediaType,
    type: mediaType === "movie" ? "Film" : "Sorozat",
    title: details.title,
    year: details.releaseDate?.slice(0, 4) || "",
    genres: details.genres || [],
    rating: details.rating || "—",
    description: details.overview || "",
    posterPath: details.posterPath || "",
    backdropPath: details.backdropPath || "",
    seasons: details.seasons || [],
    isCustom: details.isCustom === true
  };
  filmIndex.set(film.key, film);
  return film;
}

async function openSharedEpisodeFromUrl() {
  const parameters = new URLSearchParams(location.search);
  if (parameters.get("watch") !== "tv") return;
  const tmdbId = Number(parameters.get("tmdbId"));
  const seasonNumber = Number(parameters.get("season"));
  const episodeNumber = Number(parameters.get("episode"));
  if (!Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 ||
      !Number.isSafeInteger(episodeNumber) || episodeNumber < 1) {
    showToast("A megosztott epizódlink érvénytelen.");
    return;
  }
  try {
    const film = await loadFilmDetails("tv", tmdbId);
    await openWatchView(film, seasonNumber, episodeNumber);
  } catch (error) {
    showToast(`A megosztott epizód nem tölthető be: ${error.message}`);
  }
}

async function shareCurrentEpisode() {
  if (!watchFilm || watchSeasonNumber === null || watchEpisodeNumber === null) return;
  try {
    const { publicBaseUrl } = await requestApi("/public-config");
    const sharedUrl = new URL("/", publicBaseUrl || location.href);
    sharedUrl.searchParams.set("watch", "tv");
    sharedUrl.searchParams.set("tmdbId", String(watchFilm.tmdbId));
    sharedUrl.searchParams.set("season", String(watchSeasonNumber));
    sharedUrl.searchParams.set("episode", String(watchEpisodeNumber));
    await navigator.clipboard.writeText(sharedUrl.href);
    showToast("Az epizód MovieX-linkje a vágólapra került.");
  } catch (error) {
    showToast(`A megosztási link másolása nem sikerült: ${error.message}`);
  }
}

function setAuthMode(mode) {
  authMode = mode;
  const registering = mode === "register";
  const resetting = mode === "reset";
  document.querySelector("#auth-title").textContent = resetting ? "Jelszó visszaállítása" : (registering ? "Fiók létrehozása" : "Belépés");
  document.querySelector("#auth-submit").textContent = registering ? "Regisztráció" : "Belépés";
  document.querySelector("#confirm-password-field").hidden = !registering;
  document.querySelector("#auth-confirm-password").required = registering;
  document.querySelector("#auth-password").autocomplete = registering ? "new-password" : "current-password";
  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.classList.toggle("is-selected", button.dataset.authMode === mode);
  });
  document.querySelector(".auth-tabs").hidden = resetting;
  document.querySelector("#auth-form").hidden = resetting;
  document.querySelector("#password-reset-request-form").hidden = !resetting;
  document.querySelector("#password-reset-confirm-form").hidden = true;
  document.querySelector("#auth-error").hidden = true;
}

function openAuthDialog(mode = "login") {
  setAuthMode(mode);
  if (mode !== "reset") document.querySelector("#auth-form").reset();
  document.querySelector("#auth-dialog").showModal();
  (mode === "reset" ? document.querySelector("#password-reset-email") : document.querySelector("#auth-email")).focus();
}

function openPasswordResetConfirm(token) {
  setAuthMode("reset");
  document.querySelector("#password-reset-request-form").hidden = true;
  document.querySelector("#password-reset-confirm-form").hidden = false;
  document.querySelector("#password-reset-token").value = token;
  document.querySelector("#auth-title").textContent = "Új jelszó beállítása";
  document.querySelector("#auth-dialog").showModal();
  document.querySelector("#password-reset-password").focus();
}

async function shareCurrentTitle() {
  if (!detailsFilm) return;
  const url = new URL(location.href);
  url.searchParams.set("title", detailsFilm.mediaType);
  url.searchParams.set("tmdbId", String(detailsFilm.tmdbId));
  const shareData = {
    title: detailsFilm.title,
    text: `${detailsFilm.title} — MovieX`,
    url: url.href
  };
  try {
    if (navigator.share) await navigator.share(shareData);
    else {
      await navigator.clipboard.writeText(url.href);
      showToast("A cím linkje a vágólapra másolva.");
    }
  } catch (error) {
    if (error.name !== "AbortError") showToast(`A megosztás nem sikerült: ${error.message}`);
  }
}

async function loadAccountState() {
  try {
    const result = await requestApi("/auth/me");
    currentUser = result.user;
    if (currentUser) {
      await loadPersonalState();
    } else {
      saved = new Map(guestSaved);
      watchProgress.clear();
      watchedEpisodes.clear();
    }
  } catch (error) {
    showToast(`A fiók betöltése nem sikerült: ${error.message}`);
  }
  updateAccountUi();
  render();
  if (!currentUser && isTvBrowser() && !tvConnectionRoute) {
    await startTvPairing();
    return;
  }
  if (!tvConnectionRoute) await openSharedEpisodeFromUrl();
}

async function initializeTvConnectionRoute() {
  try {
    const result = await requestApi("/devices/current");
    await loadAccountState();
    document.body.classList.remove("tv-connect-mode");
    startTvDevicePolling(result.device.id);
    await openSharedEpisodeFromUrl();
  } catch (error) {
    const pairing = startTvPairing();
    if (!["device_not_paired", "unauthorized"].includes(error.code)) {
      document.querySelector("#tv-pairing-status").textContent = `A TV állapotának ellenőrzése nem sikerült: ${error.message}`;
    }
    await loadAccountState();
    await pairing;
  }
}

function syncDialogListControls() {
  const statusWrap = document.querySelector("#dialog-status-wrap");
  const statusSelect = document.querySelector("#dialog-status");
  const saveButton = document.querySelector("#dialog-save");
  if (!detailsFilm) {
    if (statusWrap) statusWrap.hidden = true;
    return;
  }
  const isSaved = saved.has(detailsFilm.key);
  if (saveButton) {
    saveButton.textContent = isSaved ? "✓ Eltávolítás a saját listámból" : "＋ Saját listámhoz";
  }
  if (statusWrap && statusSelect) {
    statusWrap.hidden = !isSaved;
    statusSelect.value = saved.get(detailsFilm.key)?.listStatus || "want-to-watch";
  }
}

function syncDialogProgressControls() {
  const button = document.querySelector("#dialog-continue");
  if (!button) return;
  const progress = detailsFilm && currentUser
    ? watchProgress.get(watchProgressKey(detailsFilm.mediaType, detailsFilm.tmdbId))
    : null;
  const episodeAlreadyWatched = Boolean(progress?.mediaType === "tv" &&
    progress.seasonNumber !== null && progress.episodeNumber !== null &&
    watchedEpisodes.has(watchedEpisodeKey(progress.tmdbId, progress.seasonNumber, progress.episodeNumber)));
  if (!progress || episodeAlreadyWatched) {
    button.hidden = true;
    delete button.dataset.resumeDetails;
    return;
  }
  const episodeLabel = progress.mediaType === "tv" &&
    Number.isSafeInteger(progress.seasonNumber) && Number.isSafeInteger(progress.episodeNumber)
    ? `${progress.seasonNumber}. évad · ${progress.episodeNumber}. epizód · ` : "";
  button.hidden = false;
  button.dataset.resumeDetails = detailsFilm.key;
  button.textContent = `▶ Folytatás: ${episodeLabel}${formatPlaybackPosition(Number(progress.positionSeconds) || 0)}`;
}

async function toggleSaved(key) {
  const film = filmIndex.get(key) || saved.get(key);
  if (!film) return;

  try {
    if (currentUser) {
      const options = saved.has(key)
        ? { method: "DELETE" }
        : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tmdbId: film.tmdbId,
            mediaType: film.mediaType,
            record: { ...film, listStatus: film.listStatus || "want-to-watch" }
          })
        };
      const route = saved.has(key)
        ? `/favorites/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`
        : "/favorites";
      await requestApi(route, options);
      trackActivity("list", `${saved.has(key) ? "Eltávolítva" : "Listához adva"}: ${film.title}`);
    }
    if (saved.has(key)) {
      saved.delete(key);
      if (!currentUser) guestSaved.delete(key);
      showToast(`„${film.title}” eltávolítva a listádról.`);
    } else {
      const savedFilm = { ...film, listStatus: "want-to-watch" };
      saved.set(key, savedFilm);
      if (!currentUser) guestSaved.set(key, savedFilm);
      showToast(`„${film.title}” elmentve a listádba.`);
    }
    render();
    if (dialog.open) syncDialogListControls();
  } catch (error) {
    showToast(`A lista frissítése nem sikerült: ${error.message}`);
  }
}

async function updateWatchlistStatus(key, status) {
  const film = saved.get(key);
  if (!film || !["want-to-watch", "watching", "watched"].includes(status)) return;
  const updated = { ...film, listStatus: status };
  try {
    if (currentUser) {
      const result = await requestApi("/favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tmdbId: updated.tmdbId,
          mediaType: updated.mediaType,
          record: updated
        })
      });
      saved.set(key, result.favorite);
      trackActivity("list", `Listaállapot: ${film.title} · ${status}`);
    } else {
      saved.set(key, updated);
      guestSaved.set(key, updated);
    }
    render();
    if (dialog.open) syncDialogListControls();
    showToast(`„${film.title}” állapota frissült.`);
  } catch (error) {
    render();
    showToast(`A lista állapotát nem sikerült menteni: ${error.message}`);
  }
}

function showAdminSection(section) {
  const panels = [...document.querySelectorAll("[data-admin-panel]")];
  if (!panels.length) return;
  const target = panels.some((panel) => panel.dataset.adminPanel === section) ? section : "overview";
  panels.forEach((panel) => { panel.hidden = panel.dataset.adminPanel !== target; });
  document.querySelectorAll(".admin-nav-item[data-admin-section]").forEach((button) => {
    const active = button.dataset.adminSection === target;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const content = document.querySelector(".admin-content");
  if (content) content.scrollTop = 0;
  if (target === "videos") renderLocalVideoTarget();
  if (target === "activity") {
    activityBrowsingHistory = false;
    void loadAdminActivity(false, true);
  }
}

let activityBefore = null;
let activityLoading = false;
let activityBrowsingHistory = false;
let activityRequestVersion = 0;
function renderActivityUserFilter() {
  const select = document.querySelector("#admin-activity-user");
  if (!select) return;
  const selected = select.value;
  const all = document.createElement("option");
  all.value = "";
  all.textContent = "Minden felhasználó";
  select.replaceChildren(all);
  for (const user of adminUsers) {
    const option = document.createElement("option");
    option.value = String(user.id);
    option.textContent = user.displayName ? `${user.displayName} · ${user.email}` : user.email;
    select.append(option);
  }
  select.value = [...select.options].some((option) => option.value === selected) ? selected : "";
  window.moviexScreenShare?.updateRequestButton();
  if (selected && !select.value && adminDialog.open &&
      !document.querySelector('[data-admin-panel="activity"]').hidden) {
    activityBefore = null;
    activityBrowsingHistory = false;
    void loadAdminActivity(false, true);
  }
}

async function loadAdminActivity(append = false, force = false) {
  if ((activityLoading && !force) || !currentUser || currentUser.role !== "admin") return;
  const userId = currentUser.id;
  const selectedUser = document.querySelector("#admin-activity-user").value;
  const version = ++activityRequestVersion;
  activityLoading = true;
  const errorElement = document.querySelector("#admin-activity-error");
  errorElement.hidden = true;
  try {
    const params = new URLSearchParams();
    if (selectedUser) params.set("userId", selectedUser);
    if (append && activityBefore) params.set("before", String(activityBefore));
    const suffix = params.toString();
    const result = await requestApi(`/admin/activity${suffix ? `?${suffix}` : ""}`, { deduplicate: false });
    if (version !== activityRequestVersion || currentUser?.id !== userId ||
        currentUser.role !== "admin" || !adminDialog.open) return;
    const active = document.querySelector("#admin-activity-active");
    active.replaceChildren();
    for (const item of result.active) {
      const row = document.createElement("p");
      const episode = item.season === null ? "" : ` · ${item.season}. évad · ${item.episode}. epizód`;
      const position = item.position === null ? "idő nem elérhető" : formatPlaybackPosition(item.position);
      row.textContent = `${item.displayName} · ${item.title}${episode} · ${position}`;
      active.append(row);
    }
    if (!result.active.length) active.textContent = "Nincs a szűrésnek megfelelő megosztott aktív lejátszás.";
    const list = document.querySelector("#admin-activity-events");
    if (!append) list.replaceChildren();
    for (const item of result.events) {
      const row = document.createElement("p");
      const date = new Date(item.createdAt).toLocaleString("hu-HU");
      row.textContent = `${date} · ${item.displayName} · ${item.detail}`;
      list.append(row);
    }
    if (!append && !result.events.length) list.textContent = "Nincs a szűrésnek megfelelő megosztott aktivitás.";
    activityBefore = result.events.length ? result.events[result.events.length - 1].id : null;
    document.querySelector("#admin-activity-more").hidden = !result.hasMore;
  } catch (error) {
    if (version === activityRequestVersion && currentUser?.id === userId) {
      errorElement.textContent = `Az aktivitás betöltése nem sikerült: ${error.message}`;
      errorElement.hidden = false;
    }
  } finally {
    if (version === activityRequestVersion) activityLoading = false;
  }
}
document.querySelector("#refresh-admin-activity")?.addEventListener("click", () => {
  activityBrowsingHistory = false;
  void loadAdminActivity(false, true);
});
document.querySelector("#admin-activity-more")?.addEventListener("click", () => {
  activityBrowsingHistory = true;
  void loadAdminActivity(true);
});
document.querySelector("#admin-activity-user")?.addEventListener("change", () => {
  activityBefore = null;
  activityBrowsingHistory = false;
  document.querySelector("#admin-activity-active").replaceChildren();
  document.querySelector("#admin-activity-events").replaceChildren();
  document.querySelector("#admin-activity-more").hidden = true;
  void loadAdminActivity(false, true);
});

async function loadAdminPanel() {
  const errorElement = document.querySelector("#admin-error");
  errorElement.hidden = true;
  document.querySelector("#admin-user-rows").innerHTML = "";
  try {
    const [stats, result] = await Promise.all([
      requestApi("/admin/stats"),
      requestApi("/admin/users")
    ]);
    document.querySelector("#admin-total-users").textContent = String(stats.totalUsers);
    document.querySelector("#admin-total-admins").textContent = String(stats.totalAdmins);
    document.querySelector("#admin-new-users").textContent = String(stats.newUsers);
    document.querySelector("#admin-total-sessions").textContent = String(stats.activeSessions ?? 0);
    document.querySelector("#admin-total-reviews").textContent = String(stats.totalReviews ?? 0);
    document.querySelector("#admin-total-emails").textContent = String(stats.totalEmails ?? 0);
    document.querySelector("#admin-total-emails-note").textContent =
      Number(stats.failedEmails || 0) > 0
        ? `${stats.failedEmails} sikertelen`
        : "naplózott üzenet";
    adminUsers = result.users;
    renderActivityUserFilter();
    renderAdminUsers();
    void refreshAdminHealth();
    void refreshAdminDiagnostics();
    void loadAdminReviews();
    void loadAdminEmail();
    void loadAdminAudit();
    void refreshCatalogMergeJob();
    void loadLocalVideoLibrary();
    await Promise.all([loadAdminRequests(), loadAdminCatalogTitles()]);
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  }
}

let adminUsers = [];
let adminReviews = [];
let adminAuditEntries = [];
let adminEmailState = null;

function formatBackupBytes(bytes) {
  const value = Number(bytes || 0);
  if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

function formatBackupDate(value, withTime = true) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return withTime
    ? date.toLocaleString("hu-HU", { dateStyle: "short", timeStyle: "short" })
    : date.toLocaleDateString("hu-HU");
}

async function loadMysqlBackups() {
  const errorElement = document.querySelector("#admin-mysql-backups-error");
  const lastErrorElement = document.querySelector("#mysql-backup-last-error");
  errorElement.hidden = true;
  if (lastErrorElement) lastErrorElement.hidden = true;
  try {
    const result = await requestApi("/admin/mysql-backups");
    const status = result.status;
    document.querySelector("#mysql-backup-enabled").textContent = status.running ? "Mentés fut…" : (status.enabled ? "Be" : "Ki");
    document.querySelector("#mysql-backup-interval").textContent = `${status.intervalSeconds} mp`;
    document.querySelector("#mysql-backup-retention").textContent = String(status.retention);
    document.querySelector("#mysql-backup-last").textContent = status.lastBackup
      ? `${formatBackupDate(status.lastBackup.createdAt)} · ${formatBackupBytes(status.lastBackup.sizeBytes)}`
      : "Még nincs";
    document.querySelector("#mysql-backup-next").textContent = status.enabled
      ? (status.nextRunAt ? formatBackupDate(status.nextRunAt) : "Ütemezve")
      : "Kikapcsolva";
    const summary = result.summary || {
      count: result.backups.length,
      totalBytes: result.backups.reduce((sum, backup) => sum + Number(backup.sizeBytes || 0), 0)
    };
    document.querySelector("#mysql-backup-total").textContent =
      `${summary.count} db · ${formatBackupBytes(summary.totalBytes)}`;
    document.querySelector("#mysql-backup-count").textContent = `${summary.count} mentés`;
    document.querySelector("#mysql-backup-enabled-input").checked = status.enabled;
    document.querySelector("#mysql-backup-interval-input").value = String(status.intervalSeconds);
    document.querySelector("#mysql-backup-retention-input").value = String(status.retention);
    const createButton = document.querySelector("#mysql-backup-create");
    if (createButton) {
      createButton.disabled = Boolean(status.running);
      createButton.textContent = status.running ? "Mentés készül…" : "Mentés létrehozása";
    }
    if (lastErrorElement && status.lastError) {
      lastErrorElement.textContent = `Legutóbbi mentési hiba: ${status.lastError}`;
      lastErrorElement.hidden = false;
    }
    const list = document.querySelector("#mysql-backup-list");
    list.replaceChildren();
    if (!result.backups.length) {
      list.textContent = "Még nincs elérhető mentés.";
      return;
    }
    for (const backup of result.backups) {
      const row = document.createElement("div");
      row.className = "admin-email-log-row admin-backup-row";
      const details = document.createElement("div");
      details.className = "admin-backup-details";
      const title = document.createElement("strong");
      title.textContent = backup.name;
      const meta = document.createElement("span");
      meta.textContent = `${formatBackupDate(backup.createdAt)} · ${formatBackupBytes(backup.sizeBytes)}`;
      details.append(title, meta);
      const actions = document.createElement("div");
      actions.className = "admin-backup-actions";
      const download = document.createElement("a");
      download.className = "button button-quiet";
      download.href = `${API_BASE}/admin/mysql-backups/${encodeURIComponent(backup.name)}/download`;
      download.textContent = "Letöltés";
      download.setAttribute("download", backup.name);
      const verify = document.createElement("button");
      verify.type = "button";
      verify.className = "button button-quiet";
      verify.textContent = "Ellenőrzés";
      verify.addEventListener("click", async () => {
        verify.disabled = true;
        verify.textContent = "Ellenőrzés…";
        try {
          const verification = await requestApi("/admin/mysql-backups/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: backup.name })
          });
          const result = verification.result;
          showToast(result.valid
            ? `A mentés ellenőrzése sikeres (${formatBackupBytes(result.sizeBytes)}).`
            : `A mentés hibás vagy hiányos: fejléc ${result.hasHeader ? "OK" : "hiányzik"}, lezárás ${result.hasFooter ? "OK" : "hiányzik"}.`);
        } catch (error) {
          showToast(`Az ellenőrzés nem sikerült: ${error.message}`);
        } finally {
          verify.disabled = false;
          verify.textContent = "Ellenőrzés";
        }
      });
      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "button button-quiet";
      restore.textContent = "Visszaállítás";
      restore.addEventListener("click", async () => {
        const confirmation = window.prompt(`A „${backup.name}” mentés visszaállítása felülírja az aktuális MySQL adatokat. Írd be: VISSZAÁLLÍTÁS`);
        if (confirmation !== "VISSZAÁLLÍTÁS") return;
        restore.disabled = true;
        try {
          await requestApi("/admin/mysql-backups/restore", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: backup.name, confirm: confirmation })
          });
          showToast("A MySQL adatbázis visszaállítása elkészült.");
          await loadMysqlBackups();
        } catch (error) {
          showToast(`A visszaállítás nem sikerült: ${error.message}`);
        } finally {
          restore.disabled = false;
        }
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "button button-quiet admin-danger";
      remove.textContent = "Törlés";
      remove.addEventListener("click", async () => {
        const confirmed = window.confirm(`Biztosan törlöd a(z) „${backup.name}” mentési fájlt?`);
        if (!confirmed) return;
        remove.disabled = true;
        try {
          await requestApi(`/admin/mysql-backups/${encodeURIComponent(backup.name)}`, { method: "DELETE" });
          showToast("A mentési fájl törölve.");
          await loadMysqlBackups();
        } catch (error) {
          showToast(`A mentés törlése nem sikerült: ${error.message}`);
        } finally {
          remove.disabled = false;
        }
      });
      actions.append(download, verify, restore, remove);
      row.append(details, actions);
      list.append(row);
    }
  } catch (error) {
    errorElement.textContent = `A MySQL mentések betöltése nem sikerült: ${error.message}`;
    errorElement.hidden = false;
  }
}

async function refreshAdminHealth() {
  const apiHealth = document.querySelector("#admin-api-health");
  const configHealth = document.querySelector("#admin-public-config-health");
  const healthTime = document.querySelector("#admin-health-time");
  const startedAt = performance.now();
  try {
    await requestApi("/auth/me");
    apiHealth.textContent = `OK · ${Math.round(performance.now() - startedAt)} ms`;
  } catch {
    apiHealth.textContent = "Hiba";
  }
  try {
    await requestApi("/public-config");
    configHealth.textContent = "OK";
  } catch {
    configHealth.textContent = "Hiba";
  }
  healthTime.textContent = new Date().toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit" });
  try {
    const overview = await requestApi("/admin/overview");
    document.querySelector("#admin-overview-catalog").textContent = String(overview.catalogTitles);
    document.querySelector("#admin-overview-links").textContent = String(overview.mediaLinks);
    document.querySelector("#admin-overview-requests").textContent = String(overview.requests);
    document.querySelector("#admin-overview-pending").textContent = String(overview.pendingRequests);
    document.querySelector("#admin-overview-reviews").textContent = String(overview.reviews ?? 0);
    document.querySelector("#admin-overview-shared").textContent = String(overview.sharedLists ?? 0);
  } catch {
    ["#admin-overview-catalog", "#admin-overview-links", "#admin-overview-requests",
      "#admin-overview-pending", "#admin-overview-reviews", "#admin-overview-shared"]
      .forEach((selector) => { document.querySelector(selector).textContent = "Hiba"; });
  }
}

async function refreshAdminDiagnostics() {
  const setText = (selector, text) => {
    const element = document.querySelector(selector);
    if (element) element.textContent = text;
  };
  try {
    const diagnostics = await requestApi("/admin/diagnostics");
    setText("#admin-tmdb-health", diagnostics.tmdbConfigured ? "Beállítva" : "Hiányzik");
    setText("#admin-region-health", diagnostics.watchRegion || "—");
    setText("#admin-database-health", String(diagnostics.database || "—").toUpperCase());
    const shareCalls = Number(diagnostics.screenShare?.calls || 0);
    setText("#admin-screen-share-health",
      `${diagnostics.screenShare?.active ?? 0} aktív · ${diagnostics.screenShare?.pending ?? 0} várakozik` +
      (shareCalls ? ` · ${shareCalls} hívás` : ""));
    setText("#admin-video-health",
      `${diagnostics.uploadedVideos ?? 0} feltöltés · ${diagnostics.folderVideos ?? 0} mappa`);
    setText("#admin-share-disabled-health", `${diagnostics.screenShare?.disabledUsers ?? 0} felhasználó`);
    const backup = diagnostics.mysqlBackup;
    setText("#admin-backup-health", !backup?.available
      ? "Csak MySQL"
      : `${backup.enabled ? "Be" : "Ki"}${backup.backupCount ? ` · ${backup.backupCount} db` : " · nincs mentés"}${backup.running ? " · fut" : ""}`);
  } catch {
    ["#admin-tmdb-health", "#admin-region-health", "#admin-database-health",
      "#admin-screen-share-health", "#admin-video-health", "#admin-share-disabled-health",
      "#admin-backup-health"]
      .forEach((selector) => setText(selector, "Hiba"));
  }
}

document.querySelector("#refresh-admin-overview")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = "Frissítés…";
  try {
    await Promise.all([refreshAdminHealth(), refreshAdminDiagnostics(), loadAdminEmail(), loadAdminAudit()]);
    showToast("Admin áttekintés frissítve.");
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
});

let adminOverviewTimer = null;
const adminDialog = document.querySelector("#admin-dialog");
function syncAdminOverviewTimer() {
  if (adminOverviewTimer) {
    clearInterval(adminOverviewTimer);
    adminOverviewTimer = null;
  }
  if (adminDialog?.open) {
    adminOverviewTimer = setInterval(() => {
      if (!document.hidden) {
        void refreshAdminHealth();
        void refreshAdminDiagnostics();
        if (!activityBrowsingHistory && !document.querySelector('[data-admin-panel="activity"]').hidden) void loadAdminActivity();
      }
    }, 30000);
  }
}
adminDialog?.addEventListener("close", syncAdminOverviewTimer);
adminDialog?.addEventListener("toggle", syncAdminOverviewTimer);
if (adminDialog) new MutationObserver(syncAdminOverviewTimer).observe(adminDialog, { attributes: true, attributeFilter: ["open"] });

function renderAdminUsers() {
  const query = (document.querySelector("#admin-user-search")?.value || "").trim().toLocaleLowerCase("hu");
  const roleFilter = document.querySelector("#admin-user-role-filter")?.value || "all";
  const filtered = adminUsers.filter((user) => {
    const roleMatch = roleFilter === "all" || user.role === roleFilter;
    return roleMatch && `${user.displayName || ""} ${user.email} ${user.role}`.toLocaleLowerCase("hu").includes(query);
  });
  const adminCount = adminUsers.filter((user) => user.role === "admin").length;
  document.querySelector("#admin-nav-user-count").textContent = String(adminUsers.length);
  document.querySelector("#admin-user-count").textContent = `${filtered.length} / ${adminUsers.length} fiók`;
  const rows = document.querySelector("#admin-user-rows");
  if (!filtered.length) {
    rows.innerHTML = `<tr><td colspan="6" class="admin-table-empty">Nincs a szűrésnek megfelelő fiók.</td></tr>`;
    return;
  }
  rows.innerHTML = filtered.map((user) => {
    const created = new Date(user.createdAt);
    const date = Number.isNaN(created.getTime()) ? "—" : created.toLocaleDateString("hu-HU");
    const isSelf = Number(user.id) === Number(currentUser.id);
    const roleDisabled = isSelf ? " disabled" : "";
    const lastAdmin = user.role === "admin" && adminCount <= 1;
    const deleteDisabled = isSelf || lastAdmin ? " disabled" : "";
    const logoutDisabled = isSelf ? " disabled" : "";
    const displayName = user.displayName || user.email.split("@")[0] || "Felhasználó";
    const initial = displayName.trim().charAt(0).toLocaleUpperCase("hu") || "?";
    const chips = [
      `<span class="admin-activity-chip">${Number(user.favoritesCount || 0)} lista</span>`,
      `<span class="admin-activity-chip">${Number(user.progressCount || 0)} folytatás</span>`,
      `<span class="admin-activity-chip">${Number(user.reviewsCount || 0)} értékelés</span>`,
      `<span class="admin-activity-chip">${Number(user.devicesCount || 0)} TV</span>`
    ];
    if (user.emailNotifications === false) {
      chips.push(`<span class="admin-activity-chip is-muted">Nincs hírlevél</span>`);
    }
    const sessionCount = Number(user.activeSessions || 0);
    return `<tr>
      <td>
        <div class="admin-user-cell">
          <span class="admin-user-avatar" aria-hidden="true">${escapeHtml(initial)}</span>
          <span class="admin-user-identity">
            <strong>${escapeHtml(displayName)}${isSelf ? ` <em class="admin-self-badge">Te</em>` : ""}</strong>
            <small>${escapeHtml(user.email)}</small>
          </span>
        </div>
      </td>
      <td><select data-user-role="${user.id}" aria-label="${escapeHtml(user.email)} jogosultsága"${roleDisabled}>
        <option value="user"${user.role === "user" ? " selected" : ""}>Felhasználó</option>
        <option value="admin"${user.role === "admin" ? " selected" : ""}>Admin</option>
      </select></td>
      <td class="admin-user-activity"><div class="admin-activity-chips">${chips.join("")}</div></td>
      <td><span class="admin-session-pill ${sessionCount ? "is-online" : "is-offline"}">${sessionCount} aktív</span></td>
      <td>${escapeHtml(date)}</td>
      <td class="admin-user-actions">
        <button type="button" class="button button-quiet" data-admin-user-message="${user.id}"${isSelf ? " disabled" : ""}>Üzenet</button>
        <button type="button" class="button button-quiet" data-admin-user-reset="${user.id}" title="Jelszó-visszaállító e-mail küldése">Jelszó-link</button>
        <button type="button" class="button button-quiet" data-admin-user-logout="${user.id}"${logoutDisabled}>Kiléptetés</button>
        <button type="button" class="button button-quiet admin-danger" data-admin-user-delete="${user.id}"${deleteDisabled}>Törlés</button>
      </td>
    </tr>`;
  }).join("");
}

async function loadAdminReviews() {
  const list = document.querySelector("#admin-review-list");
  const errorElement = document.querySelector("#admin-review-error");
  if (!list) return;
  errorElement.hidden = true;
  list.replaceChildren();
  try {
    const result = await requestApi("/admin/reviews");
    adminReviews = result.reviews;
    renderAdminReviews();
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  }
}

function renderAdminReviews() {
  const list = document.querySelector("#admin-review-list");
  if (!list) return;
  const query = (document.querySelector("#admin-review-search")?.value || "").trim().toLocaleLowerCase("hu");
  const ratingFilter = document.querySelector("#admin-review-rating-filter")?.value || "all";
  const filtered = adminReviews.filter((review) => {
    const rating = Number(review.rating || 0);
    const ratingMatch = ratingFilter === "all" ||
      (ratingFilter === "high" && rating >= 8) ||
      (ratingFilter === "mid" && rating >= 5 && rating < 8) ||
      (ratingFilter === "low" && rating < 5);
    return ratingMatch &&
      `${review.title} ${review.author} ${review.email} ${review.comment || ""} ${review.mediaType}`
        .toLocaleLowerCase("hu").includes(query);
  });
  const count = document.querySelector("#admin-review-count");
  if (count) count.textContent = `${filtered.length} / ${adminReviews.length} értékelés`;
  list.replaceChildren();
  if (!adminReviews.length) {
    list.textContent = "Még nincs közösségi értékelés.";
    return;
  }
  if (!filtered.length) {
    list.textContent = "Nincs a keresésnek vagy szűrésnek megfelelő értékelés.";
    return;
  }
  for (const review of filtered) {
    const item = document.createElement("article");
    item.className = "admin-review-item";
    const heading = document.createElement("div");
    heading.className = "admin-review-heading";
    const title = document.createElement("button");
    title.type = "button";
    title.className = "admin-review-title link-button";
    title.dataset.adminReviewOpen = `${review.mediaType}:${review.tmdbId}`;
    title.textContent = `${review.title} · ★ ${review.rating}/10`;
    const meta = document.createElement("small");
    const date = new Date(review.updatedAt);
    meta.textContent = [
      review.author,
      review.email,
      Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("hu-HU")
    ].filter(Boolean).join(" · ");
    heading.append(title, meta);
    const comment = document.createElement("p");
    comment.textContent = review.comment || "Nincs hozzászólás.";
    const actions = document.createElement("div");
    actions.className = "admin-review-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "button button-quiet";
    open.dataset.adminReviewOpen = `${review.mediaType}:${review.tmdbId}`;
    open.textContent = "Adatlap megnyitása";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button button-quiet admin-danger";
    remove.dataset.adminReviewDelete = `${review.userId}:${review.mediaType}:${review.tmdbId}`;
    remove.textContent = "Törlés";
    actions.append(open, remove);
    item.append(heading, comment, actions);
    list.append(item);
  }
}

const ADMIN_EMAIL_KIND_LABELS = {
  password_reset: "Jelszó-visszaállítás",
  admin_password_reset: "Admin jelszó-link",
  password_changed: "Jelszó módosítva",
  welcome: "Üdvözlő levél",
  admin_test: "SMTP teszt",
  broadcast: "Hírlevél",
  other: "Egyéb"
};

const ADMIN_EMAIL_STATUS_LABELS = {
  sent: "Elküldve",
  failed: "Sikertelen",
  skipped: "Kihagyva"
};

async function loadAdminEmail() {
  const logElement = document.querySelector("#admin-email-log");
  if (!logElement) return;
  try {
    const data = await requestApi("/admin/email");
    adminEmailState = data;
    const smtp = data.smtp;
    const statusLabel = document.querySelector("#admin-smtp-status");
    const badge = document.querySelector("#admin-smtp-badge");
    const health = document.querySelector("#admin-smtp-health");
    const configured = Boolean(smtp.configured);
    statusLabel.textContent = configured ? "SMTP aktív" : "SMTP nincs beállítva";
    badge.textContent = configured ? "Működik" : "Beállítatlan";
    badge.className = `admin-status-badge ${configured ? "is-ok" : "is-off"}`;
    if (health) health.textContent = configured ? "OK" : "Nincs beállítva";
    document.querySelector("#admin-smtp-host").textContent = configured
      ? `${smtp.host}:${smtp.port}` : "—";
    document.querySelector("#admin-smtp-from").textContent = configured
      ? `${smtp.fromName ? `${smtp.fromName} <${smtp.from}>` : smtp.from}` : "—";
    document.querySelector("#admin-smtp-secure").textContent = configured
      ? (smtp.secure ? "TLS (SMTPS)" : `STARTTLS / ${smtp.port === 587 ? "587-es port" : "normál kapcsolat"}`) : "—";
    document.querySelector("#admin-email-sent").textContent = String(data.stats.sent ?? 0);
    document.querySelector("#admin-email-failed").textContent = String(data.stats.failed ?? 0);
    document.querySelector("#admin-email-skipped").textContent = String(data.stats.skipped ?? 0);
    document.querySelector("#admin-email-subscribers").textContent = String(data.stats.subscribers ?? 0);
    document.querySelector("#admin-email-unsubscribed").textContent = String(data.stats.unsubscribed ?? 0);
    renderAdminEmailLog(data.log || []);
  } catch {
    const badge = document.querySelector("#admin-smtp-badge");
    document.querySelector("#admin-smtp-status").textContent = "Nem sikerült betölteni";
    badge.textContent = "Hiba";
    badge.className = "admin-status-badge is-error";
    const health = document.querySelector("#admin-smtp-health");
    if (health) health.textContent = "Hiba";
    logElement.textContent = "Az e-mail állapot nem tölthető be.";
  }
}

function renderAdminEmailLog(entries) {
  const logElement = document.querySelector("#admin-email-log");
  if (!logElement) return;
  logElement.replaceChildren();
  if (!entries.length) {
    logElement.textContent = "Még nincs e-mail naplóbejegyzés.";
    return;
  }
  for (const entry of entries) {
    const item = document.createElement("article");
    item.className = "admin-email-log-item";
    const head = document.createElement("div");
    head.className = "admin-email-log-head";
    const recipient = document.createElement("strong");
    recipient.textContent = entry.recipient;
    const badge = document.createElement("span");
    badge.className = `admin-status-badge is-${entry.status}`;
    badge.textContent = ADMIN_EMAIL_STATUS_LABELS[entry.status] || entry.status;
    head.append(recipient, badge);
    const subject = document.createElement("div");
    subject.className = "admin-email-log-subject";
    subject.textContent = entry.subject;
    const meta = document.createElement("small");
    const date = new Date(entry.createdAt);
    const dateLabel = Number.isNaN(date.getTime())
      ? "" : date.toLocaleString("hu-HU", { dateStyle: "short", timeStyle: "short" });
    meta.textContent = [
      ADMIN_EMAIL_KIND_LABELS[entry.kind] || entry.kind,
      dateLabel
    ].filter(Boolean).join(" · ");
    item.append(head, subject, meta);
    if (entry.error) {
      const error = document.createElement("p");
      error.className = "admin-email-log-error";
      error.textContent = entry.error;
      item.append(error);
    }
    logElement.append(item);
  }
}

const ADMIN_AUDIT_LABELS = {
  "user.role": "Szerepkör módosítva",
  "user.logout": "Felhasználó kiléptetve",
  "user.delete": "Fiók törölve",
  "user.password_reset_email": "Jelszó-visszaállító e-mail",
  "review.delete": "Értékelés törölve",
  "email.test": "Teszt e-mail",
  "email.broadcast": "Hírlevél kiküldve",
  "mysql_backup.settings": "Mentés beállításai",
  "mysql_backup.create": "MySQL mentés készült",
  "mysql_backup.restore": "MySQL visszaállítás",
  "mysql_backup.delete": "MySQL mentés törölve",
  "mysql_backup.verify": "MySQL mentés ellenőrzése",
  "mysql_backup.download": "MySQL mentés letöltve",
  "catalog.auto_merge": "Automatikus összevonás",
  "catalog.auto_merge_cancelled": "Összevonás megszakítva"
};

async function loadAdminAudit() {
  const errorElement = document.querySelector("#admin-audit-error");
  if (!errorElement) return;
  errorElement.hidden = true;
  try {
    const result = await requestApi("/admin/audit?limit=60");
    adminAuditEntries = result.entries;
    renderAdminAudit();
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  }
}

function renderAdminAudit() {
  const query = (document.querySelector("#admin-audit-search")?.value || "").trim().toLocaleLowerCase("hu");
  const filteredEntries = query
    ? adminAuditEntries.filter((entry) =>
        `${ADMIN_AUDIT_LABELS[entry.action] || entry.action} ${entry.action} ${entry.target || ""} ${entry.details || ""} ${entry.actorEmail || ""}`
          .toLocaleLowerCase("hu").includes(query))
    : adminAuditEntries;
  const auditCount = document.querySelector("#admin-audit-count");
  if (auditCount) {
    auditCount.textContent = query
      ? `${filteredEntries.length} / ${adminAuditEntries.length} bejegyzés`
      : `${adminAuditEntries.length} bejegyzés`;
  }
  const renderInto = (container, entries, emptyMessage) => {
    if (!container) return;
    container.replaceChildren();
    if (!entries.length) {
      container.textContent = emptyMessage;
      return;
    }
    for (const entry of entries) {
      const item = document.createElement("article");
      item.className = "admin-audit-item";
      const badge = document.createElement("span");
      badge.className = "admin-audit-action";
      badge.textContent = ADMIN_AUDIT_LABELS[entry.action] || entry.action;
      const content = document.createElement("div");
      content.className = "admin-audit-content";
      const title = document.createElement("strong");
      title.textContent = entry.target || "—";
      const details = document.createElement("p");
      details.textContent = entry.details || "—";
      const meta = document.createElement("small");
      const date = new Date(entry.createdAt);
      meta.textContent = [
        entry.actorEmail,
        Number.isNaN(date.getTime())
          ? "" : date.toLocaleString("hu-HU", { dateStyle: "short", timeStyle: "short" })
      ].filter(Boolean).join(" · ");
      content.append(title, details, meta);
      item.append(badge, content);
      container.append(item);
    }
  };
  renderInto(document.querySelector("#admin-audit-list"), filteredEntries, query
    ? "Nincs a keresésnek megfelelő adminisztrátori művelet."
    : "Még nincs adminisztrátori művelet.");
  renderInto(document.querySelector("#admin-recent-audit"), adminAuditEntries.slice(0, 5), "Még nincs adminisztrátori művelet.");
}

function renderAdminCatalogTitles() {
  const list = document.querySelector("#admin-catalog-list");
  const query = document.querySelector("#admin-catalog-search").value.trim().toLocaleLowerCase("hu");
  const titles = adminCatalogTitles.filter((film) =>
    `${film.title} ${film.year || ""} ${film.mediaType} ${film.type}`.toLocaleLowerCase("hu").includes(query));
  list.replaceChildren();
  renderCatalogMergeOptions();
  if (!titles.length) {
    list.textContent = adminCatalogTitles.length
      ? "Nincs a keresésnek megfelelő adatlap."
      : "Még nincs mentett adatlap.";
    return;
  }
  for (const film of titles) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "admin-catalog-item";
    button.dataset.adminCatalogTitle = film.key;
    const title = document.createElement("strong");
    title.textContent = film.title;
    const meta = document.createElement("small");
    meta.textContent = `${film.mediaType === "tv" ? "Sorozat" : "Film"} · ${film.year || "Év nélkül"}${film.isCustom ? " · Saját adatlap" : ""}`;
    button.append(title, meta);
    list.append(button);
  }
}

function renderCatalogMergeOptions() {
  const targetSelect = document.querySelector("#catalog-merge-target");
  const sourceSelect = document.querySelector("#catalog-merge-source");
  if (!targetSelect || !sourceSelect) return;
  const selectedTarget = targetSelect.value;
  const selectedSource = sourceSelect.value;
  const source = adminCatalogTitles.find((film) => film.key === selectedSource);
  const isCrossTypeSeriesMerge = (target) =>
    source?.isCustom === true && source.mediaType === "movie" && target.mediaType === "tv";
  const addPlaceholder = (select, label) => {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = label;
    select.append(option);
  };
  const optionLabel = (film) => {
    const artwork = film.posterPath ? "poszter" : "háttérkép";
    const savedFilm = adminCatalogTitles.find((item) => item.key === film.key);
    const loaded = Boolean(savedFilm);
    const loadedWithoutArtwork = loaded && !savedFilm.posterPath && !savedFilm.backdropPath;
    const sourceLabel = loadedWithoutArtwork
      ? "TMDB-kép, adatlap kiegészítése"
      : !loaded ? "TMDB-kép, még nincs betöltve" : film.isCustom ? "Saját adatlap" : "TMDB";
    return `${film.title} · ${film.mediaType === "tv" ? "Sorozat" : "Film"} · ${film.year || "Év nélkül"} · ${sourceLabel}${film.posterPath || film.backdropPath ? ` · ${artwork}` : ""}`;
  };

  targetSelect.replaceChildren();
  sourceSelect.replaceChildren();
  addPlaceholder(targetSelect, source
    ? "Válaszd ki a képes adatlapot"
    : "Először válaszd ki a beolvasztandó adatlapot");
  addPlaceholder(sourceSelect, "Válaszd ki a beolvasztandó adatlapot");
  for (const film of adminCatalogTitles) {
    const sourceOption = document.createElement("option");
    sourceOption.value = film.key;
    sourceOption.textContent = optionLabel(film);
    sourceSelect.append(sourceOption);
    if ((film.mediaType === source?.mediaType || isCrossTypeSeriesMerge(film)) &&
        (film.posterPath || film.backdropPath)) {
      const targetOption = document.createElement("option");
      targetOption.value = film.key;
      targetOption.textContent = optionLabel(film);
      targetSelect.append(targetOption);
    }
  }
  for (const film of catalogMergeSearchResults) {
    if ((film.mediaType !== source?.mediaType && !isCrossTypeSeriesMerge(film)) ||
        adminCatalogTitles.some((item) => item.key === film.key &&
          (item.posterPath || item.backdropPath)) ||
        (!film.posterPath && !film.backdropPath)) continue;
    const targetOption = document.createElement("option");
    targetOption.value = film.key;
    targetOption.textContent = optionLabel(film);
    targetSelect.append(targetOption);
  }
  targetSelect.value = [...targetSelect.options].some((option) => option.value === selectedTarget)
    ? selectedTarget : "";
  sourceSelect.value = [...sourceSelect.options].some((option) => option.value === selectedSource)
    ? selectedSource : "";
  updateCatalogMergeAvailability();
}

function updateCatalogMergeAvailability() {
  const submit = document.querySelector("#catalog-merge-submit");
  const target = document.querySelector("#catalog-merge-target");
  const source = document.querySelector("#catalog-merge-source");
  if (submit && target && source) {
    const targetFilm = adminCatalogTitles.find((film) => film.key === target.value &&
      (film.posterPath || film.backdropPath)) ||
      catalogMergeSearchResults.find((film) => film.key === target.value);
    const sourceFilm = adminCatalogTitles.find((film) => film.key === source.value);
    const compatibleTypes = sourceFilm && targetFilm &&
      (sourceFilm.mediaType === targetFilm.mediaType ||
        (sourceFilm.isCustom === true && sourceFilm.mediaType === "movie" &&
          targetFilm.mediaType === "tv"));
    submit.disabled = !targetFilm || !sourceFilm || targetFilm.key === sourceFilm.key ||
      !compatibleTypes;
  }
}

function getCatalogMergeTarget(key) {
  return adminCatalogTitles.find((film) => film.key === key &&
    (film.posterPath || film.backdropPath)) ||
    catalogMergeSearchResults.find((film) => film.key === key &&
      (film.posterPath || film.backdropPath));
}

function renderCatalogMergeSearchResults() {
  const list = document.querySelector("#catalog-merge-search-results");
  list.replaceChildren();
  const source = adminCatalogTitles.find((film) =>
    film.key === document.querySelector("#catalog-merge-source").value);
  const results = catalogMergeSearchResults.filter((film) =>
    (film.mediaType === source?.mediaType ||
      (source?.isCustom === true && source.mediaType === "movie" && film.mediaType === "tv")) &&
    (film.posterPath || film.backdropPath));
  if (!results.length) {
    list.textContent = catalogMergeSearchResults.length
      ? "Nincs képpel rendelkező találat ehhez a filmtípushoz."
      : "Keress rá a TMDB-n egy filmre vagy sorozatra.";
    return;
  }
  for (const film of results) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "catalog-merge-search-item";
    button.dataset.catalogMergeSearchTitle = film.key;
    const image = document.createElement("img");
    image.src = posterUrl(film.posterPath || film.backdropPath, "w185");
    image.alt = "";
    image.loading = "lazy";
    const details = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = film.title;
    const meta = document.createElement("small");
    meta.textContent = `${film.year || "Év nélkül"} · ${film.mediaType === "tv" ? "Sorozat" : "Film"}${adminCatalogTitles.some((item) => item.key === film.key) ? " · már betöltve" : " · még nincs betöltve"}`;
    details.append(title, meta);
    button.append(image, details);
    list.append(button);
  }
}

async function loadAdminCatalogTitles() {
  const error = document.querySelector("#admin-catalog-error");
  error.hidden = true;
  try {
    const result = await requestApi("/catalog/added");
    adminCatalogTitles = result.titles;
    renderAdminCatalogTitles();
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  }
}

async function openSourceDirectory() {
  showAdminSection("sources");
  const panel = document.querySelector("#source-directory-panel");
  panel.hidden = false;
  await loadSourceDirectory();
  populateBulkSourceTitles();
}

let sourceDirectoryOffset = 0;
let sourceDirectoryTotal = 0;
let sourceDirectoryLoading = false;
async function loadSourceDirectory(reset = true) {
  if (typeof reset !== "boolean") reset = true;
  if (sourceDirectoryLoading) return;
  sourceDirectoryLoading = true;
  const error = document.querySelector("#source-directory-error");
  const moreButton = document.querySelector("#load-more-source-directory");
  error.hidden = true;
  try {
    if (reset) {
      sourceDirectoryOffset = 0;
      document.querySelector("#source-directory-list").replaceChildren();
      moreButton.hidden = true;
    }
    const result = await requestApi(`/admin/source-directory?limit=100&offset=${sourceDirectoryOffset}`);
    sourceDirectoryTotal = Number(result.total || 0);
    const list = document.querySelector("#source-directory-list");
    if (reset && !result.sources.length) {
      list.textContent = "Még nincs mentett forrás.";
      moreButton.hidden = true;
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const source of result.sources) {
      const row = document.createElement("div");
      row.className = "source-directory-row";
      const title = document.createElement("small");
      title.textContent = `${source.title}${source.season_number === null ? "" : ` · ${source.season_number}. évad ${source.episode_number}. epizód`}`;
      const label = document.createElement("input");
      label.value = source.label;
      label.maxLength = 100;
      label.dataset.sourceDirectoryLabel = String(source.id);
      const url = document.createElement("input");
      url.type = "url";
      const localPlayer = isLocalVideoPlayer(source.url);
      url.value = localPlayer ? new URL(source.url, window.location.origin).href : source.url;
      url.readOnly = localPlayer;
      url.dataset.sourceDirectoryUrl = String(source.id);
      const adblock = document.createElement("select");
      adblock.dataset.sourceDirectoryAdblock = String(source.id);
      for (const [value, text] of [["auto", "Automata"], ["on", "Adblock be"], ["off", "Adblock ki"]]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = text;
        adblock.append(option);
      }
      adblock.value = source.adblock_mode || "auto";
      enforceVoeAdblockOff(adblock, source.url);
      url.addEventListener("input", () => enforceVoeAdblockOff(adblock, url.value));
      const save = document.createElement("button");
      save.type = "button";
      save.className = "button button-quiet";
      save.textContent = "Mentés";
      save.dataset.saveSourceDirectory = String(source.id);
      if (localPlayer) {
        adblock.disabled = true;
        save.disabled = true;
        save.title = "A saját videó kapcsolata az adatlapnál távolítható el.";
      }
      row.append(title, label, url, adblock, save);
      fragment.append(row);
    }
    list.append(fragment);
    sourceDirectoryOffset += result.sources.length;
    moreButton.hidden = sourceDirectoryOffset >= sourceDirectoryTotal;
    moreButton.disabled = false;
    moreButton.textContent = "További források betöltése";
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  } finally {
    sourceDirectoryLoading = false;
  }
}

function populateBulkSourceTitles() {
  const select = document.querySelector("#bulk-source-title");
  select.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Válassz címhez tartozó adatlapot";
  select.append(placeholder);
  for (const film of adminCatalogTitles) {
    const option = document.createElement("option");
    option.value = film.key;
    option.textContent = `${film.title} · ${film.mediaType === "tv" ? "Sorozat" : "Film"}`;
    select.append(option);
  }
}

async function populateBulkSourceTvFields(film) {
  const fields = document.querySelector("#bulk-source-tv-fields");
  const seasonSelect = document.querySelector("#bulk-source-season");
  const episodeSelect = document.querySelector("#bulk-source-episode");
  seasonSelect.replaceChildren();
  episodeSelect.replaceChildren();
  fields.hidden = film?.mediaType !== "tv";
  if (film?.mediaType !== "tv") return;
  let seasons = film.seasons || [];
  if (!seasons.length) {
    const details = await requestApi(`/details/tv/${encodeURIComponent(film.tmdbId)}`);
    seasons = details.seasons || [];
  }
  for (const season of seasons) {
    const option = document.createElement("option");
    option.value = String(season.seasonNumber);
    option.textContent = `${season.seasonNumber}. évad`;
    seasonSelect.append(option);
  }
  await populateBulkSourceEpisodes(film, seasons[0]?.seasonNumber);
}

async function populateBulkSourceEpisodes(film, seasonNumber) {
  const episodeSelect = document.querySelector("#bulk-source-episode");
  episodeSelect.replaceChildren();
  if (!film || film.mediaType !== "tv") return;
  if (film.isCustom) {
    const season = (film.seasons || []).find((item) => item.seasonNumber === Number(seasonNumber));
    for (const episode of season?.episodes || []) {
      const option = document.createElement("option");
      option.value = String(episode.episodeNumber);
      option.textContent = `${episode.episodeNumber}. ${episode.name || "Epizód"}`;
      episodeSelect.append(option);
    }
    return;
  }
  const details = await requestApi(`/details/tv/${encodeURIComponent(film.tmdbId)}`);
  const season = (details.seasons || []).find((item) => item.seasonNumber === Number(seasonNumber));
  for (const episode of season?.episodes || []) {
    const option = document.createElement("option");
    option.value = String(episode.episodeNumber);
    option.textContent = `${episode.episodeNumber}. ${episode.name || "Epizód"}`;
    episodeSelect.append(option);
  }
}

const { parseMergeEpisodeTitle, parseMergeSeriesEpisodeTitle, findMergeEpisodeCoordinates } =
  window.createCatalogMergeTools(requestApi);

let catalogMergePollTimer = null;
let catalogMergeSeenJob = "";
let catalogMergeSeenSequence = 0;
let catalogMergeAppliedJob = "";

async function applyCatalogMergeMappings(job) {
  const mappings = new Map(job.mappings.map((item) => [item.sourceKey, item.title]));
  const selectedTarget = mappings.get(selectedMediaTitle?.key);
  for (const [sourceKey, title] of mappings) {
    filmIndex.delete(sourceKey);
    filmIndex.set(title.key, title);
    if (detailsFilm?.key === sourceKey) detailsFilm = title;
    if (watchFilm?.key === sourceKey) watchFilm = title;
  }
  historyItems = historyItems.map((item) => {
    const title = mappings.get(item.key);
    return title ? {
      ...item, key: title.key, tmdbId: title.tmdbId, mediaType: title.mediaType,
      title: title.title, posterPath: title.posterPath || item.posterPath,
      backdropPath: title.backdropPath || item.backdropPath
    } : item;
  });
  const seen = new Set();
  historyItems = historyItems.filter((item) => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
  localStorage.setItem(HISTORY_KEY, JSON.stringify(historyItems));
  catalogMergeSearchResults = catalogMergeSearchResults.filter((item) => !mappings.has(item.key));
  await loadAdminCatalogTitles();
  renderCatalogMergeSearchResults();
  if (currentUser) await loadPersonalState();
  await loadHome();
  if (selectedTarget) await selectAdminCatalogTitle(selectedTarget);
}

async function refreshCatalogMergeJob() {
  clearTimeout(catalogMergePollTimer);
  const button = document.querySelector("#catalog-merge-auto");
  const cancel = document.querySelector("#catalog-merge-cancel");
  const status = document.querySelector("#catalog-merge-auto-status");
  try {
    const { job } = await requestApi("/admin/catalog/merge/auto");
    if (!job) {
      button.disabled = false;
      cancel.hidden = true;
      document.querySelector("#catalog-merge-log-panel").hidden = true;
      document.querySelector("#catalog-merge-log").replaceChildren();
      return;
    }
    if (catalogMergeSeenJob !== job.id) {
      catalogMergeSeenJob = job.id;
      catalogMergeSeenSequence = 0;
    }
    for (const entry of job.events) {
      if (entry.sequence <= catalogMergeSeenSequence) continue;
      console.info("[Automatikus összevonás]", entry);
      catalogMergeSeenSequence = entry.sequence;
    }
    const logPanel = document.querySelector("#catalog-merge-log-panel");
    const log = document.querySelector("#catalog-merge-log");
    logPanel.hidden = !job.events.length;
    log.replaceChildren(...job.events.map((entry) => {
      const item = document.createElement("li");
      const { time, event, sequence, ...details } = entry;
      item.textContent = `${time} · ${event} · ${JSON.stringify(details)}`;
      return item;
    }));
    const active = job.phase === "searching" || job.phase === "merging";
    button.disabled = active;
    cancel.hidden = !active;
    cancel.disabled = job.cancelRequested;
    status.hidden = false;
    if (active && job.cancelRequested) {
      status.textContent = "Megszakítás folyamatban; az éppen futó művelet befejeződhet.";
    } else if (job.phase === "searching") {
      status.textContent = `Háttérben keresés: ${job.current} / ${job.total || "?"}. A lap bezárható.`;
    } else if (job.phase === "merging") {
      status.textContent = `Háttérben összevonás: ${job.current} / ${job.planned}. Kész: ${job.merged}, sikertelen: ${job.failed}.`;
    } else {
      const outcome = job.phase === "failed" ? `A folyamat leállt: ${job.error}.`
        : job.phase === "cancelled" ? "A folyamat megszakadt; a már elkészült összevonások megmaradtak."
          : "A folyamat befejeződött.";
      status.textContent = `${outcome} ` +
        `Összevonva: ${job.merged}, kihagyva: ${job.skipped}, sikertelen: ${job.failed}. ` +
        [...job.failureExamples.map((item) => `${item.title}: ${item.message}`),
          ...job.skippedExamples.map((item) => `${item.title}: ${item.reason}`)].slice(0, 5).join("; ");
      if (job.mappings.length && catalogMergeAppliedJob !== job.id) {
        await applyCatalogMergeMappings(job);
        catalogMergeAppliedJob = job.id;
      }
    }
    if (active && currentUser?.role === "admin") {
      catalogMergePollTimer = setTimeout(refreshCatalogMergeJob, 2000);
    }
  } catch (error) {
    button.disabled = false;
    status.hidden = false;
    status.textContent = `A háttérfeladat állapota nem érhető el: ${error.message}`;
    console.error("[Automatikus összevonás] Állapotlekérés sikertelen:", error);
  }
}

async function autoMergeCatalogDuplicates() {
  const button = document.querySelector("#catalog-merge-auto");
  const status = document.querySelector("#catalog-merge-auto-status");
  button.disabled = true;
  status.hidden = false;
  status.textContent = "Háttérfeladat indítása…";
  try {
    await requestApi("/admin/catalog/merge/auto", { method: "POST" });
    await refreshCatalogMergeJob();
  } catch (error) {
    status.textContent = `Az indítás nem sikerült: ${error.message}`;
    console.error("[Automatikus összevonás] Indítás sikertelen:", error);
    button.disabled = false;
  }
}

let adminRequests = [];

function renderAdminRequests() {
  const list = document.querySelector("#admin-request-list");
  if (!list) return;
  const query = (document.querySelector("#admin-request-search")?.value || "").trim().toLocaleLowerCase("hu");
  const statusFilter = document.querySelector("#admin-request-status-filter")?.value || "all";
  const filtered = adminRequests.filter((item) => {
    const statusMatch = statusFilter === "all" || item.status === statusFilter;
    return statusMatch &&
      `${item.title} ${item.requesterEmail} ${item.note || ""} ${item.mediaType}`
        .toLocaleLowerCase("hu").includes(query);
  });
  const count = document.querySelector("#admin-request-count");
  if (count) count.textContent = `${filtered.length} / ${adminRequests.length} kérés`;
  list.replaceChildren();
  if (!adminRequests.length) {
    list.textContent = "Még nincs beérkezett kérés.";
    return;
  }
  if (!filtered.length) {
    list.textContent = "Nincs a keresésnek vagy szűrésnek megfelelő kérés.";
    return;
  }
  list.innerHTML = filtered.map((item) => {
    const created = new Date(item.createdAt);
    const date = Number.isNaN(created.getTime()) ? "—" : created.toLocaleDateString("hu-HU");
    const mediaType = item.mediaType === "tv" ? "Sorozat" : "Film";
    return `<article class="request-admin-card">
      <div class="request-admin-heading">
        <div><span class="request-admin-title">${escapeHtml(item.title)}</span>
          <p>${mediaType} · ${escapeHtml(item.requesterEmail)} · ${escapeHtml(date)}</p></div>
        <select data-request-status="${escapeHtml(item.id)}" data-current-status="${escapeHtml(item.status)}"
          aria-label="${escapeHtml(item.title)} kérés állapota">
          ${Object.entries(requestStatusLabels).map(([status, label]) =>
            `<option value="${status}"${item.status === status ? " selected" : ""}>${label}</option>`).join("")}
        </select>
      </div>
      ${item.note ? `<p>${escapeHtml(item.note)}</p>` : ""}
    </article>`;
  }).join("");
}

async function loadAdminRequests() {
  const errorElement = document.querySelector("#admin-request-error");
  const list = document.querySelector("#admin-request-list");
  errorElement.hidden = true;
  list.replaceChildren();
  try {
    const result = await requestApi("/admin/requests");
    adminRequests = result.requests;
    renderAdminRequests();
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  }
}

async function loadUserRequests() {
  const error = document.querySelector("#request-list-error");
  const list = document.querySelector("#request-list");
  error.hidden = true;
  list.textContent = "Kérések betöltése…";
  try {
    const result = await requestApi("/requests");
    if (!result.requests.length) {
      list.textContent = "Még nem küldtél be kérést.";
      return;
    }
    list.innerHTML = result.requests.map((item) => {
      const created = new Date(item.createdAt);
      const date = Number.isNaN(created.getTime()) ? "—" : created.toLocaleDateString("hu-HU");
      const mediaType = item.mediaType === "tv" ? "Sorozat" : "Film";
      const status = requestStatusLabels[item.status] || "Feldolgozás alatt";
      return `<article class="request-card">
        <div class="request-card-heading"><span class="request-card-title">${escapeHtml(item.title)}</span>
          <span class="request-status">${status}</span></div>
        <p class="request-card-meta">${mediaType} · ${escapeHtml(date)}</p>
        ${item.note ? `<p class="request-card-note">${escapeHtml(item.note)}</p>` : ""}
      </article>`;
    }).join("");
  } catch (loadError) {
    list.replaceChildren();
    error.textContent = loadError.message;
    error.hidden = false;
  }
}

let localVideoOffset = 0;
let localVideoLoading = false;
let localVideoReloadPending = false;
let localVideoQuery = "";
let localVideoSort = "newest";
let localVideoMaxBytes = 10 * 1024 ** 3;
let localVideoScanVersion = null;

function localVideoStatus(message) {
  const status = document.querySelector("#local-video-status");
  status.textContent = message;
  status.hidden = false;
}

function renderLocalVideoTarget() {
  const target = document.querySelector("#local-video-target");
  if (!selectedMediaTitle) {
    target.textContent = "Hozzárendeléshez előbb válassz egy adatlapot a Források és katalógus részben.";
    return;
  }
  const name = selectedMediaTitle.title;
  if (selectedMediaTitle.mediaType !== "tv") {
    target.textContent = `Kiválasztott adatlap: ${name} · Film`;
    return;
  }
  const season = document.querySelector("#media-season").value;
  const episode = document.querySelector("#media-episode").value;
  target.textContent = season && episode
    ? `Kiválasztott adatlap: ${name} · ${season}. évad, ${episode}. epizód`
    : `Kiválasztott adatlap: ${name} · válassz évadot és epizódot.`;
}

function renderLocalVideoScan(scan) {
  const info = document.querySelector("#local-video-folder-info");
  const stats = scan.stats;
  const summary = stats
    ? ` Utolsó beolvasás: ${stats.added} új, ${stats.updated} frissített, ${stats.waiting} várakozik, ${stats.invalid} hibás, ${stats.missing} hiányzik.`
    : " Az első beolvasás folyamatban van.";
  info.textContent = `Figyelt szervermappa: ${scan.directory}.${summary}${scan.error ? ` ${scan.error}` : ""}`;
}

async function loadLocalVideoLibrary(reset = true) {
  if (localVideoLoading) {
    if (reset) localVideoReloadPending = true;
    return;
  }
  localVideoLoading = true;
  const list = document.querySelector("#local-video-list");
  const more = document.querySelector("#local-video-more");
  try {
    if (reset) {
      localVideoOffset = 0;
      list.replaceChildren();
      more.hidden = true;
    }
    const scan = await requestApi("/admin/local-videos/scan");
    renderLocalVideoScan(scan);
    const params = new URLSearchParams({ offset: String(localVideoOffset), q: localVideoQuery, sort: localVideoSort });
    const result = await requestApi(`/admin/local-videos?${params}`);
    localVideoScanVersion = scan.version;
    localVideoMaxBytes = result.maxBytes;
    for (const video of result.videos) {
      const row = document.createElement("div");
      row.className = "local-video-row";
      const title = document.createElement("strong");
      title.textContent = video.filename;
      const size = document.createElement("small");
      const availability = {
        missing: "hiányzik a mappából",
        changing: "másolás vagy módosítás folyamatban",
        invalid: "érvénytelen videófájl"
      };
      size.textContent = `${(video.size / 1024 ** 2).toFixed(1)} MB${video.origin === "folder"
        ? ` · Szervermappa: ${video.folderPath}${video.availability !== "available" ? ` · ${availability[video.availability] || "nem elérhető"}` : ""}`
        : " · Feltöltött fájl"}`;
      const link = document.createElement("a");
      link.href = new URL(video.playerPath, window.location.origin).href;
      link.textContent = "Lejátszó";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "button button-quiet";
      copy.textContent = "Link másolása";
      copy.dataset.copyLocalVideo = video.id;
      const attach = document.createElement("button");
      attach.type = "button";
      attach.className = "button button-quiet";
      attach.textContent = "Hozzáadás a kiválasztott adatlaphoz";
      attach.dataset.attachLocalVideo = video.id;
      attach.disabled = video.availability !== "available";
      row.append(title, size, link, copy, attach);
      if (video.origin !== "folder") {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "button button-quiet";
        remove.textContent = "Fájl törlése";
        remove.dataset.deleteLocalVideo = video.id;
        row.append(remove);
      }
      list.append(row);
    }
    localVideoOffset += result.videos.length;
    if (reset && !result.videos.length) list.textContent = localVideoQuery
      ? "Nincs a keresésnek megfelelő videó." : "Még nincs videó a könyvtárban.";
    more.hidden = !result.hasMore;
  } catch (error) {
    localVideoStatus(`A videók betöltése nem sikerült: ${error.message}`);
    console.error("Saját videók betöltése sikertelen:", error);
  } finally {
    localVideoLoading = false;
    if (localVideoReloadPending) {
      localVideoReloadPending = false;
      void loadLocalVideoLibrary();
    }
  }
}

function uploadLocalVideo(file) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let inactivityTimer;
    let sent = false;
    let lastLoaded = -1;
    const watchInactivity = () => {
      clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => {
        localVideoStatus(sent
          ? "A szerver még menti a videót. Hagyd nyitva a lapot; ha a kapcsolat megszakad, újra kell indítani a feltöltést."
          : "A feltöltés 30 másodperce nem haladt. Ellenőrizd a kapcsolatot, és hagyd nyitva a lapot.");
      }, 30000);
    };
    request.open("POST", `${API_BASE}/admin/local-videos`);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.setRequestHeader("X-Video-Filename", encodeURIComponent(file.name));
    request.upload.addEventListener("progress", (event) => {
      if (!event.lengthComputable || event.total <= 0 || event.loaded <= lastLoaded) return;
      lastLoaded = event.loaded;
      const percent = Math.floor(event.loaded / event.total * 1000) / 10;
      document.querySelector("#local-video-progress").value = percent;
      const loaded = (event.loaded / 1024 ** 2).toFixed(1);
      const total = (event.total / 1024 ** 2).toFixed(1);
      sent = event.loaded === event.total;
      localVideoStatus(`Feltöltés: ${percent.toFixed(1)}% · ${loaded} / ${total} MB${sent ? " – fájl mentése…" : ""}`);
      watchInactivity();
    });
    request.addEventListener("load", () => {
      clearTimeout(inactivityTimer);
      let result;
      try { result = JSON.parse(request.responseText); } catch {
        return reject(new Error(`A szerver érvénytelen választ adott (HTTP ${request.status}).`));
      }
      if (request.status < 200 || request.status >= 300) {
        return reject(new Error(result.message || `Feltöltési hiba (HTTP ${request.status}).`));
      }
      resolve(result.video);
    });
    request.addEventListener("error", () => {
      clearTimeout(inactivityTimer);
      reject(new Error("A kapcsolat megszakadt feltöltés közben."));
    });
    request.addEventListener("abort", () => {
      clearTimeout(inactivityTimer);
      reject(new Error("A feltöltés megszakadt."));
    });
    watchInactivity();
    try {
      request.send(file);
    } catch (error) {
      clearTimeout(inactivityTimer);
      reject(error);
    }
  });
}

async function attachLocalVideoToTitle(id) {
  if (!selectedMediaTitle) throw new Error("Először válassz ki egy mentett adatlapot a Források és katalógus részben.");
  const isEpisode = selectedMediaTitle.mediaType === "tv";
  const seasonValue = document.querySelector("#media-season").value;
  const episodeValue = document.querySelector("#media-episode").value;
  if (isEpisode && (!seasonValue || !episodeValue)) throw new Error("Válassz évadot és epizódot.");
  await requestApi(`/admin/local-videos/${encodeURIComponent(id)}/attach`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mediaType: selectedMediaTitle.mediaType,
      tmdbId: selectedMediaTitle.tmdbId,
      ...(isEpisode ? { seasonNumber: Number(seasonValue), episodeNumber: Number(episodeValue) } : {})
    })
  });
}

function showMediaManagerError(message) {
  const error = document.querySelector("#media-manager-error");
  error.textContent = message;
  error.hidden = false;
}

function renderAdminVideoLinks(links) {
  const list = document.querySelector("#media-link-rows");
  list.replaceChildren();
  for (const link of links) {
    const row = document.createElement("div");
    row.className = "media-link-row";
    const info = document.createElement("span");
    const scope = link.season_number === null
      ? ""
      : ` · ${link.season_number}. évad ${link.episode_number}. epizód`;
    const sourceType = link.player_type === "youtube"
      ? "YouTube" : link.player_type === "iframe" ? "beágyazott weboldal" : "videófájl";
    info.textContent = `${link.label} · ${sourceType}${scope}`;
    const url = document.createElement("input");
    url.type = "url";
    const localPlayer = isLocalVideoPlayer(link.url);
    url.value = localPlayer ? new URL(link.url, window.location.origin).href : link.url;
    url.readOnly = localPlayer;
    url.required = true;
    url.setAttribute("aria-label", `${link.label} forráslinkje`);
    url.dataset.editMediaLinkUrl = String(link.id);
    const adblock = document.createElement("select");
    adblock.setAttribute("aria-label", `${link.label} adblock beállítása`);
    adblock.dataset.editMediaLinkAdblock = String(link.id);
    for (const [value, text] of [["auto", "Automata"], ["on", "Adblock bekapcsolva"], ["off", "Adblock kikapcsolva"]]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      adblock.append(option);
    }
    adblock.value = link.adblock_mode || "auto";
    enforceVoeAdblockOff(adblock, link.url);
    url.addEventListener("input", () => enforceVoeAdblockOff(adblock, url.value));
    const update = document.createElement("button");
    update.type = "button";
    update.className = "button button-quiet";
    update.textContent = "Link frissítése";
    update.dataset.updateMediaLink = String(link.id);
    update.dataset.currentLabel = link.label;
    if (localPlayer) {
      adblock.disabled = true;
      update.disabled = true;
      update.title = "A saját videó linkje nem módosítható.";
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button button-quiet";
    remove.textContent = "Eltávolítás";
    remove.dataset.deleteMediaLink = String(link.id);
    row.append(info, url, adblock, update, remove);
    list.append(row);
  }
}

async function loadAdminVideoLinks() {
  if (!selectedMediaTitle) return;
  const { mediaType, tmdbId } = selectedMediaTitle;
  const seasonNumber = mediaType === "tv" ? document.querySelector("#media-season").value : "";
  const episodeNumber = mediaType === "tv" ? document.querySelector("#media-episode").value : "";
  if (mediaType === "tv" && (!seasonNumber || !episodeNumber)) return;
  const episodeQuery = mediaType === "tv"
    ? `&seasonNumber=${encodeURIComponent(seasonNumber)}&episodeNumber=${encodeURIComponent(episodeNumber)}`
    : "";
  try {
    const result = await requestApi(
      `/admin/video-links?mediaType=${encodeURIComponent(mediaType)}&tmdbId=${encodeURIComponent(tmdbId)}${episodeQuery}`
    );
    if (selectedMediaTitle?.key === `${mediaType}:${tmdbId}` &&
        (mediaType !== "tv" ||
          (document.querySelector("#media-season").value === seasonNumber &&
            document.querySelector("#media-episode").value === episodeNumber))) {
      renderAdminVideoLinks(result.links);
    }
    return true;
  } catch (error) {
    showMediaManagerError(error.message);
    return false;
  }
}

function parseTitleSourceUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Adj meg egy érvényes adatlaplinket.");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Biztonságos HTTPS-adatlaplink szükséges.");
  }
  const match = url.pathname.match(/^\/(tv|movie)\/(\d+)(?:-[^/]*)?\/?$/i);
  if (!match) {
    throw new Error("A link útvonala tartalmazza a TMDB-azonosítót, például /tv/58841-bunos-chicago.");
  }
  return { url, mediaType: match[1].toLowerCase(), tmdbId: Number(match[2]) };
}

function adminTitleFromDetails(mediaType, tmdbId, details) {
  return {
    key: `${mediaType}:${tmdbId}`,
    tmdbId,
    mediaType,
    title: details.title,
    type: mediaType === "tv" ? "Sorozat" : "Film",
    year: details.releaseDate?.slice(0, 4) || "",
    genres: details.genres || [],
    rating: details.rating || "—",
    description: details.overview || "",
    posterPath: details.posterPath || "",
    backdropPath: details.backdropPath || "",
    seasons: details.seasons || []
  };
}

async function saveCatalogTitle(film, createCustom = false) {
  const savedCatalog = await requestApi(createCustom ? "/admin/catalog/custom" : "/admin/catalog", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mediaType: film.mediaType,
      ...(!createCustom ? { tmdbId: film.tmdbId } : {}),
      record: film
    })
  });
  homeData.added = uniqueFilms([savedCatalog.title, ...homeData.added]);
  rememberFilms([savedCatalog.title]);
  filmIndex.set(savedCatalog.title.key, savedCatalog.title);
  adminCatalogTitles = uniqueFilms([savedCatalog.title, ...adminCatalogTitles]);
  renderAdminCatalogTitles();
  render();
  return savedCatalog.title;
}

async function importCatalogUrls(urls) {
  const results = { saved: [], failed: [] };
  for (const value of urls) {
    try {
      const { mediaType, tmdbId } = parseTitleSourceUrl(value);
      const details = await requestApi(
        `/details/${encodeURIComponent(mediaType)}/${encodeURIComponent(tmdbId)}`
      );
      if (!details.title) throw new Error("A cím nem található a TMDB-n.");
      const film = adminTitleFromDetails(mediaType, tmdbId, details);
      await saveCatalogTitle(film);
      results.saved.push(film.title);
    } catch (error) {
      results.failed.push(`${value}: ${error.message}`);
    }
  }
  return results;
}

function customEpisodesFromText(value) {
  const episodesBySeason = new Map();
  const seenEpisodes = new Set();
  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > 2000) throw new Error("Legfeljebb 2000 saját epizód adható meg.");
  for (const [index, line] of lines.entries()) {
    const [seasonText, episodeText, ...nameParts] = line.split("|");
    const seasonNumber = Number(seasonText);
    const episodeNumber = Number(episodeText);
    const name = nameParts.join("|").trim();
    if (!Number.isSafeInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 1000 ||
        !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10000 ||
        !name || name.length > 200) {
      throw new Error(`${index + 1}. sor: évad|epizód|cím formátum szükséges.`);
    }
    const key = `${seasonNumber}:${episodeNumber}`;
    if (seenEpisodes.has(key)) throw new Error(`${index + 1}. sor: ez az epizódszám már szerepel.`);
    seenEpisodes.add(key);
    if (!episodesBySeason.has(seasonNumber)) {
      episodesBySeason.set(seasonNumber, {
        name: seasonNumber === 0 ? "Különkiadások" : `${seasonNumber}. évad`,
        seasonNumber,
        episodeCount: 0,
        airDate: "",
        posterPath: "",
        episodes: []
      });
    }
    episodesBySeason.get(seasonNumber).episodes.push({ episodeNumber, name });
  }
  return [...episodesBySeason.values()]
    .sort((left, right) => left.seasonNumber - right.seasonNumber)
    .map((season) => {
      season.episodes.sort((left, right) => left.episodeNumber - right.episodeNumber);
      season.episodeCount = season.episodes.length;
      return season;
    });
}

function customEpisodesToText(film) {
  return (film.seasons || []).flatMap((season) =>
    (season.episodes || []).map((episode) =>
      `${season.seasonNumber}|${episode.episodeNumber}|${episode.name || "Epizód"}`))
    .join("\n");
}

function validateCatalogImageUrl(value, label) {
  if (!value) return "";
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label}: adj meg érvényes HTTPS-linket.`);
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error(`${label}: csak biztonságos HTTPS-link használható.`);
  }
  return url.href;
}

function inferVideoSourceLabel(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return "";
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const knownLabels = [
    ["videa.hu", "Videa"],
    ["voe.sx", "VOE"],
    ["youtube.com", "YouTube"],
    ["youtube-nocookie.com", "YouTube"],
    ["youtu.be", "YouTube"]
  ];
  for (const [domain, label] of knownLabels) {
    if (host === domain || host.endsWith(`.${domain}`)) return label;
  }
  const parts = host.split(".");
  const name = parts.length >= 2 ? parts.at(-2) : parts[0];
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : host;
}

function videoSourcePolicy(value) {
  return window.moviexVideoSourcePolicy.policyFor(value);
}

function enforceVoeAdblockOff(select, url) {
  const isVoe = videoSourcePolicy(url).isVoe;
  const autoOption = select.querySelector('option[value="auto"]');
  const onOption = select.querySelector('option[value="on"]');
  if (autoOption) autoOption.disabled = isVoe;
  if (onOption) onOption.disabled = isVoe;
  if (isVoe) select.value = "off";
}

function setCatalogEditorFields(film, creating = false) {
  selectedMediaTitle = film;
  creatingCustomTitle = creating;
  document.querySelector("#media-manager-error").hidden = true;
  document.querySelector("#media-selected-title").hidden = false;
  document.querySelector("#media-selected-name").textContent = creating
    ? "Új saját adatlap"
    : `${film.title} · ${film.mediaType === "tv" ? "Sorozat" : "Film"}${film.isCustom ? " · Saját adatlap" : ""}`;
  const type = document.querySelector("#catalog-record-type");
  type.value = film.mediaType;
  type.disabled = !creating;
  document.querySelector("#catalog-record-title").value = film.title || "";
  document.querySelector("#catalog-record-year").value = film.year || "";
  document.querySelector("#catalog-record-genres").value = (film.genres || []).join(", ");
  document.querySelector("#catalog-record-rating").value = film.rating || "—";
  document.querySelector("#catalog-record-description").value = film.description || "";
  document.querySelector("#catalog-record-poster").value =
    /^https:\/\//i.test(film.posterPath || "") ? film.posterPath : "";
  document.querySelector("#catalog-record-backdrop").value =
    /^https:\/\//i.test(film.backdropPath || "") ? film.backdropPath : "";
  const customSeries = film.isCustom && film.mediaType === "tv";
  document.querySelector("#catalog-record-episodes-field").hidden = !customSeries;
  document.querySelector("#catalog-record-episodes").value = customSeries
    ? customEpisodesToText(film) : "";
  document.querySelector("#catalog-record-save").textContent = creating
    ? "Saját adatlap létrehozása" : "Adatlap módosításainak mentése";
  document.querySelector("#media-link-form").hidden = creating;
  document.querySelector("#media-link-submit").textContent =
    film.mediaType === "tv" ? "Epizódlink mentése" : "Filmforrás mentése";
  document.querySelector("#media-link-rows").replaceChildren();
}

async function selectAdminCatalogTitle(film) {
  setCatalogEditorFields(film);
  const seasonSelect = document.querySelector("#media-season");
  const episodeSelect = document.querySelector("#media-episode");
  seasonSelect.replaceChildren();
  episodeSelect.replaceChildren();
  if (film.mediaType === "tv" && !film.isCustom && !(film.seasons || []).length) {
    try {
      const details = await requestApi(`/details/tv/${encodeURIComponent(film.tmdbId)}`);
      film.seasons = details.seasons || [];
    } catch (error) {
      showMediaManagerError(`Az adatlap szerkeszthető, de az évadlista betöltése nem sikerült: ${error.message}`);
    }
  }
  const episodeFields = document.querySelector("#episode-target-fields");
  const mediaLinkForm = document.querySelector("#media-link-form");
  if (film.mediaType !== "tv") {
    episodeFields.hidden = true;
    seasonSelect.required = false;
    episodeSelect.required = false;
    mediaLinkForm.hidden = false;
    await loadAdminVideoLinks();
    return;
  }
  episodeFields.hidden = false;
  seasonSelect.required = true;
  episodeSelect.required = true;
  for (const season of film.seasons || []) {
    const option = document.createElement("option");
    option.value = String(season.seasonNumber);
    option.textContent = `${season.name || `${season.seasonNumber}. évad`} · ${season.episodeCount} epizód`;
    seasonSelect.append(option);
  }
  if (!seasonSelect.options.length) {
    mediaLinkForm.hidden = true;
    showMediaManagerError("Ehhez a sorozathoz még nincs évadadat. Adj meg saját epizódokat az adatlap szerkesztőjében.");
    return;
  }
  mediaLinkForm.hidden = false;
  const firstSeason = film.seasons.find((season) => season.seasonNumber > 0) || film.seasons[0];
  seasonSelect.value = String(firstSeason.seasonNumber);
  await loadAdminEpisodes(Number(seasonSelect.value));
}

function startCustomCatalogTitle() {
  const film = {
    key: "",
    tmdbId: null,
    mediaType: "movie",
    type: "Film",
    title: "",
    year: "",
    genres: [],
    rating: "—",
    description: "",
    posterPath: "",
    backdropPath: "",
    seasons: [],
    isCustom: true
  };
  setCatalogEditorFields(film, true);
  document.querySelector("#episode-target-fields").hidden = true;
  document.querySelector("#media-link-rows").replaceChildren();
  document.querySelector("#media-season").replaceChildren();
  document.querySelector("#media-episode").replaceChildren();
}

async function loadAdminEpisodes(seasonNumber) {
  if (!selectedMediaTitle) return;
  const selectedKey = selectedMediaTitle.key;
  const sequence = ++adminEpisodeSequence;
  const episodeSelect = document.querySelector("#media-episode");
  const seasonSelect = document.querySelector("#media-season");
  episodeSelect.replaceChildren();
  episodeSelect.disabled = true;
  document.querySelector("#media-link-rows").replaceChildren();
  try {
    if (selectedMediaTitle.isCustom) {
      const season = selectedMediaTitle.seasons.find((item) => item.seasonNumber === Number(seasonNumber));
      for (const episode of season?.episodes || []) {
        const option = document.createElement("option");
        option.value = String(episode.episodeNumber);
        option.textContent = `${episode.episodeNumber}. ${episode.name || "Epizód"}`;
        episodeSelect.append(option);
      }
      if (!episodeSelect.options.length) {
        showMediaManagerError("Ehhez az évadhoz még nincs saját epizód megadva.");
        return;
      }
      episodeSelect.disabled = false;
      await loadAdminVideoLinks();
      return;
    }
    const result = await requestApi(
      `/details/tv/${encodeURIComponent(selectedMediaTitle.tmdbId)}/seasons/${encodeURIComponent(seasonNumber)}`
    );
    if (sequence !== adminEpisodeSequence || selectedMediaTitle?.key !== selectedKey ||
        seasonSelect.value !== String(seasonNumber)) return;
    for (const episode of result.episodes) {
      const option = document.createElement("option");
      option.value = String(episode.episodeNumber);
      option.textContent = `${episode.episodeNumber}. ${episode.name || "Epizód"}`;
      episodeSelect.append(option);
    }
    if (!result.episodes.length) {
      showMediaManagerError("Ehhez az évadhoz nem találhatók epizódok a TMDB-n.");
      return;
    }
    episodeSelect.disabled = false;
    await loadAdminVideoLinks();
  } catch (error) {
    if (sequence === adminEpisodeSequence) showMediaManagerError(error.message);
  } finally {
    if (sequence === adminEpisodeSequence && seasonSelect.value === String(seasonNumber)) {
      episodeSelect.disabled = false;
    }
  }
}

function renderTitleVideoLinks(links) {
  const section = document.querySelector("#title-video-sources");
  const container = document.querySelector("#title-video-links");
  container.replaceChildren();
  if (!currentUser) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-quiet";
    button.dataset.videoLogin = "";
    button.textContent = "Jelentkezz be a megtekintéshez";
    container.append(button);
    section.hidden = false;
    return;
  }
  for (const link of links) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-quiet";
    button.textContent = link.label;
    button.dataset.videoSourceType = link.player_type;
    button.dataset.videoSourceUrl = link.url;
    button.dataset.videoSourceAdblock = link.adblock_mode || "auto";
    container.append(button);
  }
  section.hidden = links.length === 0;
}

function pathExtension(value) {
  const filename = value.slice(value.lastIndexOf("/") + 1);
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot).toLowerCase() : "";
}

async function beginPlaybackLease(film, seasonNumber = null, episodeNumber = null) {
  if (!currentUser) return false;
  const key = `${film.mediaType}:${film.tmdbId}:${seasonNumber ?? ""}:${episodeNumber ?? ""}`;
  if (currentPlaybackId && currentPlaybackKey === key) return true;
  await stopPlaybackLease();
  try {
    const result = await requestApi("/playbacks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaType: film.mediaType, tmdbId: film.tmdbId, seasonNumber, episodeNumber })
    });
    currentPlaybackId = result.playbackId;
    currentPlaybackKey = key;
    currentPlaybackContext = { film, season: seasonNumber, episode: episodeNumber };
    trackActivity("watch", `Lejátszó megnyitva: ${film.title}${seasonNumber === null ? "" : ` · ${seasonNumber}. évad · ${episodeNumber}. epizód`}`);
    void syncPlaybackActivity(result.playbackId, film, seasonNumber, episodeNumber, false);
    playbackHeartbeat = setInterval(async () => {
      if (!currentPlaybackId) return;
      try {
        await requestApi(`/playbacks/${encodeURIComponent(currentPlaybackId)}`, { method: "PATCH" });
        void syncPlaybackActivity(currentPlaybackId, film, seasonNumber, episodeNumber);
      } catch (error) {
        clearInterval(playbackHeartbeat);
        playbackHeartbeat = null;
        currentPlaybackId = null;
        currentPlaybackKey = null;
        showToast(`A lejátszási kapcsolat frissítése nem sikerült: ${error.message}`);
      }
    }, 30000);
    return true;
  } catch (error) {
    showToast(error.message);
    return false;
  }
}

async function syncPlaybackActivity(playbackId, film, season, episode, readPosition = true) {
  if (!activityEnabled || !currentUser || currentPlaybackId !== playbackId) return;
  const frame = document.querySelector(season === null ? "#trailer-frame" : "#watch-player-frame");
  let video = frame?.querySelector("video");
  const iframe = frame?.querySelector("iframe");
  if (!video && iframe && isLocalVideoPlayer(iframe.src)) {
    video = iframe.contentDocument?.querySelector("video");
  }
  const iframeVideoId = iframe?.src
    ? new URL(iframe.src, window.location.origin).searchParams.get("v")
    : null;
  const reportedPosition = latestLocalVideoPosition?.videoId === iframeVideoId
    ? latestLocalVideoPosition.position
    : null;
  const position = readPosition
    ? (video && video.readyState >= 1 && Number.isFinite(video.currentTime)
      ? Math.max(0, Math.min(604800, Math.floor(video.currentTime)))
      : reportedPosition)
    : null;
  try {
    await requestApi(`/activity/playbacks/${encodeURIComponent(playbackId)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: film.title, season, episode, position })
    });
  } catch (error) {
    if (error.code !== "playback_not_found" && currentPlaybackId === playbackId) {
      console.warn("A lejátszási állapot megosztása nem sikerült:", error.message);
    }

  }
}

window.addEventListener("message", (event) => {
  const frames = [
    document.querySelector("#trailer-frame")?.querySelector("iframe"),
    document.querySelector("#watch-player-frame")?.querySelector("iframe")
  ];
  if (event.origin !== window.location.origin ||
      !frames.some((iframe) => iframe?.contentWindow === event.source) ||
      event.data?.type !== "moviex-local-video-position") return;
  const videoId = event.data.videoId;
  const position = event.data.position;
  if (typeof videoId !== "string" || !/^[0-9a-f-]{36}$/i.test(videoId) ||
      !Number.isSafeInteger(position) || position < 0 || position > 604800) return;
  latestLocalVideoPosition = { videoId, position };
  if (currentPlaybackId && currentUser && activityEnabled && currentPlaybackContext) {
    const { film, season, episode } = currentPlaybackContext;
    void syncPlaybackActivity(currentPlaybackId, film, season, episode);
  }
});

async function stopPlaybackLease() {
  clearInterval(playbackHeartbeat);
  playbackHeartbeat = null;
  const playbackId = currentPlaybackId;
  currentPlaybackId = null;
  currentPlaybackKey = null;
  currentPlaybackContext = null;
  if (!playbackId || !currentUser) return;
  try {
    await requestApi(`/playbacks/${encodeURIComponent(playbackId)}`, { method: "DELETE" });
  } catch (error) {
    console.warn("Could not release the playback slot:", error.message);
  }
}

async function saveWatchProgress(film, seasonNumber = null, episodeNumber = null, positionSeconds = 0) {
  if (!currentUser || !film) return;
  try {
    const result = await requestApi("/watch-progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaType: film.mediaType,
        tmdbId: film.tmdbId,
        seasonNumber,
        episodeNumber,
        positionSeconds: Math.max(0, Math.floor(positionSeconds)),
        record: film
      })
    });
    watchProgress.set(watchProgressKey(film.mediaType, film.tmdbId), {
      mediaType: film.mediaType,
      tmdbId: film.tmdbId,
      title: film.title,
      seasonNumber,
      episodeNumber,
      positionSeconds: Math.max(0, Math.floor(positionSeconds)),
      record: film,
      updatedAt: result.updatedAt
    });
    renderContinueWatching();
  } catch (error) {
    showToast(`A folytatási állapot mentése nem sikerült: ${error.message}`);
  }
}

async function removeWatchProgress(film) {
  if (!currentUser || !film) return;
  try {
    await requestApi(`/watch-progress/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`, {
      method: "DELETE"
    });
    watchProgress.delete(watchProgressKey(film.mediaType, film.tmdbId));
    renderContinueWatching();
  } catch (error) {
    showToast(`A befejezett lejátszás állapotát nem sikerült frissíteni: ${error.message}`);
  }
}

let warnedOutdatedVideoSourcePolicy = false;
function isLocalVideoPlayer(value) {
  const policy = window.moviexVideoSourcePolicy;
  if (typeof policy?.isLocalVideoPlayer === "function") {
    return policy.isLocalVideoPlayer(value, window.location.origin);
  }
  if (!warnedOutdatedVideoSourcePolicy) {
    console.warn("Elavult videóforrás-segédfájl: a helyi lejátszó kompatibilitási ellenőrzést használ.");
    warnedOutdatedVideoSourcePolicy = true;
  }
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin && url.pathname === "/player" &&
      [...url.searchParams.keys()].length === 1 &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(url.searchParams.get("v") || "");
  } catch {
    return false;
  }
}

async function playVideoSource(type, sourceUrl, resumeSeconds = 0, adblockMode = "auto", isTrailer = false) {
  if (!currentUser && !isTrailer) {
    showToast("A megtekintéshez jelentkezz be.");
    openAuthDialog("login");
    return;
  }
  const status = document.querySelector("#trailer-status");
  const statusText = status.querySelector(".trailer-status-text");
  const frame = document.querySelector("#trailer-frame");
  let url;
  try {
    url = new URL(sourceUrl, window.location.origin);
  } catch {
    showToast("Érvénytelen videólink.");
    return;
  }
  if (url.protocol !== "https:" && !isLocalVideoPlayer(sourceUrl)) {
    showToast("A lejátszáshoz biztonságos HTTPS-link szükséges.");
    return;
  }
  let youtubeId = "";
  if (type === "youtube" && url.hostname === "www.youtube-nocookie.com") {
    youtubeId = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})$/)?.[1] || "";
    if (!youtubeId) {
      showToast("Érvénytelen YouTube-videólink.");
      return;
    }
  } else if (type !== "iframe" && (type !== "video" || ![".mp4", ".webm"].includes(pathExtension(url.pathname)))) {
    showToast("Nem támogatott videóforrás.");
    return;
  }
  if (detailsFilm && currentUser && !await beginPlaybackLease(detailsFilm)) return;
  if (detailsFilm?.mediaType === "movie") {
    await saveWatchProgress(detailsFilm, null, null, resumeSeconds);
  }

  frame.replaceChildren();
  frame.hidden = false;
  status.classList.add("is-loading");
  statusText.textContent = "Videó betöltése…";

  if (youtubeId) {
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.youtube-nocookie.com/embed/${youtubeId}?autoplay=1&rel=0&playsinline=1`;
    iframe.title = "Videólejátszó";
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.addEventListener("load", () => {
      status.classList.remove("is-loading");
      statusText.textContent = "YouTube-lejátszó betöltve.";
    }, { once: true });
    frame.append(iframe);
    return;
  }

  if (type === "iframe") {
    const iframe = document.createElement("iframe");
    iframe.src = url.href;
    iframe.title = "Külső videóoldal";
    iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.referrerPolicy = "no-referrer";
    iframe.loading = "lazy";
    const { effectiveAdblock, policy } = window.moviexVideoSourcePolicy.applyIframePolicy(
      iframe,
      url.href,
      adblockMode
    );
    if (effectiveAdblock) {
      statusText.textContent = `${policy.label || "Forrás"}: adblock és felugró korlátozás bekapcsolva.`;
    }
    iframe.addEventListener("load", () => {
      status.classList.remove("is-loading");
      if (effectiveAdblock) return;
      statusText.textContent = "A külső oldal betöltődött. Ha nem látszik a lejátszó, a webhely letilthatja a beágyazást.";
    }, { once: true });
    frame.append(iframe);
    return;
  }

  const video = document.createElement("video");
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  let lastSavedPosition = Math.floor(resumeSeconds);
  let lastSavedAt = Date.now();
  video.addEventListener("loadedmetadata", () => {
    if (resumeSeconds > 0 && resumeSeconds < video.duration) video.currentTime = resumeSeconds;
  }, { once: true });
  video.addEventListener("timeupdate", () => {
    const position = Math.floor(video.currentTime);
    if (detailsFilm?.mediaType === "movie" && currentUser &&
        position - lastSavedPosition >= 10 && Date.now() - lastSavedAt >= 8000) {
      lastSavedPosition = position;
      lastSavedAt = Date.now();
      saveWatchProgress(detailsFilm, null, null, position);
    }
  });
  video.addEventListener("pause", () => {
    if (detailsFilm?.mediaType === "movie" && currentUser && !video.ended) {
      saveWatchProgress(detailsFilm, null, null, video.currentTime);
    }
  });
  video.addEventListener("ended", () => {
    if (detailsFilm?.mediaType === "movie") removeWatchProgress(detailsFilm);
  }, { once: true });
  video.addEventListener("canplay", () => {
    status.classList.remove("is-loading");
    statusText.textContent = "A videó lejátszásra kész.";
  }, { once: true });
  video.addEventListener("error", () => {
    status.classList.remove("is-loading");
    statusText.textContent = "A videólink nem érhető el vagy a formátum nem támogatott.";
  }, { once: true });
  video.src = url.href;
  frame.append(video);
  if (settings.autoplay) {
    video.play().catch(() => {
      status.classList.remove("is-loading");
      statusText.textContent = "Nyomj a lejátszás gombra a videó indításához.";
    });
  } else {
    status.classList.remove("is-loading");
    statusText.textContent = "A videó készen áll. Nyomj a lejátszás gombra.";
  }
}

function setWatchPanel(panel) {
  document.querySelectorAll("[data-watch-panel]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.watchPanel === panel);
  });
  document.querySelector("#watch-season-picker").hidden = panel !== "seasons";
  document.querySelector("#watch-episode-picker").hidden = panel !== "episodes";
}

function renderWatchSeasons() {
  const list = document.querySelector("#watch-season-list");
  list.replaceChildren();
  for (const season of watchSeasons) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `watch-season-option${season.seasonNumber === watchSeasonNumber ? " is-active" : ""}`;
    button.dataset.watchSeason = String(season.seasonNumber);
    const title = document.createElement("span");
    title.textContent = season.name || `${season.seasonNumber}. évad`;
    const meta = document.createElement("small");
    meta.textContent = `${season.episodeCount} epizód${season.airDate ? ` · ${season.airDate.slice(0, 4)}` : ""}`;
    button.append(title, meta);
    list.append(button);
  }
}

function renderWatchEpisodes() {
  const list = document.querySelector("#watch-episode-list");
  list.replaceChildren();
  const query = document.querySelector("#watch-episode-search").value.trim().toLocaleLowerCase("hu");
  const filter = document.querySelector("#watch-episode-filter").value;
  const episodes = watchEpisodes.filter((episode) => {
    const isWatched = watchedEpisodes.has(watchedEpisodeKey(watchFilm.tmdbId, watchSeasonNumber, episode.episodeNumber));
    const matchesQuery = `${episode.episodeNumber} ${episode.name}`.toLocaleLowerCase("hu").includes(query);
    return matchesQuery && (filter === "all" || (filter === "watched" ? isWatched : !isWatched));
  });
  for (const episode of episodes) {
    const isWatched = watchedEpisodes.has(watchedEpisodeKey(watchFilm.tmdbId, watchSeasonNumber, episode.episodeNumber));
    const row = document.createElement("div");
    row.className = `watch-episode-row${isWatched ? " is-watched" : ""}`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = `watch-episode-option${episode.episodeNumber === watchEpisodeNumber ? " is-active" : ""}`;
    button.dataset.watchEpisode = String(episode.episodeNumber);
    const title = document.createElement("span");
    title.textContent = `${episode.episodeNumber}. ${episode.name || "Epizód"}`;
    const meta = document.createElement("small");
    meta.textContent = episode.airDate || "Dátum nem ismert";
    button.append(title, meta);
    const mark = document.createElement("button");
    mark.type = "button";
    mark.className = "watch-episode-mark";
    mark.dataset.markWatched = String(episode.episodeNumber);
    mark.setAttribute("aria-pressed", String(isWatched));
    mark.setAttribute("aria-label", isWatched ? "Megjelölés nézetlenként" : "Megjelölés megnézettként");
    mark.title = isWatched ? "Megnézett" : "Megnézettként megjelöl";
    mark.textContent = isWatched ? "✓" : "○";
    row.append(button, mark);
    list.append(row);
  }
  if (!episodes.length) {
    const empty = document.createElement("p");
    empty.className = "watch-empty";
    empty.textContent = "Nincs a szűrésnek megfelelő epizód.";
    list.append(empty);
  }
  const seasonToggle = document.querySelector("#watch-season-toggle");
  if (seasonToggle) {
    const allWatched = Boolean(watchFilm) && watchEpisodes.length > 0 && watchEpisodes.every((episode) =>
      watchedEpisodes.has(watchedEpisodeKey(watchFilm.tmdbId, watchSeasonNumber, episode.episodeNumber)));
    seasonToggle.disabled = !watchFilm || watchEpisodes.length === 0;
    seasonToggle.dataset.allWatched = String(allWatched);
    seasonToggle.textContent = allWatched ? "Évad nézetlennek jelölése" : "Évad megnézve";
  }
}

async function toggleWatchSeason() {
  if (!currentUser) {
    showToast("Az évad megtekintési állapotának mentéséhez jelentkezz be.");
    openAuthDialog("login");
    return;
  }
  if (!watchFilm || watchSeasonNumber === null || !watchEpisodes.length) return;
  const episodeNumbers = watchEpisodes.map((episode) => episode.episodeNumber);
  const allWatched = episodeNumbers.every((episodeNumber) =>
    watchedEpisodes.has(watchedEpisodeKey(watchFilm.tmdbId, watchSeasonNumber, episodeNumber)));
  const watched = !allWatched;
  const button = document.querySelector("#watch-season-toggle");
  if (button) button.disabled = true;
  try {
    await requestApi("/watched-episodes/season", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tmdbId: watchFilm.tmdbId,
        seasonNumber: watchSeasonNumber,
        watched,
        episodes: episodeNumbers
      })
    });
    for (const episodeNumber of episodeNumbers) {
      const key = watchedEpisodeKey(watchFilm.tmdbId, watchSeasonNumber, episodeNumber);
      if (watched) watchedEpisodes.add(key);
      else watchedEpisodes.delete(key);
    }
    trackActivity("watch", `${watchFilm.title} · ${watchSeasonNumber}. évad: ${watched ? "megnézett" : "nézetlen"}`);
    renderWatchEpisodes();
    renderContinueWatching();
    showToast(watched
      ? `A(z) ${watchSeasonNumber}. évad epizódjai megnézve.`
      : `A(z) ${watchSeasonNumber}. évad epizódjai nézetlenek lettek.`);
  } catch (error) {
    showToast(`Az évad állapotát nem sikerült menteni: ${error.message}`);
    renderWatchEpisodes();
  }
}

async function toggleWatchedEpisode(episodeNumber) {
  if (!currentUser) {
    showToast("A megtekintési állapot mentéséhez jelentkezz be.");
    openAuthDialog("login");
    return;
  }
  const key = watchedEpisodeKey(watchFilm.tmdbId, watchSeasonNumber, episodeNumber);
  const watched = !watchedEpisodes.has(key);
  try {
    await requestApi("/watched-episodes", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tmdbId: watchFilm.tmdbId,
        seasonNumber: watchSeasonNumber,
        episodeNumber,
        watched
      })
    });
    if (watched) watchedEpisodes.add(key);
    else watchedEpisodes.delete(key);
    trackActivity("watch", `${watchFilm.title} · ${watchSeasonNumber}. évad · ${episodeNumber}. epizód: ${watched ? "megnézett" : "nézetlen"}`);
    renderWatchEpisodes();
    renderContinueWatching();
  } catch (error) {
    showToast(`Az epizód állapotát nem sikerült menteni: ${error.message}`);
  }
}

async function playWatchSource(index) {
  const link = watchEpisodeLinks[index];
  const frame = document.querySelector("#watch-player-frame");
  const status = document.querySelector("#watch-player-status");
  if (!link) return;
  if (link.player_type !== "iframe") {
    status.textContent = "Ehhez az epizódhoz nem beágyazható forrás van mentve.";
    return;
  }
  let url;
  try {
    url = new URL(link.url, window.location.origin);
  } catch {
    status.textContent = "Érvénytelen forráslink. Javítsd a linket az adminban.";
    return;
  }
  if (url.protocol !== "https:" && !isLocalVideoPlayer(link.url)) {
    status.textContent = "A forráslink nem HTTPS-es. Javítsd a linket az adminban.";
    return;
  }
  if (!await beginPlaybackLease(watchFilm, watchSeasonNumber, watchEpisodeNumber)) {
    status.textContent = "A lejátszás nem indult el. Ellenőrizd a fiók egyidejű lejátszásainak számát.";
    return;
  }
  await saveWatchProgress(watchFilm, watchSeasonNumber, watchEpisodeNumber, 0);

  frame.replaceChildren();
  const iframe = document.createElement("iframe");
  iframe.src = url.href;
  iframe.title = document.querySelector("#watch-episode-title").textContent;
  iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
  iframe.referrerPolicy = "no-referrer";
  iframe.loading = "eager";
  const policy = videoSourcePolicy(url.href);
  const adblockMode = link.adblock_mode || "auto";
  const { effectiveAdblock } = window.moviexVideoSourcePolicy.applyIframePolicy(
    iframe,
    url.href,
    adblockMode
  );
  if (effectiveAdblock) {
    status.textContent = `${policy.label || "Forrás"}: adblock és felugró korlátozás bekapcsolva.`;
  }
  iframe.addEventListener("load", () => {
    if (effectiveAdblock) return;
    status.textContent = "Ha a lejátszó nem jelenik meg, vagy a webhely tiltja a beágyazást, javítsd a forráslinket az adminban.";
  }, { once: true });
  if (!effectiveAdblock) {
    status.textContent = policy.isVoe
      ? "VOE forrás: külső lejátszó felugró ablakai engedélyezettek."
      : "Adblock kikapcsolva. Külső lejátszó betöltése…";
  }
  frame.append(iframe);
  document.querySelector("#watch-fullscreen").disabled = false;
  document.querySelectorAll("[data-watch-source]").forEach((button) => {
    button.classList.toggle("is-active", Number(button.dataset.watchSource) === index);
  });
}

async function toggleWatchFullscreen() {
  const frame = document.querySelector("#watch-player-frame");
  const player = frame.querySelector("iframe, video");
  if (!player) {
    showToast("Előbb válassz ki egy lejátszható epizódot.");
    return;
  }
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (typeof player.requestFullscreen === "function") {
      await player.requestFullscreen();
    } else {
      await frame.requestFullscreen();
    }
  } catch (error) {
    console.error("Could not toggle full-screen playback:", error.message);
    showToast("A teljes képernyős módot a böngésző vagy a külső lejátszó letiltotta.");
  }
}

async function loadWatchEpisode(episodeNumber) {
  const episode = watchEpisodes.find((item) => item.episodeNumber === episodeNumber);
  if (!episode || !watchFilm || watchSeasonNumber === null) return;
  watchEpisodeNumber = episodeNumber;
  renderPlaybackDevicePicker();
  renderWatchEpisodes();
  void stopPlaybackLease();
  const sequence = ++watchEpisodeSequence;
  const seasonLabel = watchSeasons.find((item) => item.seasonNumber === watchSeasonNumber)?.name ||
    `${watchSeasonNumber}. évad`;
  document.querySelector("#watch-episode-title").textContent =
    `${watchFilm.title} · ${seasonLabel} · ${episode.episodeNumber}. ${episode.name || "epizód"}`;
  document.querySelector("#watch-share-episode").disabled = false;
  document.querySelector("#watch-fullscreen").disabled = true;
  document.querySelector("#watch-player-status").textContent = "A forráslinkek betöltése…";
  document.querySelector("#watch-player-frame").replaceChildren();
  document.querySelector("#watch-source-list").replaceChildren();
  const currentIndex = watchEpisodes.findIndex((item) => item.episodeNumber === episodeNumber);
  const next = watchEpisodes[currentIndex + 1];
  const nextButton = document.querySelector("#watch-next-episode");
  nextButton.disabled = !next;
  nextButton.dataset.nextEpisode = next ? String(next.episodeNumber) : "";

  try {
    const result = await requestApi(
      `/video-links/tv/${encodeURIComponent(watchFilm.tmdbId)}?seasonNumber=${encodeURIComponent(watchSeasonNumber)}&episodeNumber=${encodeURIComponent(episodeNumber)}`
    );
    if (sequence !== watchEpisodeSequence) return;
    watchEpisodeLinks = result.links;
    if (!watchEpisodeLinks.length) {
      document.querySelector("#watch-player-status").textContent = "Ehhez az epizódhoz még nincs hozzáadva lejátszási link.";
      return;
    }
    const sources = document.querySelector("#watch-source-list");
    watchEpisodeLinks.forEach((link, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "watch-source-button";
      button.dataset.watchSource = String(index);
      button.textContent = link.label || `Forrás ${index + 1}`;
      sources.append(button);
    });
    await playWatchSource(0);
  } catch (error) {
    if (sequence !== watchEpisodeSequence) return;
    document.querySelector("#watch-player-status").textContent = `A forráslinkek betöltése sikertelen: ${error.message}`;
  }
}

async function loadWatchSeason(seasonNumber, episodeNumber = null) {
  if (!watchFilm) return;
  watchEpisodeSequence++;
  watchSeasonNumber = seasonNumber;
  watchEpisodeNumber = null;
  document.querySelector("#watch-episode-search").value = "";
  document.querySelector("#watch-episode-filter").value = "all";
  watchEpisodes = [];
  watchEpisodeLinks = [];
  renderWatchSeasons();
  renderWatchEpisodes();
  setWatchPanel("episodes");
  const sequence = ++watchSeasonSequence;
  const seasonLabel = watchSeasons.find((item) => item.seasonNumber === seasonNumber)?.name ||
    `${seasonNumber}. évad`;
  document.querySelector("#watch-season-heading").textContent = seasonLabel;
  document.querySelector("#watch-episode-title").textContent = `${watchFilm.title} · ${seasonLabel}`;
  document.querySelector("#watch-player-status").textContent = "Az évad epizódjainak betöltése…";
  document.querySelector("#watch-share-episode").disabled = true;
  document.querySelector("#watch-fullscreen").disabled = true;
  document.querySelector("#watch-player-frame").replaceChildren();
  document.querySelector("#watch-source-list").replaceChildren();
  try {
    const result = watchFilm.isCustom
      ? { episodes: watchSeasons.find((season) => season.seasonNumber === seasonNumber)?.episodes || [] }
      : await requestApi(
        `/details/tv/${encodeURIComponent(watchFilm.tmdbId)}/seasons/${encodeURIComponent(seasonNumber)}`
      );
    if (sequence !== watchSeasonSequence) return;
    watchEpisodes = result.episodes;
    renderWatchEpisodes();
    if (!watchEpisodes.length) {
      document.querySelector("#watch-player-status").textContent = "Ehhez az évadhoz nem találhatók epizódadatok.";
      return;
    }
    document.querySelector("#watch-player-status").textContent = "Válassz epizódot a lejátszáshoz.";
    const selectedEpisode = watchEpisodes.find((item) => item.episodeNumber === episodeNumber) || watchEpisodes[0];
    await loadWatchEpisode(selectedEpisode.episodeNumber);
  } catch (error) {
    if (sequence !== watchSeasonSequence) return;
    document.querySelector("#watch-player-status").textContent = `Az epizódadatok betöltése sikertelen: ${error.message}`;
  }
}

async function openWatchView(film, seasonNumber, episodeNumber = null) {
  if (!film || film.mediaType !== "tv") return;
  if (!currentUser) {
    pendingPlaybackAction = { type: "episode", film, seasonNumber, episodeNumber };
    showToast("A megtekintéshez jelentkezz be.");
    openAuthDialog("login");
    return;
  }
  if (dialog.open) dialog.close();
  watchFilm = film;
  watchSeasons = film.seasons || [];
  watchSeasonNumber = null;
  watchEpisodes = [];
  watchEpisodeLinks = [];
  renderWatchSeasons();
  setWatchPanel("episodes");
  renderPlaybackDevicePicker();
  watchDialog.showModal();
  await loadWatchSeason(seasonNumber, episodeNumber);
}

function reviewDateLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("hu-HU");
}

function renderTitleReviews(film, data) {
  const summary = document.querySelector("#reviews-summary");
  const list = document.querySelector("#review-list");
  const form = document.querySelector("#review-form");
  const loginNote = document.querySelector("#review-login-note");
  const errorElement = document.querySelector("#review-error");
  const ratingSelect = document.querySelector("#review-rating");
  const commentInput = document.querySelector("#review-comment");
  const deleteButton = document.querySelector("#review-delete");
  const submitButton = document.querySelector("#review-submit");
  errorElement.hidden = true;

  summary.textContent = data.reviewCount
    ? `★ ${Number(data.averageRating).toFixed(1)} · ${data.reviewCount} értékelés`
    : "Még nincs értékelés";
  list.replaceChildren();
  if (!data.reviews?.length) {
    const empty = document.createElement("p");
    empty.className = "review-empty";
    empty.textContent = "Legyél te az első, aki értékeli ezt a címet.";
    list.append(empty);
  } else {
    for (const review of data.reviews) {
      const item = document.createElement("article");
      item.className = "review-item";
      const heading = document.createElement("div");
      heading.className = "review-heading";
      const author = document.createElement("strong");
      author.textContent = review.author;
      const rating = document.createElement("span");
      rating.className = "review-rating";
      rating.textContent = `★ ${review.rating}/10`;
      heading.append(author, rating);
      const date = document.createElement("small");
      date.textContent = reviewDateLabel(review.updatedAt || review.createdAt);
      item.append(heading, date);
      if (review.comment) {
        const comment = document.createElement("p");
        comment.textContent = review.comment;
        item.append(comment);
      }
      list.append(item);
    }
  }

  const ownReview = data.ownReview || null;
  if (currentUser) {
    form.hidden = false;
    loginNote.hidden = true;
    ratingSelect.value = String(ownReview?.rating || 8);
    commentInput.value = ownReview?.comment || "";
    deleteButton.hidden = !ownReview;
    submitButton.textContent = ownReview ? "Értékelés frissítése" : "Értékelés mentése";
  } else {
    form.hidden = true;
    loginNote.hidden = false;
  }
}

function reviewKey(review) {
  return `${review.mediaType}:${review.tmdbId}`;
}

function renderMyReviews() {
  const list = document.querySelector("#my-reviews-list");
  const summary = document.querySelector("#my-reviews-summary");
  if (!list || !summary) return;
  list.replaceChildren();
  if (myReviewsLoading) {
    summary.textContent = "Értékelések betöltése…";
    return;
  }
  if (myReviewsError) {
    summary.textContent = myReviewsError;
    return;
  }
  const filter = (document.querySelector("#my-reviews-search")?.value || "").trim().toLocaleLowerCase("hu");
  const filtered = myReviews.filter((review) => !filter ||
    `${review.title} ${review.comment || ""}`.toLocaleLowerCase("hu").includes(filter));
  const average = myReviews.length
    ? (myReviews.reduce((total, review) => total + (Number(review.rating) || 0), 0) / myReviews.length).toFixed(1)
    : "—";
  summary.textContent = myReviews.length
    ? `${myReviews.length} értékelés · átlag ★ ${average}`
    : "Még nem értékeltél egy címet sem.";
  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "my-reviews-empty";
    empty.textContent = myReviews.length
      ? "Nincs a keresésnek megfelelő értékelés."
      : "Nyiss meg egy adatlapot, és írd meg az első értékelésedet.";
    list.append(empty);
    return;
  }
  for (const review of filtered) {
    const record = review.record && typeof review.record === "object" ? review.record : {};
    const key = reviewKey(review);
    const item = document.createElement("article");
    item.className = "my-review-item";
    const art = document.createElement("div");
    art.className = "my-review-art";
    const poster = posterUrl(record.posterPath, "w342") || posterUrl(record.backdropPath, "w342");
    if (poster) {
      const image = document.createElement("img");
      image.src = poster;
      image.alt = "";
      image.loading = "lazy";
      image.decoding = "async";
      art.append(image);
    } else {
      art.textContent = "M";
    }
    const copy = document.createElement("div");
    copy.className = "my-review-copy";
    const heading = document.createElement("div");
    heading.className = "my-review-heading";
    const title = document.createElement("strong");
    title.textContent = review.title || record.title || "Cím";
    const rating = document.createElement("span");
    rating.className = "review-rating";
    rating.textContent = `★ ${review.rating}/10`;
    heading.append(title, rating);
    const date = document.createElement("small");
    date.textContent = reviewDateLabel(review.updatedAt || review.createdAt);
    copy.append(heading, date);
    const comment = document.createElement("p");
    if (review.comment) {
      comment.textContent = review.comment;
    } else {
      comment.className = "my-review-no-comment";
      comment.textContent = "Hozzászólás nélkül";
    }
    copy.append(comment);
    const actions = document.createElement("div");
    actions.className = "my-review-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "button button-quiet";
    open.dataset.reviewOpen = key;
    open.textContent = "Adatlap";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button button-quiet";
    remove.dataset.reviewDelete = key;
    remove.textContent = "Törlés";
    actions.append(open, remove);
    copy.append(actions);
    item.append(art, copy);
    list.append(item);
  }
}

async function loadMyReviews() {
  myReviewsLoading = true;
  myReviewsError = null;
  renderMyReviews();
  try {
    const result = await requestApi("/reviews/mine");
    myReviews = Array.isArray(result.reviews) ? result.reviews : [];
  } catch (error) {
    myReviews = [];
    myReviewsError = `Az értékelések betöltése nem sikerült: ${error.message}`;
  } finally {
    myReviewsLoading = false;
    renderMyReviews();
  }
}

function openMyReviewsDialog() {
  if (!currentUser) {
    showToast("Az értékeléseid megtekintéséhez jelentkezz be.");
    openAuthDialog("login");
    return;
  }
  const search = document.querySelector("#my-reviews-search");
  if (search) search.value = "";
  document.querySelector("#my-reviews-dialog").showModal();
  void loadMyReviews();
}

function openReviewTitle(key) {
  const review = myReviews.find((item) => reviewKey(item) === key);
  if (!review) return;
  const record = review.record && typeof review.record === "object" ? review.record : {};
  filmIndex.set(key, {
    ...record,
    key,
    mediaType: review.mediaType,
    tmdbId: review.tmdbId,
    title: review.title || record.title || "Cím",
    type: record.type || (review.mediaType === "movie" ? "Film" : "Sorozat"),
    year: record.year || "",
    rating: record.rating || "—",
    description: record.description || "",
    genres: Array.isArray(record.genres) ? record.genres : []
  });
  document.querySelector("#my-reviews-dialog")?.close();
  void openDetails(key);
}

async function deleteMyReview(key) {
  if (!currentUser) return;
  const review = myReviews.find((item) => reviewKey(item) === key);
  if (!review) return;
  if (!window.confirm(`Biztosan törlöd a(z) „${review.title}” értékelésedet?`)) return;
  try {
    await requestApi(`/reviews/${encodeURIComponent(review.mediaType)}/${encodeURIComponent(review.tmdbId)}`, {
      method: "DELETE"
    });
    myReviews = myReviews.filter((item) => reviewKey(item) !== key);
    renderMyReviews();
    showToast("Az értékelés törölve.");
    if (detailsFilm && detailsFilm.key === key) {
      const refreshed = await requestApi(
        `/reviews/${encodeURIComponent(detailsFilm.mediaType)}/${encodeURIComponent(detailsFilm.tmdbId)}`
      );
      if (detailsFilm && detailsFilm.key === key) renderTitleReviews(detailsFilm, refreshed);
    }
  } catch (error) {
    showToast(`Az értékelés törlése nem sikerült: ${error.message}`);
  }
}

async function openDetails(key) {
  const film = filmIndex.get(key) || saved.get(key);
  if (!film) return;
  if (film.mediaType === "movie") {
    if (startupAccountState) await startupAccountState;
    if (!currentUser) {
      pendingPlaybackAction = { type: "movie", key };
      showToast("A film megtekintéséhez jelentkezz be.");
      openAuthDialog("login");
      return;
    }
  }
  const sharedListDialog = document.querySelector("#shared-list-dialog");
  trackActivity("page", `Adatlap: ${film.title}`);
  if (sharedListDialog?.open) sharedListDialog.close();
  void stopPlaybackLease();
  detailsFilm = film;
  historyItems = [film, ...historyItems.filter((item) => item.key !== film.key)].slice(0, 30);
  saveHistory();
  const sequence = ++detailsSequence;
  document.querySelector("#dialog-title").textContent = film.title;
  document.querySelector("#dialog-type").textContent = `${film.type} · ${film.genres.join(" · ")}`;
  document.querySelector("#dialog-meta").textContent = `${film.year || "—"}  ·  ★ ${film.rating}`;
  document.querySelector("#dialog-description").textContent = film.description || "Ehhez a címhez még nincs magyar leírás.";
  renderDialogMatch(film);
  renderSimilarTitles(film);
  renderDialogCredits();
  renderDialogProviders(null);
  const seasonSection = document.querySelector("#dialog-seasons");
  const seasonList = document.querySelector("#dialog-season-list");
  seasonSection.hidden = true;
  seasonList.replaceChildren();
  const art = document.querySelector("#dialog-art");
  const backdrop = posterUrl(film.backdropPath, "w1280") || posterUrl(film.posterPath, "w780");
  art.style.backgroundImage = backdrop
    ? `linear-gradient(90deg,rgba(23,25,32,.2),rgba(23,25,32,.3)),url("${backdrop}")`
    : "";
  document.querySelector("#dialog-save").dataset.save = film.key;
  syncDialogListControls();
  syncDialogProgressControls();
  const trailerStatus = document.querySelector("#trailer-status");
  const trailerPlay = document.querySelector("#trailer-play");
  const trailerFrame = document.querySelector("#trailer-frame");
  trailerStatus.classList.add("is-loading");
  trailerStatus.querySelector(".trailer-status-text").textContent = "Előzetesek és lejátszási források keresése…";
  trailerPlay.hidden = true;
  delete trailerPlay.dataset.trailerKey;
  trailerFrame.replaceChildren();
  trailerFrame.hidden = true;
  document.querySelector("#title-video-sources").hidden = true;
  document.querySelector("#title-video-links").replaceChildren();
  document.querySelector("#reviews-summary").textContent = "Betöltés…";
  document.querySelector("#review-list").replaceChildren();
  document.querySelector("#review-form").hidden = true;
  document.querySelector("#review-login-note").hidden = true;
  document.querySelector("#review-error").hidden = true;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;

  const [detailResult, videoLinksResult, reviewsResult] = await Promise.allSettled([
    requestApi(`/details/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`),
    currentUser
      ? requestApi(`/video-links/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}${film.mediaType === "tv" ? "?scope=title" : ""}`)
      : Promise.resolve({ links: [] }),
    requestApi(`/reviews/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`)
  ]);
  if (sequence !== detailsSequence) return;

  if (videoLinksResult.status === "fulfilled") {
    renderTitleVideoLinks(videoLinksResult.value.links);
  } else {
    showToast(`A lejátszási források betöltése nem sikerült: ${videoLinksResult.reason.message}`);
  }

  if (reviewsResult.status === "fulfilled") {
    renderTitleReviews(film, reviewsResult.value);
  } else {
    document.querySelector("#reviews-summary").textContent = "Az értékelések nem érhetők el.";
    const list = document.querySelector("#review-list");
    list.replaceChildren();
    const errorText = document.createElement("p");
    errorText.className = "review-empty";
    errorText.textContent = reviewsResult.reason.message;
    list.append(errorText);
  }

  if (detailResult.status === "fulfilled") {
    const details = detailResult.value;
    film.seasons = details.seasons || [];
    film.isCustom = details.isCustom === true;
    if (details.title) document.querySelector("#dialog-title").textContent = details.title;
    if (details.backdropPath || details.posterPath) {
      const backdrop = posterUrl(details.backdropPath, "w1280") || posterUrl(details.posterPath, "w780");
      art.style.backgroundImage = backdrop
        ? `linear-gradient(90deg,rgba(23,25,32,.2),rgba(23,25,32,.3)),url("${backdrop}")`
        : "";
    }
    if (details.genres.length) {
      film.genres = details.genres;
      document.querySelector("#dialog-type").textContent = `${film.type} · ${details.genres.join(" · ")}`;
      renderDialogMatch(film);
      renderSimilarTitles(film);
    }
    renderDialogCredits(details);
    renderDialogProviders(details.watchProviders);
    if (details.overview) document.querySelector("#dialog-description").textContent = details.overview;
    if (film.mediaType === "tv" && details.seasons?.length) {
      for (const season of details.seasons) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "dialog-season";
        item.dataset.mediaKey = film.key;
        item.dataset.seasonNumber = String(season.seasonNumber);
        const title = document.createElement("strong");
        title.textContent = season.name || (season.seasonNumber === 0
          ? "Különkiadások" : `${season.seasonNumber}. évad`);
        const meta = document.createElement("span");
        const year = season.airDate ? ` · ${season.airDate.slice(0, 4)}` : "";
        meta.textContent = `${season.episodeCount} epizód${year}`;
        item.append(title, meta);
        seasonList.append(item);
      }
      seasonSection.hidden = false;
    }
    const duration = details.runtime ? `${details.runtime} perc` : "";
    const showInfo = film.mediaType === "tv" && details.numberOfSeasons
      ? `${details.numberOfSeasons} évad · ${details.numberOfEpisodes} epizód`
      : duration;
    document.querySelector("#dialog-meta").textContent = [
      details.releaseDate?.slice(0, 4) || film.year || "—",
      `★ ${film.rating}`,
      showInfo
    ].filter(Boolean).join("  ·  ");
    trailerStatus.classList.remove("is-loading");
    if (details.officialTrailer) {
      trailerStatus.querySelector(".trailer-status-text").textContent = details.officialTrailer.name;
      trailerPlay.dataset.trailerKey = details.officialTrailer.key;
      trailerPlay.hidden = false;
    } else {
      trailerStatus.querySelector(".trailer-status-text").textContent = "Ehhez a címhez nem található hivatalos előzetes.";
    }
  } else {
    trailerStatus.classList.remove("is-loading");
    trailerStatus.querySelector(".trailer-status-text").textContent =
      `Az előzetes betöltése nem sikerült: ${detailResult.reason.message}`;
  }
}

async function loadHome() {
  if (loadHome.pending) return loadHome.pending;
  loading = true;
  homeLoaded = false;
  apiError = null;
  render();
  loadHome.pending = (async () => {
    const [homeResult, addedResult, communityResult] = await Promise.allSettled([
      requestApi("/home"),
      requestApi("/catalog/added"),
      requestApi("/community/top")
    ]);
  homeData = { trending: [], movies: [], series: [], added: [], community: [] };
  if (addedResult.status === "fulfilled" && Array.isArray(addedResult.value.titles)) {
    homeData.added = addedResult.value.titles;
    rememberFilms(homeData.added);
  } else {
    const error = addedResult.status === "rejected"
      ? addedResult.reason
      : new Error("A közös katalógus válasza érvénytelen.");
    console.error("Added catalog lookup failed:", error.message);
    showToast(`A közös adatlapok betöltése nem sikerült: ${error.message}`);
  }
  if (communityResult.status === "fulfilled" && Array.isArray(communityResult.value.titles)) {
    homeData.community = communityResult.value.titles;
    rememberFilms(homeData.community);
  }

  if (homeResult.status === "fulfilled") {
    homeData = {
      ...homeData,
      ...homeResult.value,
      added: homeData.added,
      community: homeData.community
    };
    browsePages = { movie: homeData.moviePage || 1, tv: homeData.seriesPage || 1 };
    browseTotalPages = { movie: homeData.movieTotalPages || 1, tv: homeData.seriesTotalPages || 1 };
    browseTotalResults = { movie: homeData.movieTotalResults || 0, tv: homeData.seriesTotalResults || 0 };
    browseResultPages = {
      movie: new Map([[browsePages.movie, homeData.movies]]),
      tv: new Map([[browsePages.tv, homeData.series]])
    };
    const allItems = allHomeFilms();
    rememberFilms(allItems);
    if (!allItems.length) {
      apiError = new Error("A TMDB nem adott vissza megjeleníthető filmeket vagy sorozatokat.");
    } else {
      homeLoaded = true;
    }
  } else {
    apiError = homeResult.reason;
    homeLoaded = homeData.added.length > 0;
  }
    loading = false;
    render();
  })();
  try {
    return await loadHome.pending;
  } finally {
    loadHome.pending = null;
  }
}

async function searchTitles(term, sequence) {
  if (!term) {
    searchResults = null;
    searchPage = 1;
    searchTotalPages = 1;
    searchTotalResults = 0;
    searchTmdbKeys = new Set();
    apiError = null;
    render();
    return;
  }
  trackActivity("search", term);
  loading = true;
  apiError = null;
  searchResults = [];
  searchPage = 1;
  searchTotalPages = 1;
  searchTotalResults = 0;
  searchTmdbKeys = new Set();
  loadingMore = false;
  loadMoreError = null;
  render();
  try {
    const result = await requestApi(`/search?query=${encodeURIComponent(term)}&page=1`);
    if (sequence !== searchSequence) return;
    searchTmdbKeys = new Set(result.results.map((film) => film.key));
    const addedMatches = homeData.added.filter((film) =>
      film.title.toLocaleLowerCase("hu").includes(term.toLocaleLowerCase("hu")));
    searchResults = includeAddedMatches(result.results, term);
    searchPage = result.page;
    searchTotalPages = result.totalPages;
    searchTotalResults = result.totalResults +
      addedMatches.filter((film) => !searchTmdbKeys.has(film.key)).length;
    rememberFilms(searchResults);
  } catch (error) {
    if (sequence !== searchSequence) return;
    searchResults = includeAddedMatches([], term);
    searchTotalResults = searchResults.length;
    apiError = error;
  } finally {
    if (sequence === searchSequence) {
      loading = false;
      render();
    }
  }
}

async function loadCatalogPage(page) {
  const type = view === "series" ? "tv" : "movie";
  if (!Number.isInteger(page) || page < 1 || page > browseTotalPages[type] ||
      page === browsePages[type] || loadingMore || (view !== "movies" && view !== "series")) return;

  const activeView = view;
  const sequence = searchSequence;
  if (browseResultPages[type].has(page)) {
    browsePages[type] = page;
    loadMoreError = null;
    render();
    document.querySelector("#catalog").scrollIntoView({
      behavior: settings.reduceMotion ? "auto" : "smooth",
      block: "start"
    });
    return;
  }

  loadingMore = true;
  loadMoreError = null;
  render();
  try {
    const result = await requestApi(`/catalog?type=${type}&page=${page}`);
    if (sequence !== searchSequence || view !== activeView) return;
    browseResultPages[type].set(result.page, result.results);
    browsePages[type] = result.page;
    browseTotalPages[type] = result.totalPages;
    browseTotalResults[type] = result.totalResults;
    rememberFilms(result.results);
  } catch (error) {
    if (sequence === searchSequence && view === activeView) loadMoreError = error.message;
  } finally {
    if (sequence === searchSequence && view === activeView) {
      loadingMore = false;
      render();
      document.querySelector("#catalog").scrollIntoView({
        behavior: settings.reduceMotion ? "auto" : "smooth",
        block: "start"
      });
    }
  }
}

async function loadMoreResults() {
  if (loadingMore || !query) return;
  const term = query;
  const activeView = view;
  const sequence = searchSequence;
  const page = searchPage + 1;
  if (page > searchTotalPages) return;

  loadingMore = true;
  loadMoreError = null;
  render();
  try {
    const result = await requestApi(`/search?query=${encodeURIComponent(term)}&page=${page}`);
    if (sequence !== searchSequence || query !== term || view !== activeView) return;

    result.results.forEach((film) => searchTmdbKeys.add(film.key));
    searchResults = includeAddedMatches([...(searchResults || []), ...result.results], term);
    searchPage = result.page;
    searchTotalPages = result.totalPages;
    searchTotalResults = result.totalResults + homeData.added.filter((film) =>
      film.title.toLocaleLowerCase("hu").includes(term.toLocaleLowerCase("hu")) &&
      !searchTmdbKeys.has(film.key)).length;
    rememberFilms(result.results);
  } catch (error) {
    if (sequence === searchSequence && query === term && view === activeView) {
      loadMoreError = error.message;
    }
  } finally {
    if (sequence === searchSequence && query === term && view === activeView) {
      loadingMore = false;
      render();
    }
  }
}

document.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-view], [data-genre], [data-mood], [data-save], [data-details], [data-scroll], [data-card-open], [data-continue-watch], [data-remove-continue], [data-clear-filter], [data-clear-all-filters], [data-copy-filter-link], [data-save-filter-preset], [data-apply-preset], [data-delete-preset], [data-clear-presets], [data-resume-details], [data-saved-summary-filter], [data-review-open], [data-review-delete], [data-retry], [data-load-more], [data-catalog-page], [data-auth-mode], [data-open-admin], [data-profile-action], [data-settings-tab], [data-theme], [data-taste-genre], [data-random-pick], [data-open-picker], [data-pick-again], [data-pick-details], [data-provider-link]");
  if (!target) return;
  if (target.dataset.settingsTab) {
    openSettingsDialog(target.dataset.settingsTab);
  } else if (target.dataset.theme) {
    settings.theme = target.dataset.theme;
    saveSettings();
  } else if (target.dataset.tasteGenre) {
    const genre = target.dataset.tasteGenre;
    if (!tasteGenres.includes(genre)) return;
    const favoriteGenres = new Set(settings.favoriteGenres || []);
    if (favoriteGenres.has(genre)) favoriteGenres.delete(genre);
    else favoriteGenres.add(genre);
    settings.favoriteGenres = [...favoriteGenres];
    saveSettings();
    if (homeLoaded) render();
  } else if (target.dataset.removeContinue) {
    await removeWatchProgressItem(target.dataset.removeContinue);
  } else if (target.dataset.clearFilter) {
    clearSingleFilter(target.dataset.clearFilter);
  } else if (target.hasAttribute("data-clear-all-filters")) {
    resetFiltersAndSearch();
  } else if (target.hasAttribute("data-copy-filter-link")) {
    await copyFilterLink();
  } else if (target.hasAttribute("data-save-filter-preset")) {
    openFilterPresetDialog();
  } else if (target.dataset.applyPreset) {
    applyFilterPreset(target.dataset.applyPreset);
  } else if (target.dataset.deletePreset) {
    deleteFilterPreset(target.dataset.deletePreset);
  } else if (target.hasAttribute("data-clear-presets")) {
    clearFilterPresets();
  } else if (target.dataset.resumeDetails) {
    const key = target.dataset.resumeDetails;
    dialog.close();
    await resumeWatchProgress(key);
  } else if (target.dataset.savedSummaryFilter) {
    document.querySelector("#watchlist-filter").value = target.dataset.savedSummaryFilter;
    render();
  } else if (target.dataset.reviewOpen) {
    openReviewTitle(target.dataset.reviewOpen);
  } else if (target.dataset.reviewDelete) {
    await deleteMyReview(target.dataset.reviewDelete);
  } else if (target.dataset.continueWatch) {
    await resumeWatchProgress(target.dataset.continueWatch);
  } else if (target.hasAttribute("data-open-picker")) {
    openMoviePicker();
  } else if (target.hasAttribute("data-pick-again")) {
    renderMoviePick();
  } else if (target.dataset.pickDetails) {
    const key = target.dataset.pickDetails;
    document.querySelector("#pick-dialog")?.close();
    await openDetails(key);
  } else if (target.dataset.providerLink) {
    const providerId = target.dataset.providerLink;
    if (!/^\d{1,7}$/.test(providerId)) return;
    dialog.close();
    providerSequence++;
    providerResults = null;
    providerLoading = false;
    providerLoadMoreError = null;
    providerFilter = providerId;
    query = "";
    searchInput.value = "";
    searchResults = null;
    searchPage = 1;
    searchTotalPages = 1;
    searchTotalResults = 0;
    searchSequence++;
    loading = false;
    loadingMore = false;
    loadMoreError = null;
    clearTimeout(searchTimer);
    if (searchRecent) searchRecent.hidden = true;
    view = "discover";
    syncProviderSelect();
    void loadProviderTitles(false);
  } else if (target.hasAttribute("data-random-pick")) {
    const candidates = getVisibleFilms();
    if (!candidates.length) {
      showToast("A jelenlegi szűrőkkel nincs választható cím.");
    } else {
      const film = candidates[Math.floor(Math.random() * candidates.length)];
      await openDetails(film.key);
    }
  } else if (target.dataset.profileAction) {
    const menu = document.querySelector("#profile-menu");
    menu.hidden = true;
    document.querySelector("#profile-button").setAttribute("aria-expanded", "false");
    if (target.dataset.profileAction === "saved" || target.dataset.profileAction === "history") {
      navigateToView(target.dataset.profileAction);
    } else if (target.dataset.profileAction === "reviews") {
      openMyReviewsDialog();
    } else if (target.dataset.profileAction === "requests") {
      if (!currentUser) {
        showToast("Kérések küldéséhez jelentkezz be.");
        openAuthDialog("login");
      } else {
        document.querySelector("#requests-dialog").showModal();
        loadUserRequests();
      }
    } else if (target.dataset.profileAction === "account") {
      if (!currentUser) {
        showToast("Fiókbeállításokhoz jelentkezz be.");
        openAuthDialog("login");
      } else {
        openSettingsDialog("account");
      }
    } else if (target.dataset.profileAction === "settings") {
      openSettingsDialog();
    } else if (target.dataset.profileAction === "copy-link") {
      await copyCurrentPageLink();
    } else if (target.dataset.profileAction === "reset-settings") {
      resetSettings();
    } else if (target.dataset.profileAction === "support") {
      document.querySelector("#moviex-support-launcher")?.click();
    } else if (target.dataset.profileAction === "tv-devices") {
      openTvDevicesDialog();
    } else if (target.dataset.profileAction === "pair-device") {
      if (!currentUser) {
        showToast("TV összekapcsolásához jelentkezz be.");
        openAuthDialog("login");
      } else {
        openDevicePairDialog("computer");
      }
    } else if (target.dataset.profileAction === "register-passkey") {
      await registerPasskey();
    } else if (target.dataset.profileAction === "login") {
      openAuthDialog("login");
    } else if (target.dataset.profileAction === "logout") {
      if (!window.confirm("Biztosan ki szeretnél jelentkezni?")) return;
      document.querySelector("#profile-logout-link").disabled = true;
      try {
        await stopPlaybackLease();
        await requestApi("/auth/logout", { method: "POST" });
        currentUser = null;
        saved = new Map(guestSaved);
        watchProgress.clear();
        watchedEpisodes.clear();
        updateAccountUi();
        render();
        showToast("Kiléptél a fiókodból.");
      } catch (error) {
        showToast(`A kilépés nem sikerült: ${error.message}`);
      } finally {
        document.querySelector("#profile-logout-link").disabled = false;
      }
    } else if (target.dataset.profileAction === "admin") {
      if (currentUser?.role !== "admin") return showToast("Ehhez az oldalhoz admin jogosultság szükséges.");
      showAdminSection("overview");
      document.querySelector("#admin-dialog").showModal();
      loadAdminPanel();
    } else if (target.dataset.profileAction === "recap") {
      openRecap();
    } else {
      showToast("Ez a menüpont még nincs beállítva.");
    }
  } else if (target.dataset.authMode) {
    setAuthMode(target.dataset.authMode);
  } else if (target.dataset.view) {
    navigateToView(target.dataset.view);
  } else if (target.dataset.genre) {
    genre = target.dataset.genre;
    render();
  } else if (target.dataset.mood) {
    mood = mood === target.dataset.mood ? "all" : target.dataset.mood;
    render();
  } else if (target.dataset.save) {
    event.stopPropagation();
    toggleSaved(target.dataset.save);
  } else if (target.dataset.details || target.dataset.cardOpen) {
    openDetails(target.dataset.details || target.dataset.cardOpen);
  } else if (target.hasAttribute("data-open-admin")) {
    if (currentUser?.role !== "admin") return showToast("Ehhez az oldalhoz admin jogosultság szükséges.");
    showAdminSection("overview");
    document.querySelector("#admin-dialog").showModal();
    loadAdminPanel();
  } else if (target.dataset.scroll) {
    const row = catalog.querySelector(`[data-row-content="${target.dataset.row}"]`);
    row?.scrollBy({ left: target.dataset.scroll === "right" ? row.clientWidth * .8 : -row.clientWidth * .8, behavior: "smooth" });
  } else if (target.dataset.retry) {
    if (query) searchTitles(query, ++searchSequence);
    else loadHome();
  } else if (target.hasAttribute("data-load-more")) {
    loadMoreResults();
  } else if (target.hasAttribute("data-catalog-page")) {
    void loadCatalogPage(Number(target.dataset.catalogPage));
  }
});

document.addEventListener("click", (event) => {
  const menu = document.querySelector("#profile-menu");
  if (!menu.hidden && !event.target.closest("#profile-menu, #profile-button")) {
    menu.hidden = true;
    document.querySelector("#profile-button").setAttribute("aria-expanded", "false");
  }
});

searchInput.addEventListener("focus", () => {
  renderSearchRecent(searchInput.value.trim());
});

searchInput.addEventListener("input", () => {
  query = searchInput.value.trim();
  view = "discover";
  if (query && providerFilter) {
    providerFilter = "";
    providerResults = null;
    providerLoading = false;
    providerLoadMoreError = null;
    providerSequence++;
    syncProviderSelect();
  }
  searchSequence++;
  loadingMore = false;
  loadMoreError = null;
  clearTimeout(searchTimer);
  renderSearchRecent(query);
  if (!query) {
    searchResults = null;
    searchPage = 1;
    searchTotalPages = 1;
    searchTotalResults = 0;
    loading = false;
    if (!homeLoaded) loadHome();
    else {
      apiError = null;
      render();
    }
    return;
  }
  if (!settings.searchAsYouType) {
    searchResults = null;
    loading = false;
    document.querySelector("#empty-state h2").textContent = "Keresés indításához nyomj Entert";
    document.querySelector("#empty-state p").textContent = "Írd be a keresőkifejezést, majd nyomj Entert.";
    render();
    return;
  }
  document.querySelector("#empty-state h2").textContent = "Most nincs találat";
  document.querySelector("#empty-state p").textContent = "Próbálj másik címet, műfajt vagy hangulatot keresni.";
  searchTimer = setTimeout(() => {
    if (searchRecent) searchRecent.hidden = true;
    searchTitles(query, searchSequence);
  }, 300);
});

searchInput.addEventListener("change", () => {
  if (query) rememberSearch(query);
});

document.querySelector("#clear-filters").addEventListener("click", () => {
  resetFiltersAndSearch({ focusSearch: true });
});
watchlistFilter.addEventListener("change", render);
catalogSort.addEventListener("change", render);
catalogTypeFilter.addEventListener("change", render);
catalogRatingFilter.addEventListener("change", render);
catalogYearFilter.addEventListener("change", render);
providerFilterSelect?.addEventListener("change", () => {
  providerSequence++;
  providerResults = null;
  providerLoading = false;
  providerLoadMoreError = null;
  providerFilter = providerFilterSelect.value;
  if (!providerFilter) {
    render();
    return;
  }
  if (query) {
    query = "";
    searchInput.value = "";
    searchResults = null;
    searchPage = 1;
    searchTotalPages = 1;
    searchTotalResults = 0;
    searchSequence++;
    clearTimeout(searchTimer);
    if (searchRecent) searchRecent.hidden = true;
  }
  loading = false;
  loadingMore = false;
  loadMoreError = null;
  if (!["discover", "movies", "series"].includes(view)) view = "discover";
  void loadProviderTitles(false);
});
document.querySelector("#clear-history").addEventListener("click", () => {
  historyItems = [];
  saveHistory();
  if (view === "history") render();
  showToast("Az előzmények törölve.");
});
document.querySelector("#clear-continue-watching")?.addEventListener("click", clearAllWatchProgress);
document.querySelector("#watch-season-toggle")?.addEventListener("click", toggleWatchSeason);
document.addEventListener("change", (event) => {
  const select = event.target.closest("[data-watchlist-status]");
  if (select) void updateWatchlistStatus(select.dataset.watchlistStatus, select.value);
  if (event.target.closest("#dialog-status") && detailsFilm) {
    void updateWatchlistStatus(detailsFilm.key, event.target.value);
  }
  if (event.target.closest("#pick-dialog select, #pick-dialog input")) {
    renderMoviePick();
  }
});
document.querySelector("#close-pick-dialog")?.addEventListener("click", () => document.querySelector("#pick-dialog").close());
document.querySelector("#filter-preset-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  saveFilterPresetFromForm();
});
document.querySelector("#close-filter-preset-dialog")?.addEventListener("click", () => document.querySelector("#filter-preset-dialog")?.close());
document.querySelector("#cancel-filter-preset")?.addEventListener("click", () => document.querySelector("#filter-preset-dialog")?.close());
document.querySelector("#close-dialog").addEventListener("click", () => dialog.close());
document.addEventListener("error", (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const fallback = image.dataset.fallback;
  if (fallback && image.src !== fallback) {
    delete image.dataset.fallback;
    image.src = fallback;
    return;
  }
  if (image.id === "hero-image") {
    image.hidden = true;
    return;
  }
  if (image.matches(".provider-logo")) {
    image.hidden = true;
    return;
  }
  const dailyArt = image.closest(".daily-pick-art");
  if (dailyArt) {
    image.remove();
    dailyArt.classList.add("is-placeholder");
    return;
  }
  if (!image.matches(".poster-image")) return;
  const card = image.closest(".poster-art");
  image.remove();
  if (!card) return;
  card.classList.add("is-placeholder");
  let logo = card.querySelector(".poster-placeholder-logo");
  if (!logo) {
    logo = document.createElement("span");
    logo.className = "poster-placeholder-logo";
    logo.setAttribute("aria-hidden", "true");
    logo.textContent = "M";
    card.prepend(logo);
  }
  logo.hidden = false;
  requestArtworkForCard(card);
}, true);
dialog.addEventListener("close", () => {
  detailsSequence++;
  detailsFilm = null;
  void stopPlaybackLease();
  const trailerFrame = document.querySelector("#trailer-frame");
  trailerFrame.replaceChildren();
  trailerFrame.hidden = true;
});
document.querySelector("#dialog-season-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-season-number]");
  if (!button) return;
  const film = filmIndex.get(button.dataset.mediaKey) || saved.get(button.dataset.mediaKey);
  if (film) openWatchView(film, Number(button.dataset.seasonNumber));
});
document.querySelector("#close-watch-dialog").addEventListener("click", () => watchDialog.close());
document.querySelector("#watch-back").addEventListener("click", () => {
  const film = watchFilm;
  watchDialog.close();
  if (film) openDetails(film.key);
});
watchDialog.addEventListener("close", () => {
  watchSeasonSequence++;
  watchEpisodeSequence++;
  void stopPlaybackLease();
  document.querySelector("#watch-player-frame").replaceChildren();
  document.querySelector("#watch-source-list").replaceChildren();
  watchFilm = null;
  watchEpisodes = [];
  watchEpisodeLinks = [];
});
window.addEventListener("pagehide", () => {
  clearInterval(playbackHeartbeat);
  playbackHeartbeat = null;
  if (!currentPlaybackId || !currentUser) return;
  const playbackId = currentPlaybackId;
  currentPlaybackId = null;
  currentPlaybackKey = null;
  fetch(`${API_BASE}/playbacks/${encodeURIComponent(playbackId)}`, {
    method: "DELETE",
    credentials: "same-origin",
    keepalive: true,
    headers: isTvConnectionClient() ? { "X-MovieX-Client": "tv" } : undefined
  }).catch((error) => console.warn("Could not release the playback slot on page exit:", error.message));
});
document.querySelector(".watch-tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-watch-panel]");
  if (button) setWatchPanel(button.dataset.watchPanel);
});
document.querySelector("#watch-season-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-watch-season]");
  if (button) loadWatchSeason(Number(button.dataset.watchSeason));
});
document.querySelector("#watch-episode-list").addEventListener("click", (event) => {
  const mark = event.target.closest("[data-mark-watched]");
  if (mark) {
    toggleWatchedEpisode(Number(mark.dataset.markWatched));
    return;
  }
  const button = event.target.closest("[data-watch-episode]");
  if (button) loadWatchEpisode(Number(button.dataset.watchEpisode));
});
document.querySelector("#watch-episode-search").addEventListener("input", renderWatchEpisodes);
document.querySelector("#watch-episode-filter").addEventListener("change", renderWatchEpisodes);
document.querySelector("#watch-share-episode").addEventListener("click", shareCurrentEpisode);
document.querySelector("#watch-fullscreen").addEventListener("click", toggleWatchFullscreen);
document.querySelector("#watch-send-tv").addEventListener("click", () => {
  const deviceId = document.querySelector("#watch-connect-device").value;
  if (deviceId) void sendCurrentTitleToTv(deviceId);
});
document.querySelector("#watch-connect-device").addEventListener("change", (event) => {
  selectedConnectDevice = event.currentTarget.value;
  if (selectedConnectDevice) localStorage.setItem(CONNECT_DEVICE_KEY, selectedConnectDevice);
  renderPlaybackDevicePicker();
});
document.querySelector("#dialog-send-tv").addEventListener("click", openTvDevicesDialog);
document.querySelector("#watch-next-episode").addEventListener("click", (event) => {
  const nextEpisode = Number(event.currentTarget.dataset.nextEpisode);
  if (nextEpisode) loadWatchEpisode(nextEpisode);
});
document.querySelector("#watch-source-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-watch-source]");
  if (button) playWatchSource(Number(button.dataset.watchSource));
});
document.querySelector("#trailer-play").addEventListener("click", (event) => {
  const key = event.currentTarget.dataset.trailerKey;
  if (!/^[A-Za-z0-9_-]{11}$/.test(key || "")) return;
  playVideoSource("youtube", `https://www.youtube-nocookie.com/embed/${key}`, 0, "auto", true);
});
document.querySelector("#title-video-links").addEventListener("click", (event) => {
  if (event.target.closest("[data-video-login]")) {
    openAuthDialog("login");
    return;
  }
  const button = event.target.closest("[data-video-source-type]");
  if (button) {
    playVideoSource(
      button.dataset.videoSourceType,
      button.dataset.videoSourceUrl,
      0,
      button.dataset.videoSourceAdblock
    );
  }
});
document.querySelector("#profile-button").addEventListener("click", () => {
  const menu = document.querySelector("#profile-menu");
  menu.hidden = !menu.hidden;
  document.querySelector("#profile-button").setAttribute("aria-expanded", String(!menu.hidden));
});
document.querySelector("#close-tv-devices-dialog").addEventListener("click", () => {
  document.querySelector("#tv-devices-dialog").close();
});
document.querySelector("#refresh-tv-devices").addEventListener("click", refreshPairedDevices);
document.querySelector("#tv-device-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-tv-device-action]");
  if (!button) return;
  const deviceId = button.dataset.deviceId;
  if (button.dataset.tvDeviceAction === "send") {
    await sendCurrentTitleToTv(deviceId);
  } else if (button.dataset.tvDeviceAction === "remote") {
    await sendTvCommand(deviceId, { type: button.dataset.tvCommand });
  } else if (button.dataset.tvDeviceAction === "disconnect" &&
      window.confirm("Biztosan leválasztod és kijelentkezteted ezt a TV-t?")) {
    await removePairedDevice(deviceId);
  }
});
document.querySelector("#close-auth-dialog").addEventListener("click", () => document.querySelector("#auth-dialog").close());
document.querySelector("#auth-dialog").addEventListener("close", () => {
  if (!document.querySelector("#auth-dialog").open) pendingPlaybackAction = null;
});
document.querySelector("#close-settings-dialog").addEventListener("click", () => document.querySelector("#settings-dialog").close());
document.querySelector("#close-recap-dialog").addEventListener("click", () => document.querySelector("#recap-dialog").close());
document.querySelector("#close-shortcuts-dialog")?.addEventListener("click", () => document.querySelector("#shortcuts-dialog").close());
document.querySelector("#close-requests-dialog").addEventListener("click", () => document.querySelector("#requests-dialog").close());
document.querySelector("#close-my-reviews-dialog")?.addEventListener("click", () => document.querySelector("#my-reviews-dialog").close());
document.querySelector("#my-reviews-search")?.addEventListener("input", renderMyReviews);
document.querySelector("#dialog-share")?.addEventListener("click", shareCurrentTitle);
document.querySelector("#dialog-copy-title")?.addEventListener("click", async () => {
  if (!detailsFilm) return;
  try {
    await navigator.clipboard.writeText(detailsFilm.title);
    showToast("A cím a vágólapra másolva.");
  } catch {
    showToast("A cím másolása nem támogatott ebben a böngészőben.");
  }
});
document.querySelector("#close-admin-dialog").addEventListener("click", () => document.querySelector("#admin-dialog").close());

const commandPalette = document.querySelector("#command-palette");
const commandPaletteSearch = document.querySelector("#command-palette-search");
const commandPaletteList = document.querySelector("#command-palette-list");
const paletteCommands = [
  { label: "Keresés", detail: "Címek és sorozatok keresése", keywords: "keres search", action: () => { commandPalette.close(); searchInput.focus(); renderSearchRecent(); } },
  { label: "Véletlen cím", detail: "Jelenlegi találatok közül", keywords: "random meglepetes", action: () => {
    const candidates = getVisibleFilms();
    if (candidates.length) void openDetails(candidates[Math.floor(Math.random() * candidates.length)].key);
    else showToast("A jelenlegi szűrőkkel nincs választható cím.");
  } },
  { label: "Ma estére választó", detail: "Hangulat, típus és pontszám alapján egy cím", keywords: "picker valaszto ma estere hangulat film est", action: () => openMoviePicker() },
  { label: "Szűrő mentése", detail: "Jelenlegi szűrők elmentése egy kattintásra", keywords: "filter szuro mentes preset", action: () => openFilterPresetDialog() },
  { label: "Szűrt nézet linkjének másolása", detail: "Aktív szűrők megosztása linkként", keywords: "link szuro masolas megosztas share url", action: () => copyFilterLink() },
  { label: "Szűrők törlése", detail: "Minden keresés és szűrő visszaállítása", keywords: "filter szuro torles reset", action: () => resetFiltersAndSearch() },
  { label: "A nap ajánlata", detail: "Mai személyes ajánlat megnyitása", keywords: "napi daily ajanlat nap pick", action: () => {
    const film = getDailyPickFilm();
    if (film) void openDetails(film.key);
    else showToast("A napi ajánlat most nem érhető el.");
  } },
  { label: "Saját lista", detail: "Mentett címek megnyitása", keywords: "saved lista", action: () => navigateToView("saved") },
  { label: "Értékeléseim", detail: "Saját értékelések megtekintése és törlése", keywords: "ertekeles review sajat velemeny", action: () => openMyReviewsDialog() },
  { label: "Előzmények", detail: "Legutóbb megnyitott címek", keywords: "history elozo", action: () => navigateToView("history") },
  { label: "Filmek", detail: "Összes film", keywords: "film movies", action: () => navigateToView("movies") },
  { label: "Sorozatok", detail: "Összes sorozat", keywords: "series sorozat tv", action: () => navigateToView("series") },
  { label: "Ízlés beállítása", detail: "Kedvenc műfajok az ajánlásokhoz", keywords: "izles taste kedvenc mufaj ajanlas", action: () => openSettingsDialog("taste") },
  { label: "Beállítások", detail: "Lejátszás, keresés és megjelenés", keywords: "settings beállítás", action: () => openSettingsDialog() },
  { label: "Adatok exportálása és importálása", detail: "Saját lista biztonsági mentése", keywords: "data backup export import adat mentes", action: () => openSettingsDialog("data") }
];

function renderCommandPalette(query = "") {
  const normalized = query.trim().toLocaleLowerCase("hu");
  const matches = paletteCommands.filter((command) =>
    `${command.label} ${command.detail} ${command.keywords}`.toLocaleLowerCase("hu").includes(normalized));
  commandPaletteList.innerHTML = matches.length
    ? matches.map((command, index) => `<button type="button" role="option" class="command-palette-item${index === 0 ? " is-active" : ""}" data-command-index="${paletteCommands.indexOf(command)}"><span>${escapeHtml(command.label)}<br><small>${escapeHtml(command.detail)}</small></span><small>↵</small></button>`).join("")
    : '<p class="form-error" style="display:block">Nincs ilyen művelet.</p>';
}

function openCommandPalette() {
  if (!commandPalette) return;
  renderCommandPalette();
  commandPaletteSearch.value = "";
  if (!commandPalette.open) commandPalette.showModal();
  commandPaletteSearch.focus();
}

commandPaletteSearch?.addEventListener("input", () => renderCommandPalette(commandPaletteSearch.value));
commandPaletteList?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-command-index]");
  if (!button) return;
  const command = paletteCommands[Number(button.dataset.commandIndex)];
  commandPalette.close();
  command.action();
});
commandPaletteSearch?.addEventListener("keydown", (event) => {
  const items = [...commandPaletteList.querySelectorAll("[data-command-index]")];
  if (!items.length) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    let index = items.findIndex((item) => item.classList.contains("is-active"));
    if (index < 0) index = event.key === "ArrowDown" ? -1 : 0;
    index = (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items.forEach((item, itemIndex) => item.classList.toggle("is-active", itemIndex === index));
    items[index].scrollIntoView({ block: "nearest" });
    return;
  }
  if (event.key !== "Enter") return;
  event.preventDefault();
  const active = items.find((item) => item.classList.contains("is-active")) || items[0];
  const command = paletteCommands[Number(active.dataset.commandIndex)];
  commandPalette.close();
  command.action();
});
document.addEventListener("pointerdown", (event) => {
  const button = event.target.closest(".button");
  if (!button) return;
  const rect = button.getBoundingClientRect();
  button.style.setProperty("--press-x", `${event.clientX - rect.left}px`);
  button.style.setProperty("--press-y", `${event.clientY - rect.top}px`);
});
document.querySelector("#refresh-admin").addEventListener("click", loadAdminPanel);
document.querySelector("#admin-user-search")?.addEventListener("input", renderAdminUsers);
document.querySelector("#admin-user-role-filter")?.addEventListener("change", renderAdminUsers);
document.querySelector("#admin-review-search")?.addEventListener("input", renderAdminReviews);
document.querySelector("#admin-review-rating-filter")?.addEventListener("change", renderAdminReviews);
document.querySelector("#admin-audit-search")?.addEventListener("input", renderAdminAudit);
document.querySelector("#admin-request-search")?.addEventListener("input", renderAdminRequests);
document.querySelector("#admin-request-status-filter")?.addEventListener("change", renderAdminRequests);
document.querySelector("#export-admin-users")?.addEventListener("click", () => {
  const csvCell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const rows = [
    ["Megjelenített név", "E-mail", "Szerepkör", "Kedvencek", "Folytatások", "Értékelések", "TV-k", "Aktív munkamenetek", "E-mail értesítések", "Regisztrált"],
    ...adminUsers.map((user) => [
      user.displayName || "",
      user.email,
      user.role,
      user.favoritesCount ?? 0,
      user.progressCount ?? 0,
      user.reviewsCount ?? 0,
      user.devicesCount ?? 0,
      user.activeSessions ?? 0,
      user.emailNotifications === false ? "kikapcsolva" : "bekapcsolva",
      Number.isNaN(new Date(user.createdAt).getTime()) ? "" : new Date(user.createdAt).toISOString()
    ])
  ];
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `moviex-users-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
});
document.querySelector("#refresh-requests").addEventListener("click", loadAdminRequests);
document.querySelector("#refresh-admin-catalog").addEventListener("click", loadAdminCatalogTitles);
document.querySelector("#admin-catalog-search").addEventListener("input", renderAdminCatalogTitles);
async function loadSiteEffectsAdmin() {
  const error = document.querySelector("#site-effects-error");
  const status = document.querySelector("#site-effects-status");
  if (error) error.hidden = true;
  if (status) status.textContent = "Betöltés…";
  try {
    const result = await requestApi("/admin/site-effects");
    const config = result.siteEffects || {};
    document.querySelector("#site-effects-enabled").checked = config.enabled === true;
    document.querySelector("#site-effects-auto-start").checked = config.autoStart !== false;
    document.querySelector("#site-effects-sound").checked = config.sound !== false;
    document.querySelector("#site-effects-user-disable").checked = config.allowUserDisable !== false;
    const ambientInput = document.querySelector("#site-effects-ambient");
    if (ambientInput) ambientInput.checked = config.ambient !== false;
    document.querySelector("#site-effects-type").value = config.effect || "christmas";
    document.querySelector("#site-effects-duration").value = String(config.durationSeconds || 12);
    if (status) status.textContent = "A beállítások betöltve.";
  } catch (loadError) {
    if (status) status.textContent = "";
    if (error) {
      error.textContent = loadError.message;
      error.hidden = false;
    }
  }
}

document.querySelector("#site-effects-preview")?.addEventListener("click", () => {
  const status = document.querySelector("#site-effects-status");
  if (typeof window.moviexSiteEffects?.preview !== "function") {
    if (status) status.textContent = "Az effekt előnézete most nem érhető el.";
    return;
  }
  window.moviexSiteEffects.preview({
    enabled: true,
    autoStart: true,
    sound: document.querySelector("#site-effects-sound").checked,
    allowUserDisable: document.querySelector("#site-effects-user-disable").checked,
    ambient: document.querySelector("#site-effects-ambient")?.checked !== false,
    effect: document.querySelector("#site-effects-type").value,
    durationSeconds: Number(document.querySelector("#site-effects-duration").value) || 12
  });
  if (status) status.textContent = "Előnézet elindítva, a beállítás még nincs mentve.";
});

document.querySelector("#site-effects-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector("button[type='submit']");
  const error = document.querySelector("#site-effects-error");
  const status = document.querySelector("#site-effects-status");
  submit.disabled = true;
  if (error) error.hidden = true;
  if (status) status.textContent = "Mentés…";
  try {
    const result = await requestApi("/admin/site-effects", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: document.querySelector("#site-effects-enabled").checked,
        autoStart: document.querySelector("#site-effects-auto-start").checked,
        sound: document.querySelector("#site-effects-sound").checked,
        allowUserDisable: document.querySelector("#site-effects-user-disable").checked,
        ambient: document.querySelector("#site-effects-ambient")?.checked !== false,
        effect: document.querySelector("#site-effects-type").value,
        durationSeconds: Number(document.querySelector("#site-effects-duration").value)
      })
    });
    if (status) status.textContent = result.siteEffects?.enabled
      ? "Az effekt mentve és bekapcsolva."
      : "Az effekt mentve és kikapcsolva.";
  } catch (saveError) {
    if (status) status.textContent = "";
    if (error) {
      error.textContent = saveError.message;
      error.hidden = false;
    }
  } finally {
    submit.disabled = false;
  }
});

function openAdminSection(section) {
  if (section === "sources") {
    void openSourceDirectory();
    return;
  }
  showAdminSection(section);
  if (section === "videos") void loadLocalVideoLibrary();
  if (section === "reviews") void loadAdminReviews();
  if (section === "requests") void loadAdminRequests();
  if (section === "email") void loadAdminEmail();
  if (section === "audit") void loadAdminAudit();
  if (section === "effects") void loadSiteEffectsAdmin();
  if (section === "mysql-backups") void loadMysqlBackups();
}

document.querySelectorAll(".admin-nav-item[data-admin-section]").forEach((button) => {
  button.addEventListener("click", () => openAdminSection(button.dataset.adminSection));
});
document.querySelectorAll("[data-admin-jump]").forEach((button) => {
  button.addEventListener("click", () => openAdminSection(button.dataset.adminJump));
});
document.querySelector("#refresh-admin-email")?.addEventListener("click", () => void loadAdminEmail());
document.querySelector("#refresh-admin-audit")?.addEventListener("click", () => void loadAdminAudit());
document.querySelector("#refresh-mysql-backups")?.addEventListener("click", () => void loadMysqlBackups());
document.querySelector("#mysql-backup-settings-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.currentTarget.querySelector("button[type='submit']");
  submit.disabled = true;
  try {
    await requestApi("/admin/mysql-backups/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: document.querySelector("#mysql-backup-enabled-input").checked,
        intervalSeconds: Number(document.querySelector("#mysql-backup-interval-input").value),
        retention: Number(document.querySelector("#mysql-backup-retention-input").value)
      })
    });
    showToast("A MySQL mentési beállítások elmentve.");
    await loadMysqlBackups();
  } catch (error) {
    showToast(`A mentési beállítások nem menthetők: ${error.message}`);
  } finally {
    submit.disabled = false;
  }
});
document.querySelector("#mysql-backup-create")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await requestApi("/admin/mysql-backups", { method: "POST" });
    showToast(`Mentés létrehozva: ${result.backup.name}`);
    await loadMysqlBackups();
  } catch (error) {
    showToast(`A mentés nem sikerült: ${error.message}`);
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#admin-email-test-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const to = document.querySelector("#admin-email-test-to").value.trim();
  const submit = document.querySelector("#admin-email-test-submit");
  setAccountStatus("#admin-email-test-error", "");
  setAccountStatus("#admin-email-test-status", "");
  submit.disabled = true;
  submit.textContent = "Küldés…";
  try {
    const result = await requestApi("/admin/email/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(to ? { to } : {})
    });
    setAccountStatus("#admin-email-test-status", result.message || "A teszt e-mail elküldve.");
    if (to) document.querySelector("#admin-email-test-to").value = "";
    showToast("Teszt e-mail elküldve.");
    await Promise.all([loadAdminEmail(), loadAdminAudit()]);
  } catch (error) {
    setAccountStatus("#admin-email-test-error", error.message, true);
  } finally {
    submit.disabled = false;
    submit.textContent = "Teszt e-mail küldése";
  }
});
document.querySelector("#admin-email-broadcast-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const subject = document.querySelector("#admin-email-broadcast-subject").value.trim();
  const message = document.querySelector("#admin-email-broadcast-message").value.trim();
  const audience = document.querySelector("#admin-email-broadcast-audience").value;
  const audienceLabels = { all: "minden kérő felhasználónak", users: "csak a felhasználóknak", admins: "csak az adminoknak" };
  setAccountStatus("#admin-email-broadcast-error", "");
  setAccountStatus("#admin-email-broadcast-status", "");
  if (!window.confirm(`Elküldöd „${subject}” tárggyal a hírlevelet ${audienceLabels[audience] || "a kiválasztottaknak"}?`)) return;
  const submit = document.querySelector("#admin-email-broadcast-submit");
  submit.disabled = true;
  submit.textContent = "Küldés folyamatban…";
  try {
    const result = await requestApi("/admin/email/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject, message, audience })
    });
    const skipped = result.skippedUnsubscribed
      ? ` ${result.skippedUnsubscribed} leiratkozott fiók kimaradt.` : "";
    setAccountStatus("#admin-email-broadcast-status", `${result.message}${skipped}`);
    form.reset();
    showToast(result.message || "A hírlevél elküldve.");
    await Promise.all([loadAdminEmail(), loadAdminAudit()]);
  } catch (error) {
    setAccountStatus("#admin-email-broadcast-error", error.message, true);
  } finally {
    submit.disabled = false;
    submit.textContent = "Hírlevél elküldése";
  }
});
document.querySelector("#local-video-upload-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const file = document.querySelector("#local-video-file").files[0];
  if (!file) return localVideoStatus("Válassz egy videófájlt.");
  if (file.size < 1 || file.size > localVideoMaxBytes) {
    return localVideoStatus(`A fájl nem lehet üres, és legfeljebb ${(localVideoMaxBytes / 1024 ** 3).toFixed(1)} GB lehet.`);
  }
  const button = document.querySelector("#local-video-upload-submit");
  const progress = document.querySelector("#local-video-progress");
  button.disabled = true;
  progress.value = 0;
  progress.hidden = false;
  localVideoStatus("Feltöltés indítása…");
  try {
    await uploadLocalVideo(file);
    form.reset();
    localVideoStatus("A videó feltöltése kész; a lejátszólink megosztható.");
    await loadLocalVideoLibrary();
  } catch (error) {
    localVideoStatus(`A feltöltés nem sikerült: ${error.message}`);
    console.error("Saját videó feltöltése sikertelen:", error);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#local-video-refresh").addEventListener("click", () => loadLocalVideoLibrary());
document.querySelector("#local-video-scan").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const scan = await requestApi("/admin/local-videos/scan", { method: "POST" });
    renderLocalVideoScan(scan);
    localVideoStatus("A filmmappa beolvasása elkészült. A nemrég módosított fájlokat a következő ellenőrzés dolgozza fel.");
    await loadLocalVideoLibrary();
  } catch (error) {
    localVideoStatus(`A filmmappa beolvasása nem sikerült: ${error.message}`);
    console.error("Filmmappa beolvasása sikertelen:", error);
  } finally {
    button.disabled = false;
  }
});
setInterval(async () => {
  if (!adminDialog.open || currentUser?.role !== "admin" || document.hidden ||
      document.querySelector('[data-admin-panel="videos"]').hidden) return;
  try {
    const scan = await requestApi("/admin/local-videos/scan");
    renderLocalVideoScan(scan);
    if (localVideoScanVersion !== null && scan.version !== localVideoScanVersion &&
        !document.querySelector("#local-video-list").contains(document.activeElement)) {
      await loadLocalVideoLibrary();
    }
  } catch (error) {
    localVideoStatus(`A filmmappa állapota nem érhető el: ${error.message}`);
    console.error("Filmmappa állapotának lekérése sikertelen:", error);
  }
}, 10000);
document.querySelector("#local-video-search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  localVideoQuery = document.querySelector("#local-video-search").value.trim();
  localVideoSort = document.querySelector("#local-video-sort").value;
  void loadLocalVideoLibrary();
});
document.querySelector("#local-video-more").addEventListener("click", () => loadLocalVideoLibrary(false));
document.querySelector("#local-video-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-copy-local-video], [data-attach-local-video], [data-delete-local-video]");
  if (!button) return;
  const id = button.dataset.copyLocalVideo || button.dataset.attachLocalVideo || button.dataset.deleteLocalVideo;
  button.disabled = true;
  try {
    if (button.dataset.copyLocalVideo) {
      await navigator.clipboard.writeText(new URL(`/player?v=${encodeURIComponent(id)}`, window.location.origin).href);
      localVideoStatus("A lejátszólinket kimásoltad; a megtekintéshez bejelentkezés szükséges.");
    } else if (button.dataset.attachLocalVideo) {
      await attachLocalVideoToTitle(id);
      const refreshed = await loadAdminVideoLinks();
      localVideoStatus(refreshed
        ? "A videót hozzáadtad a kiválasztott adatlaphoz."
        : "A videót hozzáadtad, de a forráslista frissítése nem sikerült.");
    } else {
      if (!window.confirm("Biztosan végleg törlöd ezt a videófájlt?")) return;
      const result = await requestApi(`/admin/local-videos/${encodeURIComponent(id)}`, { method: "DELETE" });
      localVideoStatus(result.cleanupPending
        ? "A videó törölve, de egy ideiglenes fájl a szerveren maradt; ellenőrizd a szervernaplót."
        : result.fileMissing ? "A fájl már hiányzott; a nyilvántartása törölve." : "A videófájl törölve.");
      await loadLocalVideoLibrary();
    }
  } catch (error) {
    localVideoStatus(`A művelet nem sikerült: ${error.message}`);
    console.error("Saját videó művelet sikertelen:", error);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#refresh-source-directory").addEventListener("click", loadSourceDirectory);
document.querySelector("#load-more-source-directory").addEventListener("click", (event) => {
  event.currentTarget.disabled = true;
  event.currentTarget.textContent = "Betöltés…";
  void loadSourceDirectory(false);
});
document.querySelector("#normalize-all-sources").addEventListener("click", async () => {
  const button = document.querySelector("#normalize-all-sources");
  const error = document.querySelector("#source-directory-error");
  error.hidden = true;
  button.disabled = true;
  try {
    const result = await requestApi("/admin/source-directory/normalize", { method: "POST" });
    showToast(`${result.normalized} forrás átalakítva${result.skipped ? `, ${result.skipped} kihagyva` : ""}.`);
    await loadSourceDirectory();
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#source-directory-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-save-source-directory]");
  if (!button) return;
  const row = button.closest(".source-directory-row");
  const id = button.dataset.saveSourceDirectory;
  button.disabled = true;
  try {
    await requestApi(`/admin/video-links/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: row.querySelector("[data-source-directory-url]").value.trim(),
        label: row.querySelector("[data-source-directory-label]").value.trim() || inferVideoSourceLabel(row.querySelector("[data-source-directory-url]").value),
        adblockMode: row.querySelector("[data-source-directory-adblock]").value
      })
    });
    showToast("A forrás mentve.");
    await loadSourceDirectory();
  } catch (requestError) {
    button.disabled = false;
    document.querySelector("#source-directory-error").textContent = requestError.message;
    document.querySelector("#source-directory-error").hidden = false;
  }
});
document.querySelector("#bulk-source-title").addEventListener("change", async (event) => {
  const film = adminCatalogTitles.find((item) => item.key === event.currentTarget.value);
  await populateBulkSourceTvFields(film);
});
document.querySelector("#bulk-source-season").addEventListener("change", async (event) => {
  const film = adminCatalogTitles.find((item) => item.key === document.querySelector("#bulk-source-title").value);
  await populateBulkSourceEpisodes(film, Number(event.currentTarget.value));
});
document.querySelector("#bulk-source-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const key = document.querySelector("#bulk-source-title").value;
  const film = adminCatalogTitles.find((item) => item.key === key);
  if (!film) {
    showToast("Válassz ki egy címhez tartozó adatlapot.");
    return;
  }
  const lines = document.querySelector("#bulk-source-lines").value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return;
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  submit.disabled = true;
  let added = 0;
  let failed = 0;
  for (const line of lines) {
    const [urlValue, labelValue, modeValue] = line.split("|").map((value) => value.trim());
    const adblockMode = ["on", "off", "auto"].includes(modeValue) ? modeValue : "auto";
    try {
      await requestApi("/admin/video-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaType: film.mediaType,
          tmdbId: film.tmdbId,
          title: film.title,
          ...(film.mediaType === "tv" ? {
            seasonNumber: Number(document.querySelector("#bulk-source-season").value),
            episodeNumber: Number(document.querySelector("#bulk-source-episode").value)
          } : {}),
          label: labelValue || inferVideoSourceLabel(urlValue),
          adblockMode,
          url: urlValue
        })
      });
      added++;
    } catch {
      failed++;
    }
  }
  submit.disabled = false;
  showToast(`${added} forrás hozzáadva${failed ? `, ${failed} hibás vagy duplikált` : ""}.`);
  if (added) {
    document.querySelector("#bulk-source-lines").value = "";
    await loadSourceDirectory();
  }
});
document.querySelector("#catalog-merge-target").addEventListener("change", updateCatalogMergeAvailability);
document.querySelector("#catalog-merge-source").addEventListener("change", () => {
  renderCatalogMergeOptions();
  renderCatalogMergeSearchResults();
});
document.querySelector("#catalog-merge-auto").addEventListener("click", autoMergeCatalogDuplicates);
document.querySelector("#catalog-merge-cancel").addEventListener("click", async () => {
  const button = document.querySelector("#catalog-merge-cancel");
  button.disabled = true;
  try {
    await requestApi("/admin/catalog/merge/auto/cancel", { method: "POST" });
    await refreshCatalogMergeJob();
  } catch (error) {
    const status = document.querySelector("#catalog-merge-auto-status");
    status.hidden = false;
    status.textContent = `A megszakítás nem sikerült: ${error.message}`;
    console.error("[Automatikus összevonás] Megszakítás sikertelen:", error);
    button.disabled = false;
  }
});
document.querySelector("#catalog-merge-search-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = document.querySelector("#catalog-merge-search-status");
  const button = document.querySelector("#catalog-merge-search-submit");
  const source = adminCatalogTitles.find((film) =>
    film.key === document.querySelector("#catalog-merge-source").value);
  const query = document.querySelector("#catalog-merge-search-query").value.trim();
  if (!source) {
    status.textContent = "Előbb válaszd ki a beolvasztandó film- vagy sorozatadatlapot.";
    status.hidden = false;
    return;
  }
  if (query.length < 2) {
    status.textContent = "Legalább két karaktert adj meg a kereséshez.";
    status.hidden = false;
    return;
  }
  button.disabled = true;
  status.textContent = "Keresés a képes TMDB-adatlapok között…";
  status.hidden = false;
  try {
    const result = await requestApi(`/search?query=${encodeURIComponent(query)}`);
    catalogMergeSearchResults = result.results.filter((film) =>
      (film.mediaType === source.mediaType ||
        (source.isCustom === true && source.mediaType === "movie" && film.mediaType === "tv")) &&
      (film.posterPath || film.backdropPath));
    renderCatalogMergeOptions();
    renderCatalogMergeSearchResults();
    status.textContent = catalogMergeSearchResults.length
      ? `${catalogMergeSearchResults.length} képes találat. Válassz közülük megmaradó adatlapot.`
      : "Nem található képes adatlap ehhez a filmhez vagy sorozathoz.";
  } catch (error) {
    catalogMergeSearchResults = [];
    renderCatalogMergeOptions();
    renderCatalogMergeSearchResults();
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    status.hidden = false;
  }
});
document.querySelector("#catalog-merge-search-results").addEventListener("click", (event) => {
  const button = event.target.closest("[data-catalog-merge-search-title]");
  if (!button) return;
  const film = catalogMergeSearchResults.find((item) =>
    item.key === button.dataset.catalogMergeSearchTitle);
  if (!film) return;
  const target = document.querySelector("#catalog-merge-target");
  if ([...target.options].some((option) => option.value === film.key)) {
    target.value = film.key;
    updateCatalogMergeAvailability();
    const status = document.querySelector("#catalog-merge-search-status");
    status.textContent = `Kiválasztva: ${film.title}`;
    status.hidden = false;
  }
});
document.querySelector("#catalog-merge-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = document.querySelector("#catalog-merge-status");
  const submit = document.querySelector("#catalog-merge-submit");
  const target = getCatalogMergeTarget(document.querySelector("#catalog-merge-target").value);
  const source = adminCatalogTitles.find((film) =>
    film.key === document.querySelector("#catalog-merge-source").value);
  const crossTypeSeriesMerge = source?.isCustom === true &&
    source.mediaType === "movie" && target?.mediaType === "tv";
  if (!target || !source || target.key === source.key ||
      (target.mediaType !== source.mediaType && !crossTypeSeriesMerge)) {
    status.textContent = "Válassz két különböző, összevonható adatlapot.";
    status.hidden = false;
    return;
  }
  let episode = crossTypeSeriesMerge ? parseMergeEpisodeTitle(source.title) : null;
  let episodeTitle = "";
  if (crossTypeSeriesMerge && !episode) {
    const namedEpisode = parseMergeSeriesEpisodeTitle(source.title);
    if (namedEpisode) {
      try {
        episode = await findMergeEpisodeCoordinates(target, namedEpisode, new Map());
      } catch (error) {
        status.textContent = `Az epizód ellenőrzése sikertelen: ${error.message}`;
        status.hidden = false;
        return;
      }
      if (!episode) {
        status.textContent = "A sorozat megtalálható, de az epizód címe vagy száma nem egyezik egyértelműen.";
        status.hidden = false;
        return;
      }
      episodeTitle = namedEpisode.episodeTitle;
    }
  }
  if (!window.confirm(
    `A „${source.title}” adatlap beolvad a „${target.title}” adatlapba. ` +
    (episode
      ? `A videó a ${episode.seasonNumber}. évad ${episode.episodeNumber}. részhez kerül. `
      : crossTypeSeriesMerge
        ? "A videó a sorozat adatlapjához kerül epizódszám nélkül. "
        : "") +
    "A képes adatlap marad meg, a másik adatlap törlődik. Folytatod?"
  )) return;

  status.hidden = true;
  submit.disabled = true;
  try {
    const result = await requestApi("/admin/catalog/merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaType: target.mediaType,
        sourceMediaType: source.mediaType,
        targetMediaType: target.mediaType,
        targetTmdbId: target.tmdbId,
        sourceTmdbId: source.tmdbId,
        seasonNumber: episode?.seasonNumber,
        episodeNumber: episode?.episodeNumber,
        episodeTitle: episodeTitle || undefined
      })
    });
    const sourceKey = source.key;
    const targetKey = target.key;
    const selectedKey = selectedMediaTitle?.key;
    const mergedTitle = result.title;
    adminCatalogTitles = adminCatalogTitles
      .filter((film) => film.key !== sourceKey)
      .map((film) => film.key === targetKey ? mergedTitle : film);
    if (!adminCatalogTitles.some((film) => film.key === targetKey)) {
      adminCatalogTitles.unshift(mergedTitle);
    }
    catalogMergeSearchResults = catalogMergeSearchResults
      .filter((film) => film.key !== sourceKey && film.key !== targetKey);
    filmIndex.delete(sourceKey);
    filmIndex.set(targetKey, mergedTitle);
    for (const listName of ["added", "movies", "series", "trending"]) {
      homeData[listName] = homeData[listName]
        .filter((film) => film.key !== sourceKey)
        .map((film) => film.key === targetKey ? mergedTitle : film);
    }
    historyItems = historyItems.map((item) => item.key === sourceKey ? {
      ...item,
      key: targetKey,
      tmdbId: mergedTitle.tmdbId,
      mediaType: mergedTitle.mediaType,
      title: mergedTitle.title,
      posterPath: mergedTitle.posterPath || item.posterPath,
      backdropPath: mergedTitle.backdropPath || item.backdropPath
    } : item);
    const historyKeys = new Set();
    historyItems = historyItems.filter((item) => {
      if (historyKeys.has(item.key)) return false;
      historyKeys.add(item.key);
      return true;
    });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(historyItems));
    if (detailsFilm?.key === sourceKey) detailsFilm = mergedTitle;
    if (watchFilm?.key === sourceKey) watchFilm = mergedTitle;

    await loadAdminCatalogTitles();
    if (currentUser) await loadPersonalState();
    render();
    if (selectedKey === sourceKey || selectedKey === targetKey) {
      const refreshedTitle = adminCatalogTitles.find((film) => film.key === targetKey);
      if (refreshedTitle) await selectAdminCatalogTitle(refreshedTitle);
    }
    const counts = result.counts;
    status.textContent =
      `Sikeres összevonás. Áthelyezett linkek: ${counts.linksMoved}; ` +
      `duplikált linkek: ${counts.duplicateLinksRemoved}; listabejegyzések: ${counts.favoritesMerged}; ` +
      `megtekintési állapotok: ${counts.watchProgressMerged}; megjelölt epizódok: ${counts.watchedEpisodesMerged}.`;
    status.hidden = false;
  } catch (error) {
    status.textContent = error.message;
    status.hidden = false;
  } finally {
    submit.disabled = false;
    updateCatalogMergeAvailability();
  }
});
document.querySelector("#admin-catalog-list").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-admin-catalog-title]");
  if (!button) return;
  const film = adminCatalogTitles.find((item) => item.key === button.dataset.adminCatalogTitle);
  if (film) await selectAdminCatalogTitle(film);
});
document.querySelector("#create-custom-catalog").addEventListener("click", startCustomCatalogTitle);
document.querySelector("#catalog-record-type").addEventListener("change", (event) => {
  if (!creatingCustomTitle) return;
  document.querySelector("#catalog-record-episodes-field").hidden =
    event.currentTarget.value !== "tv";
});
document.querySelector("#catalog-record-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedMediaTitle) return;
  const saveButton = document.querySelector("#catalog-record-save");
  saveButton.disabled = true;
  try {
    const mediaType = creatingCustomTitle
      ? document.querySelector("#catalog-record-type").value
      : selectedMediaTitle.mediaType;
    const isCustom = creatingCustomTitle || selectedMediaTitle.isCustom;
    const seasons = mediaType !== "tv" ? []
      : isCustom
        ? customEpisodesFromText(document.querySelector("#catalog-record-episodes").value)
        : selectedMediaTitle.seasons || [];
    const previous = selectedMediaTitle;
    const genres = [...new Set(document.querySelector("#catalog-record-genres").value
      .split(",").map((item) => item.trim()).filter(Boolean))];
    if (genres.length > 12 || genres.some((item) => item.length > 60)) {
      throw new Error("Legfeljebb 12, egyenként legfeljebb 60 karakteres műfaj adható meg.");
    }
    const posterUrl = validateCatalogImageUrl(
      document.querySelector("#catalog-record-poster").value.trim(), "Poszter"
    );
    const backdropUrl = validateCatalogImageUrl(
      document.querySelector("#catalog-record-backdrop").value.trim(), "Háttérkép"
    );
    const film = {
      ...previous,
      key: previous.key || "",
      tmdbId: creatingCustomTitle ? null : previous.tmdbId,
      mediaType,
      type: mediaType === "tv" ? "Sorozat" : "Film",
      title: document.querySelector("#catalog-record-title").value.trim(),
      year: document.querySelector("#catalog-record-year").value.trim(),
      genres,
      rating: document.querySelector("#catalog-record-rating").value.trim() || "—",
      description: document.querySelector("#catalog-record-description").value.trim(),
      posterPath: posterUrl ||
        (previous.posterPath?.startsWith("/") ? previous.posterPath : ""),
      backdropPath: backdropUrl ||
        (previous.backdropPath?.startsWith("/") ? previous.backdropPath : ""),
      seasons,
      isCustom
    };
    const savedTitle = await saveCatalogTitle(film, creatingCustomTitle);
    creatingCustomTitle = false;
    await loadAdminCatalogTitles();
    await selectAdminCatalogTitle(savedTitle);
    showToast("Az adatlap módosításai elmentve.");
  } catch (error) {
    showMediaManagerError(error.message);
  } finally {
    saveButton.disabled = false;
  }
});
document.querySelector("#request-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = document.querySelector("#request-error");
  const submit = document.querySelector("#request-submit");
  error.hidden = true;
  submit.disabled = true;
  try {
    await requestApi("/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: document.querySelector("#request-title").value.trim(),
        mediaType: document.querySelector("#request-media-type").value,
        note: document.querySelector("#request-note").value.trim()
      })
    });
    form.reset();
    await loadUserRequests();
    showToast("A kérésed bekerült a feldolgozási sorba.");
  } catch (requestError) {
    error.textContent = requestError.message;
    error.hidden = false;
  } finally {
    submit.disabled = false;
  }
});
document.querySelector("#admin-request-list").addEventListener("change", async (event) => {
  const select = event.target.closest("[data-request-status]");
  if (!select) return;
  const previousStatus = select.dataset.currentStatus;
  select.disabled = true;
  try {
    await requestApi(`/admin/requests/${encodeURIComponent(select.dataset.requestStatus)}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: select.value })
    });
    const updated = adminRequests.find((item) => String(item.id) === String(select.dataset.requestStatus));
    if (updated) updated.status = select.value;
    renderAdminRequests();
    showToast("A kérés állapota frissült.");
  } catch (error) {
    select.value = previousStatus;
    select.disabled = false;
    const requestError = document.querySelector("#admin-request-error");
    requestError.textContent = error.message;
    requestError.hidden = false;
  }
});
function setListBackupStatus(message, isError = false) {
  const status = document.querySelector("#list-backup-status");
  if (!status) return;
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle("is-error", Boolean(isError));
}

function exportSavedList() {
  if (!window.moviexListBackup) {
    setListBackupStatus("Az exportáló modul nem érhető el.", true);
    return;
  }
  const payload = window.moviexListBackup.buildExport([...saved.values()]);
  if (!payload.items.length) {
    setListBackupStatus("A saját lista jelenleg üres, nincs mit exportálni.", true);
    showToast("A saját lista üres.");
    return;
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `moviex-sajat-lista-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const message = `${payload.items.length} cím exportálva.`;
  setListBackupStatus(message);
  showToast(message);
}

async function importSavedListFile(file) {
  if (!window.moviexListBackup) {
    setListBackupStatus("Az importáló modul nem érhető el.", true);
    return;
  }
  try {
    const text = await file.text();
    const items = window.moviexListBackup.parseImport(text);
    let imported = 0;
    let failed = 0;
    if (currentUser) {
      for (let index = 0; index < items.length; index += 8) {
        const batch = items.slice(index, index + 8);
        const results = await Promise.allSettled(batch.map(async (item) => {
          const result = await requestApi("/favorites", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              tmdbId: item.tmdbId,
              mediaType: item.mediaType,
              record: item
            })
          });
          return result.favorite || item;
        }));
        results.forEach((result, batchIndex) => {
          if (result.status === "fulfilled") {
            saved.set(batch[batchIndex].key, result.value);
            imported++;
          } else {
            failed++;
          }
        });
      }
    } else {
      for (const item of items) {
        saved.set(item.key, item);
        guestSaved.set(item.key, item);
        imported++;
      }
    }
    saveList();
    render();
    const message = `${imported} cím importálva${failed ? `, ${failed} nem sikerült` : ""}.`;
    setListBackupStatus(message, failed > 0);
    showToast(failed
      ? `${imported} cím importálva, ${failed} sikertelen.`
      : `${imported} cím importálva a saját listába.`);
  } catch (error) {
    setListBackupStatus(error.message, true);
    showToast(`Az importálás nem sikerült: ${error.message}`);
  }
}

document.querySelector("#export-saved-list")?.addEventListener("click", exportSavedList);
document.querySelector("#import-saved-list-button")?.addEventListener("click", () => {
  document.querySelector("#import-saved-list")?.click();
});
document.querySelector("#import-saved-list")?.addEventListener("change", (event) => {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = "";
  if (file) void importSavedListFile(file);
});

document.querySelector("#review-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const film = detailsFilm;
  if (!film) return;
  const errorElement = document.querySelector("#review-error");
  errorElement.hidden = true;
  if (!currentUser) {
    document.querySelector("#review-login-note").hidden = false;
    return;
  }
  const rating = Number(document.querySelector("#review-rating").value);
  const comment = document.querySelector("#review-comment").value.trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
    errorElement.textContent = "Válassz 1 és 10 közötti pontszámot.";
    errorElement.hidden = false;
    return;
  }
  const submit = document.querySelector("#review-submit");
  submit.disabled = true;
  try {
    await requestApi(
      `/reviews/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, comment, title: film.title, record: film })
      }
    );
    const refreshed = await requestApi(
      `/reviews/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`
    );
    if (detailsFilm && detailsFilm.key === film.key) renderTitleReviews(film, refreshed);
    showToast("Az értékelés mentve.");
  } catch (error) {
    if (detailsFilm && detailsFilm.key === film.key) {
      errorElement.textContent = error.message;
      errorElement.hidden = false;
    }
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#review-delete")?.addEventListener("click", async () => {
  const film = detailsFilm;
  if (!film || !currentUser) return;
  if (!window.confirm("Biztosan törlöd az értékelésedet?")) return;
  const deleteButton = document.querySelector("#review-delete");
  deleteButton.disabled = true;
  try {
    await requestApi(
      `/reviews/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`,
      { method: "DELETE" }
    );
    const refreshed = await requestApi(
      `/reviews/${encodeURIComponent(film.mediaType)}/${encodeURIComponent(film.tmdbId)}`
    );
    if (detailsFilm && detailsFilm.key === film.key) renderTitleReviews(film, refreshed);
    const errorElement = document.querySelector("#review-error");
    errorElement.hidden = true;
    showToast("Az értékelés törölve.");
  } catch (error) {
    const errorElement = document.querySelector("#review-error");
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  } finally {
    deleteButton.disabled = false;
  }
});

document.querySelector("#review-login-button")?.addEventListener("click", () => openAuthDialog("login"));
document.querySelector("#close-shared-list-dialog")?.addEventListener("click", () => {
  document.querySelector("#shared-list-dialog").close();
});

document.querySelectorAll("[data-setting]").forEach((input) => {
  input.addEventListener("change", () => {
    settings[input.dataset.setting] = input.checked;
    saveSettings();
    if (input.dataset.setting === "searchAsYouType") {
      document.querySelector("#empty-state h2").textContent = "Most nincs találat";
      document.querySelector("#empty-state p").textContent = "Próbálj másik címet, műfajt vagy hangulatot keresni.";
      if (query && settings.searchAsYouType) searchTitles(query, ++searchSequence);
      else if (query) {
        searchResults = null;
        loading = false;
        document.querySelector("#empty-state h2").textContent = "Keresés indításához nyomj Entert";
        document.querySelector("#empty-state p").textContent = "Írd be a keresőkifejezést, majd nyomj Entert.";
        render();
      }
    }
  });
});
async function resumeAfterLogin(action) {
  if (action?.type === "movie") {
    await openDetails(action.key);
  } else if (action?.type === "episode") {
    await openWatchView(action.film, action.seasonNumber, action.episodeNumber);
  } else if (dialog.open && detailsFilm) {
    await openDetails(detailsFilm.key);
  }
}

document.querySelector("#auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = document.querySelector("#auth-email").value.trim();
  const password = document.querySelector("#auth-password").value;
  const errorElement = document.querySelector("#auth-error");
  const submitButton = document.querySelector("#auth-submit");
  errorElement.hidden = true;

  if (authMode === "register" && password !== document.querySelector("#auth-confirm-password").value) {
    errorElement.textContent = "A két jelszó nem egyezik.";
    errorElement.hidden = false;
    return;
  }

  submitButton.disabled = true;
  try {
    let turnstileToken = "";
    if (typeof window.getMovieXTurnstileToken === "function") {
      turnstileToken = await window.getMovieXTurnstileToken("auth");
    }
    const result = await requestApi(`/auth/${authMode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, turnstileToken })
    });
    currentUser = result.user;
    const action = pendingPlaybackAction;
    pendingPlaybackAction = null;
    document.querySelector("#auth-dialog").close();
    document.querySelector("#auth-form").reset();
    updateAccountUi();
    await loadPersonalState();
    render();
    await resumeAfterLogin(action);
    showToast("Sikeres belépés.");
    if (tvPairRequestedAfterLogin) {
      tvPairRequestedAfterLogin = false;
      openDevicePairDialog("computer");
    }
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
});
document.querySelector("#auth-forgot").addEventListener("click", () => openAuthDialog("reset"));
document.querySelector("#auth-tv-pair").addEventListener("click", () => {
  if (currentUser) {
    document.querySelector("#auth-dialog").close();
    openDevicePairDialog("computer");
    return;
  }
  tvPairRequestedAfterLogin = true;
  showToast("Előbb jelentkezz be, majd beírhatod a TV kódját.");
});
document.querySelector("#auth-support").addEventListener("click", () => {
  const launcher = document.querySelector("#moviex-support-launcher");
  if (launcher) launcher.click();
});
document.querySelector("#auth-passkey").addEventListener("click", async () => {
  const errorElement = document.querySelector("#auth-error");
  const submitButton = document.querySelector("#auth-passkey");
  submitButton.disabled = true;
  try {
    if (!window.MovieXPasskey?.isSupported) throw new Error("Ez a böngésző nem támogatja a passkey bejelentkezést.");
    const result = await requestApi("/auth/passkey/login-options", { method: "POST" });
    const credential = await window.MovieXPasskey.authenticate(result.options);
    const login = await requestApi("/auth/passkey/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId: result.challengeId, credential })
    });
    currentUser = login.user;
    const action = pendingPlaybackAction;
    pendingPlaybackAction = null;
    document.querySelector("#auth-dialog").close();
    updateAccountUi();
    await loadPersonalState();
    await resumeAfterLogin(action);
    showToast("Passkeyvel beléptél.");
  } catch (error) {
    errorElement.hidden = false;
    errorElement.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});
document.querySelector("#password-reset-request-back").addEventListener("click", () => openAuthDialog("login"));
document.querySelector("#password-reset-request-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = document.querySelector("#password-reset-email").value.trim();
  const errorElement = document.querySelector("#password-reset-request-error");
  const successElement = document.querySelector("#password-reset-request-success");
  const submitButton = document.querySelector("#password-reset-request-submit");
  errorElement.hidden = true;
  successElement.hidden = true;
  submitButton.disabled = true;
  try {
    let turnstileToken = "";
    if (typeof window.getMovieXTurnstileToken === "function") {
      turnstileToken = await window.getMovieXTurnstileToken("password-reset-request");
    }
    const result = await requestApi("/auth/password-reset/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, turnstileToken })
    });
    successElement.textContent = result.message;
    successElement.hidden = false;
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
});
document.querySelector("#password-reset-confirm-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = document.querySelector("#password-reset-password").value;
  const confirmation = document.querySelector("#password-reset-password-confirm").value;
  const errorElement = document.querySelector("#password-reset-confirm-error");
  const successElement = document.querySelector("#password-reset-confirm-success");
  const submitButton = document.querySelector("#password-reset-confirm-submit");
  errorElement.hidden = true;
  successElement.hidden = true;
  if (password !== confirmation) {
    errorElement.textContent = "A két jelszó nem egyezik.";
    errorElement.hidden = false;
    return;
  }
  submitButton.disabled = true;
  try {
    let turnstileToken = "";
    if (typeof window.getMovieXTurnstileToken === "function") {
      turnstileToken = await window.getMovieXTurnstileToken("password-reset-confirm");
    }
    const result = await requestApi("/auth/password-reset/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: document.querySelector("#password-reset-token").value,
        password,
        turnstileToken
      })
    });
    successElement.textContent = result.message;
    successElement.hidden = false;
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
});
document.querySelector("#admin-user-rows").addEventListener("change", async (event) => {
  const select = event.target.closest("[data-user-role]");
  if (!select) return;
  try {
    await requestApi(`/admin/users/${encodeURIComponent(select.dataset.userRole)}/role`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: select.value })
    });
    await loadAdminPanel();
    showToast("A jogosultság frissült.");
  } catch (error) {
    await loadAdminPanel();
    const adminError = document.querySelector("#admin-error");
    adminError.textContent = error.message;
    adminError.hidden = false;
  }
});
document.querySelector("#admin-user-rows").addEventListener("click", async (event) => {
  const resetButton = event.target.closest("[data-admin-user-reset]");
  const logoutButton = event.target.closest("[data-admin-user-logout]");
  const deleteButton = event.target.closest("[data-admin-user-delete]");
  const adminError = document.querySelector("#admin-error");
  adminError.hidden = true;
  if (resetButton) {
    const user = adminUsers.find((item) => Number(item.id) === Number(resetButton.dataset.adminUserReset));
    if (!user) return;
    if (!window.confirm(`Elküldöd ${user.email} címére a jelszó-visszaállító e-mailt?`)) return;
    resetButton.disabled = true;
    try {
      const result = await requestApi(`/admin/users/${encodeURIComponent(user.id)}/send-password-reset`, { method: "POST" });
      showToast(result.message || "A visszaállító e-mail elküldve.");
      await Promise.all([loadAdminAudit(), loadAdminEmail()]);
    } catch (error) {
      adminError.textContent = error.message;
      adminError.hidden = false;
    } finally {
      resetButton.disabled = false;
    }
    return;
  }
  if (logoutButton) {
    const user = adminUsers.find((item) => Number(item.id) === Number(logoutButton.dataset.adminUserLogout));
    if (!user) return;
    if (!window.confirm(`Kilépteted ${user.email} összes munkamenetét?`)) return;
    logoutButton.disabled = true;
    try {
      const result = await requestApi(`/admin/users/${encodeURIComponent(user.id)}/logout`, { method: "POST" });
      showToast(result.revoked ? `${result.revoked} munkamenet lezárva.` : "Nem volt aktív munkamenet.");
      await loadAdminPanel();
    } catch (error) {
      adminError.textContent = error.message;
      adminError.hidden = false;
      logoutButton.disabled = false;
    }
    return;
  }
  if (deleteButton) {
    const user = adminUsers.find((item) => Number(item.id) === Number(deleteButton.dataset.adminUserDelete));
    if (!user) return;
    if (!window.confirm(`Biztosan törlöd ${user.email} fiókját? Ez véglegesen törli a listáját, előzményeit és értékeléseit is.`)) return;
    deleteButton.disabled = true;
    try {
      await requestApi(`/admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE" });
      showToast("A fiók törölve.");
      await loadAdminPanel();
    } catch (error) {
      adminError.textContent = error.message;
      adminError.hidden = false;
      deleteButton.disabled = false;
    }
  }
});
document.querySelector("#refresh-admin-reviews")?.addEventListener("click", () => void loadAdminReviews());
document.querySelector("#admin-review-list")?.addEventListener("click", async (event) => {
  const openButton = event.target.closest("[data-admin-review-open]");
  if (openButton) {
    const key = openButton.dataset.adminReviewOpen;
    if (!filmIndex.has(key) && !saved.has(key)) {
      showToast("A cím adatlapja jelenleg nincs betöltve a katalógusban.");
      return;
    }
    if (adminDialog?.open) adminDialog.close();
    openDetails(key);
    return;
  }
  const button = event.target.closest("[data-admin-review-delete]");
  if (!button) return;
  const [userId, mediaType, tmdbId] = button.dataset.adminReviewDelete.split(":");
  if (!window.confirm("Biztosan törlöd ezt a közösségi értékelést?")) return;
  const errorElement = document.querySelector("#admin-review-error");
  errorElement.hidden = true;
  button.disabled = true;
  try {
    await requestApi(
      `/admin/reviews/${encodeURIComponent(userId)}/${encodeURIComponent(mediaType)}/${encodeURIComponent(tmdbId)}`,
      { method: "DELETE" }
    );
    showToast("Az értékelés törölve.");
    await Promise.all([loadAdminReviews(), loadAdminAudit()]);
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
    button.disabled = false;
  }
});
document.querySelector("#catalog-bulk-import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitButton = document.querySelector("#catalog-bulk-import-submit");
  const resultElement = document.querySelector("#catalog-bulk-import-result");
  const urls = document.querySelector("#catalog-bulk-import-urls").value
    .split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  resultElement.hidden = true;
  resultElement.classList.remove("has-errors");
  if (!urls.length) {
    resultElement.textContent = "Adj meg legalább egy adatlaplinket.";
    resultElement.classList.add("has-errors");
    resultElement.hidden = false;
    return;
  }
  if (urls.length > 50) {
    resultElement.textContent = "Egy alkalommal legfeljebb 50 adatlaplink tölthető be.";
    resultElement.classList.add("has-errors");
    resultElement.hidden = false;
    return;
  }
  submitButton.disabled = true;
  try {
    const results = await importCatalogUrls(urls);
    const summary = `${results.saved.length} adatlap elmentve. ${results.failed.length} sikertelen.`;
    resultElement.textContent = [summary, ...results.failed].join("\n");
    resultElement.classList.toggle("has-errors", results.failed.length > 0);
    resultElement.hidden = false;
    if (results.saved.length) showToast(summary);
  } finally {
    submitButton.disabled = false;
  }
});
document.querySelector("#videa-channel-url").addEventListener("input", (event) => {
  const form = document.querySelector("#videa-import-form");
  form.dataset.channelUrl = event.currentTarget.value.trim();
  form.dataset.nextPage = "1";
  document.querySelector("#videa-import-submit").textContent = "Csatorna importálása";
});
document.querySelector("#videa-import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const channelUrl = document.querySelector("#videa-channel-url").value.trim();
  const submitButton = document.querySelector("#videa-import-submit");
  const resultElement = document.querySelector("#videa-import-result");
  if (form.dataset.channelUrl !== channelUrl) {
    form.dataset.channelUrl = channelUrl;
    form.dataset.nextPage = "1";
  }
  resultElement.hidden = true;
  resultElement.classList.remove("has-errors");
  submitButton.disabled = true;
  submitButton.textContent = "Csatorna feldolgozása…";
  try {
    const result = await requestApi("/admin/videa/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channelUrl, startPage: Number(form.dataset.nextPage) || 1 })
    });
    const lines = [
      `${result.videosFound} videó átvizsgálva (${result.pagesRead} oldal).`,
      `${result.titlesCreated} új adatlap, ${result.imported} lejátszási link mentve, ${result.duplicates} már meglévő link kihagyva, ${result.failed} sikertelen.`
    ];
    if (result.truncated) lines.push(`A következő kattintás a ${result.nextPage}. oldaltól folytatja az importot.`);
    if (result.errors.length) lines.push(...result.errors);
    resultElement.textContent = lines.join("\n");
    resultElement.classList.toggle("has-errors", result.failed > 0);
    resultElement.hidden = false;
    form.dataset.nextPage = result.nextPage ? String(result.nextPage) : "1";
    submitButton.textContent = result.nextPage
      ? `Folytatás a ${result.nextPage}. oldaltól`
      : "Csatorna importálása";
    await loadAdminCatalogTitles();
    if (selectedMediaTitle) {
      const refreshedTitle = adminCatalogTitles.find((film) => film.key === selectedMediaTitle.key);
      if (refreshedTitle) await selectAdminCatalogTitle(refreshedTitle);
    }
    if (result.imported) showToast(`${result.imported} Videa-lejátszási link elmentve.`);
  } catch (error) {
    resultElement.textContent = error.message;
    resultElement.classList.add("has-errors");
    resultElement.hidden = false;
  } finally {
    submitButton.disabled = false;
    if (submitButton.textContent === "Csatorna feldolgozása…") {
      submitButton.textContent = "Csatorna importálása";
    }
  }
});
document.querySelector("#media-lookup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const error = document.querySelector("#media-manager-error");
  error.hidden = true;
  submitButton.disabled = true;
  selectedMediaTitle = null;
  adminEpisodeSequence++;
  document.querySelector("#media-selected-title").hidden = true;
  document.querySelector("#media-link-rows").replaceChildren();
  try {
    const { mediaType, tmdbId } = parseTitleSourceUrl(document.querySelector("#media-lookup-url").value);
    const details = await requestApi(
      `/details/${encodeURIComponent(mediaType)}/${encodeURIComponent(tmdbId)}`
    );
    if (!details.title) throw new Error("Ehhez az azonosítóhoz nem található cím a TMDB katalógusában.");

    const film = adminTitleFromDetails(mediaType, tmdbId, details);
    await saveCatalogTitle(film);
    await selectAdminCatalogTitle(film);
    showToast("Az adatlap elmentve a közös katalógusba.");
  } catch (requestError) {
    showMediaManagerError(requestError.message);
  } finally {
    submitButton.disabled = false;
  }
});
document.querySelector("#media-season").addEventListener("change", (event) => {
  loadAdminEpisodes(Number(event.currentTarget.value));
});
document.querySelector("#media-episode").addEventListener("change", loadAdminVideoLinks);
document.querySelector("#media-source-url").addEventListener("input", (event) => {
  const policy = videoSourcePolicy(event.currentTarget.value);
  const labelInput = document.querySelector("#media-source-label");
  const modeSelect = document.querySelector("#media-adblock-mode");
  const onOption = modeSelect.querySelector('option[value="on"]');
  const autoOption = modeSelect.querySelector('option[value="auto"]');
  onOption.disabled = policy.isVoe;
  autoOption.disabled = policy.isVoe;
  if (policy.isVoe) modeSelect.value = "off";
  if (labelInput.dataset.manual === "true") return;
  labelInput.value = policy.label;
  if (modeSelect.dataset.manual !== "true") modeSelect.value = policy.adBlock === "prefer" ? "on" : "off";
  document.querySelector("#media-adblock-detected").textContent =
    policy.adBlock === "prefer" ? "Automata észlelés: Videa — adblock ajánlott." :
    policy.isVoe ? "Automata észlelés: VOE — adblock kikapcsolva ajánlott." :
    event.currentTarget.value ? "Automata észlelés: általános forrás — adblock kikapcsolva." : "";
});
document.querySelector("#media-source-label").addEventListener("input", (event) => {
  event.currentTarget.dataset.manual = event.currentTarget.value ? "true" : "false";
});
document.querySelector("#media-adblock-mode").addEventListener("change", (event) => {
  const sourceUrl = document.querySelector("#media-source-url").value;
  if (videoSourcePolicy(sourceUrl).isVoe && event.currentTarget.value !== "off") {
    event.currentTarget.value = "off";
  }
  event.currentTarget.dataset.manual = event.currentTarget.value === "auto" ? "false" : "true";
});
document.querySelector("#media-link-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedMediaTitle) return showMediaManagerError("Először tölts be egy adatlapot.");
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const error = document.querySelector("#media-manager-error");
  error.hidden = true;
  submitButton.disabled = true;
  const isEpisodeLink = selectedMediaTitle.mediaType === "tv";
  const seasonNumber = isEpisodeLink ? Number(document.querySelector("#media-season").value) : null;
  const episodeNumber = isEpisodeLink ? Number(document.querySelector("#media-episode").value) : null;
  try {
    const url = document.querySelector("#media-source-url").value.trim();
    if (isLocalVideoPlayer(url)) {
      await attachLocalVideoToTitle(new URL(url, window.location.origin).searchParams.get("v"));
    } else {
      if (isEpisodeLink && new URL(url).origin === window.location.origin) {
        throw new Error("Az epizódlink nem mutathat erre az oldalra.");
      }
      await requestApi("/admin/video-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaType: selectedMediaTitle.mediaType,
          tmdbId: selectedMediaTitle.tmdbId,
          title: selectedMediaTitle.title,
          ...(isEpisodeLink ? { seasonNumber, episodeNumber } : {}),
          label: document.querySelector("#media-source-label").value.trim() || inferVideoSourceLabel(url) || "Megtekintés",
          adblockMode: document.querySelector("#media-adblock-mode").value,
          url
        })
      });
    }
    document.querySelector("#media-source-url").value = "";
    document.querySelector("#media-source-label").value = "";
    document.querySelector("#media-source-label").dataset.manual = "false";
    document.querySelector("#media-adblock-mode").value = "auto";
    document.querySelector("#media-adblock-mode").dataset.manual = "false";
    document.querySelector("#media-adblock-detected").textContent = "";
    showToast(isEpisodeLink ? "Az epizód lejátszási linkje elmentve." : "A filmforrás elmentve.");
    await loadAdminVideoLinks();
  } catch (requestError) {
    showMediaManagerError(requestError.message);
  } finally {
    submitButton.disabled = false;
  }
});
document.querySelector("#media-link-rows").addEventListener("click", async (event) => {
  const update = event.target.closest("[data-update-media-link]");
  if (update) {
    const row = update.closest(".media-link-row");
    const url = row.querySelector("[data-edit-media-link-url]").value.trim();
    const adblockMode = row.querySelector("[data-edit-media-link-adblock]").value;
    update.disabled = true;
    try {
      await requestApi(`/admin/video-links/${encodeURIComponent(update.dataset.updateMediaLink)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          label: inferVideoSourceLabel(url) || update.dataset.currentLabel,
          adblockMode
        })
      });
      showToast("A lejátszási link frissült.");
      await loadAdminVideoLinks();
    } catch (error) {
      update.disabled = false;
      showMediaManagerError(error.message);
    }
    return;
  }
  const button = event.target.closest("[data-delete-media-link]");
  if (!button) return;
  button.disabled = true;
  try {
    await requestApi(`/admin/video-links/${encodeURIComponent(button.dataset.deleteMediaLink)}`, { method: "DELETE" });
    if (await loadAdminVideoLinks()) showToast("A lejátszási forrás eltávolítva.");
  } catch (error) {
    button.disabled = false;
    showMediaManagerError(error.message);
  }
});
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    searchInput.value = "";
    query = "";
    searchSequence++;
    searchResults = null;
    loading = false;
    if (searchRecent) searchRecent.hidden = true;
    if (!homeLoaded) loadHome();
    else {
      apiError = null;
      render();
    }
  } else if (event.key === "Enter" && query) {
    clearTimeout(searchTimer);
    rememberSearch(query);
    if (searchRecent) searchRecent.hidden = true;
    searchTitles(query, ++searchSequence);
  }
});
searchRecent?.addEventListener("click", (event) => {
  const remove = event.target.closest("[data-remove-search-history]");
  if (remove) {
    const remaining = (window.moviexSearchHistory?.load() || [])
      .filter((item) => item !== remove.dataset.removeSearchHistory);
    window.moviexSearchHistory?.save(remaining);
    renderSearchRecent(searchInput.value.trim());
    searchInput.focus();
    return;
  }
  if (event.target.closest("[data-clear-search-history]")) {
    window.moviexSearchHistory?.clear();
    renderSearchRecent();
    searchInput.focus();
    return;
  }
  const pick = event.target.closest("[data-search-history]");
  if (pick) applySearchFromHistory(pick.dataset.searchHistory);
});
document.addEventListener("pointerdown", (event) => {
  if (searchRecent && !event.target.closest(".search-wrap")) searchRecent.hidden = true;
});
document.addEventListener("pointerover", (event) => {
  const card = event.target.closest?.("[data-card-open]");
  if (card) scheduleFilmDetailsPrefetch(card.dataset.cardOpen);
});
document.addEventListener("focusin", (event) => {
  const card = event.target.closest?.("[data-card-open]");
  if (card) scheduleFilmDetailsPrefetch(card.dataset.cardOpen);
});

document.addEventListener("keydown", (event) => {
  const profileMenu = document.querySelector("#profile-menu");
  const watchDialog = document.querySelector("#watch-dialog");
  const shortcutsDialog = document.querySelector("#shortcuts-dialog");
  if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase("en") === "k") {
    event.preventDefault();
    openCommandPalette();
    return;
  }
  if (event.key.toLocaleLowerCase("hu") === "r" &&
      !event.ctrlKey && !event.metaKey && !event.altKey &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) &&
      !dialog.open && !watchDialog.open) {
    event.preventDefault();
    const candidates = getVisibleFilms();
    if (candidates.length) void openDetails(candidates[Math.floor(Math.random() * candidates.length)].key);
    else showToast("A jelenlegi szűrőkkel nincs választható cím.");
    return;
  }
  if (event.key.toLocaleLowerCase("hu") === "m" &&
      !event.ctrlKey && !event.metaKey && !event.altKey &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) &&
      !document.querySelector("dialog[open]")) {
    event.preventDefault();
    openMoviePicker();
    return;
  }
  if (event.key.toLocaleLowerCase("hu") === "s" &&
      !event.ctrlKey && !event.metaKey && !event.altKey &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) &&
      !dialog.open && !watchDialog.open) {
    const card = document.activeElement?.closest?.(".poster-card");
    const saveButton = card?.querySelector("[data-save]");
    if (saveButton) {
      event.preventDefault();
      void toggleSaved(saveButton.dataset.save);
    }
  }
  if (event.key === "Escape" && !profileMenu.hidden) {
    profileMenu.hidden = true;
    document.querySelector("#profile-button").setAttribute("aria-expanded", "false");
  }
  if (event.key === "?" && !dialog.open && !watchDialog.open) {
    event.preventDefault();
    if (!shortcutsDialog.open) shortcutsDialog.showModal();
  }
  if (event.key === "/" && document.activeElement !== searchInput &&
      !dialog.open && !watchDialog.open && !document.querySelector("#settings-dialog").open) {
    event.preventDefault();
    searchInput.focus();
  }
  if (dialog.open || watchDialog.open ||
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  const current = document.activeElement.closest?.(".card-open");
  if (!current) {
    if (isTvBrowser()) {
      const first = document.querySelector(".card-open");
      if (first) {
        event.preventDefault();
        first.focus();
      }
    }
    return;
  }
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  const currentRect = current.getBoundingClientRect();
  const currentX = currentRect.left + currentRect.width / 2;
  const currentY = currentRect.top + currentRect.height / 2;
  const candidates = [...document.querySelectorAll(".card-open")].filter((card) => card !== current).map((card) => {
    const rect = card.getBoundingClientRect();
    return { card, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }).filter(({ x, y }) => (x - currentX) * direction[0] + (y - currentY) * direction[1] > 4);
  candidates.sort((a, b) => Math.hypot(a.x - currentX, a.y - currentY) - Math.hypot(b.x - currentX, b.y - currentY));
  if (candidates[0]) {
    event.preventDefault();
    candidates[0].card.focus();
  }
});

if (location.hash === "#list") view = "saved";
else if (location.hash === "#movies") view = "movies";
else if (location.hash === "#series") view = "series";
else if (location.hash === "#history") view = "history";
const linkedFilters = restoreFiltersFromUrl();
const tvConnectionRoute = location.pathname.replace(/\/+$/, "") === "/tv";
if (tvConnectionRoute) document.body.classList.add("tv-connect-mode");
setupCustomCursor();
saveSettings();
saveList();
void loadProviderOptions();
const startupHome = loadHome();
if (linkedFilters?.query && ["discover", "movies", "series"].includes(linkedFilters.view)) {
  const linkedQuery = linkedFilters.query;
  startupHome.then(() => {
    if (query === linkedQuery) searchTitles(linkedQuery, ++searchSequence);
  });
}
startupAccountState = tvConnectionRoute ? initializeTvConnectionRoute() : loadAccountState();
updateAccountUi();

function applyAuthQueryParameters() {
  const params = new URLSearchParams(location.search);
  const passwordReset = (params.get("passwordReset") || "").trim();
  if (passwordReset) {
    params.delete("passwordReset");
    const cleanedSearch = params.toString();
    history.replaceState(null, "", `${location.pathname}${cleanedSearch ? `?${cleanedSearch}` : ""}${location.hash}`);
    openPasswordResetConfirm(passwordReset);
    return;
  }
  const email = (params.get("email") || "").trim();
  const password = params.get("password") || "";
  const confirmPassword = params.get("confirmPassword") || "";
  const registering = confirmPassword.length > 0;

  if (!email && !password && !params.has("confirmPassword")) return;

  params.delete("email");
  params.delete("password");
  params.delete("confirmPassword");
  const cleanedSearch = params.toString();
  history.replaceState(null, "", `${location.pathname}${cleanedSearch ? `?${cleanedSearch}` : ""}${location.hash}`);

  if (!email || !password) return;
  openAuthDialog(registering ? "register" : "login");
  document.querySelector("#auth-email").value = email;
  document.querySelector("#auth-password").value = password;
  document.querySelector("#auth-confirm-password").value = confirmPassword;

  if (!registering) {
    document.querySelector("#auth-form").requestSubmit();
  } else if (confirmPassword && password !== confirmPassword) {
    const errorElement = document.querySelector("#auth-error");
    errorElement.textContent = "A két jelszó nem egyezik.";
    errorElement.hidden = false;
  }
}

applyAuthQueryParameters();
openSharedTitleFromUrl();
void openSharedListFromUrl();

function openSharedTitleFromUrl() {
  const params = new URLSearchParams(location.search);
  const mediaType = params.get("title");
  const tmdbId = Number(params.get("tmdbId"));
  if (!["movie", "tv"].includes(mediaType) || !Number.isInteger(tmdbId) || tmdbId < 1) return;
  params.delete("title");
  params.delete("tmdbId");
  history.replaceState(null, "", `${location.pathname}${params.toString() ? `?${params}` : ""}${location.hash}`);
  void openDetails(`${mediaType}:${tmdbId}`);
}

async function registerPasskey() {
  if (!currentUser) {
    showToast("Passkey hozzáadásához jelentkezz be.");
    return;
  }
  if (!window.MovieXPasskey?.isSupported) {
    showToast("Ez a böngésző nem támogatja a passkey létrehozását.");
    return;
  }
  try {
    const result = await requestApi("/auth/passkey/register-options", { method: "POST" });
    const credential = await window.MovieXPasskey.create(result.options);
    await requestApi("/auth/passkey/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId: result.challengeId, credential })
    });
    showToast("Passkey hozzáadva.");
  } catch (error) {
    showToast(`A passkey hozzáadása nem sikerült: ${error.message}`);
  }
}

function renderRecapGenreMap(breakdown = []) {
  const container = document.querySelector("#recap-genre-map");
  if (!container) return;
  container.replaceChildren();
  if (!breakdown.length) {
    const empty = document.createElement("p");
    empty.className = "recap-genre-empty";
    empty.textContent = "Még nincs elég adat a műfajtérképhez. Nyiss meg vagy ments el néhány címet.";
    container.append(empty);
    return;
  }
  const maxCount = Math.max(...breakdown.map((entry) => entry.count), 1);
  for (const entry of breakdown) {
    const row = document.createElement("div");
    row.className = "recap-genre-row";
    const name = document.createElement("span");
    name.className = "recap-genre-name";
    name.textContent = entry.genre;
    const track = document.createElement("span");
    track.className = "recap-genre-track";
    const fill = document.createElement("span");
    fill.className = "recap-genre-fill";
    fill.style.width = `${Math.max(8, Math.round((entry.count / maxCount) * 100))}%`;
    track.append(fill);
    const count = document.createElement("strong");
    count.textContent = `${entry.count} cím · ${entry.share}%`;
    row.append(name, track, count);
    container.append(row);
  }
}

function openRecap() {
  const recap = window.moviexRecap.summarize({
    history: historyItems,
    saved: [...saved.values()],
    progress: [...watchProgress.values()]
  });
  document.querySelector("#recap-history-count").textContent = String(recap.historyCount);
  document.querySelector("#recap-saved-count").textContent = String(recap.savedCount);
  document.querySelector("#recap-progress-count").textContent = String(recap.progressCount);
  document.querySelector("#recap-watched-minutes").textContent = String(recap.watchedMinutes);
  document.querySelector("#recap-movie-count").textContent = String(recap.movieCount);
  document.querySelector("#recap-tv-count").textContent = String(recap.tvCount);
  document.querySelector("#recap-top-genre").textContent = recap.topGenre;
  document.querySelector("#recap-recent-title").textContent = recap.recentTitle || "Még nincs";
  renderRecapGenreMap(recap.genreBreakdown);
  document.querySelector("#recap-dialog").showModal();
}

async function copyCurrentPageLink() {
  try {
    await navigator.clipboard.writeText(location.href);
    showToast("Az oldal linkje a vágólapra másolva.");
  } catch {
    showToast("A link másolása nem támogatott ebben a böngészőben.");
  }
}

function resetSettings() {
  Object.assign(settings, {
    autoplay: true,
    searchAsYouType: true,
    reduceMotion: true,
    highContrast: false,
    theme: "#c5f36b",
    favoriteGenres: []
  });
  saveSettings();
  showToast("A beállítások alaphelyzetbe álltak.");
}

const connectionStatus = document.querySelector("#connection-status");

const scrollProgress = document.querySelector("#scroll-progress");
const backToTop = document.querySelector("#back-to-top");
function updateScrollUi() {
  const max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
  if (scrollProgress) scrollProgress.style.width = `${Math.min(100, (scrollY / max) * 100)}%`;
  if (backToTop) backToTop.hidden = scrollY < innerHeight * .55;
}
window.addEventListener("resize", updateScrollUi);
let scrollUiFrame = null;
window.addEventListener("scroll", () => {
  if (scrollUiFrame) return;
  scrollUiFrame = requestAnimationFrame(() => {
    scrollUiFrame = null;
    updateScrollUi();
  });
}, { passive: true });
backToTop?.addEventListener("click", () => scrollTo({ top: 0, behavior: settings.reduceMotion ? "auto" : "smooth" }));
updateScrollUi();

const heroArt = document.querySelector(".hero-art");
heroArt?.addEventListener("pointermove", (event) => {
  if (settings.reduceMotion) return;
  const rect = heroArt.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * 100;
  const y = ((event.clientY - rect.top) / rect.height) * 100;
  heroArt.style.setProperty("--hero-hue", `${(x - 50) / 8}deg`);
  heroArt.style.setProperty("--hero-x", `${x}%`);
  heroArt.style.setProperty("--hero-y", `${y}%`);
});

function updateConnectionStatus() {
  if (!connectionStatus) return;
  connectionStatus.hidden = navigator.onLine;
  if (!navigator.onLine) connectionStatus.textContent = "Offline mód · a mentett alkalmazásképernyő elérhető";
}

window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);
updateConnectionStatus();

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    const reloadKey = "moviex-sw-reloaded";
    if (sessionStorage.getItem(reloadKey)) return;
    sessionStorage.setItem(reloadKey, "1");
    location.reload();
  });
  navigator.serviceWorker.register("./service-worker.js", { updateViaCache: "none" })
    .then((registration) => registration.update())
    .catch((error) => console.error("Service worker registration failed:", error));
}
