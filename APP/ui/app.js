(() => {
  "use strict";

  const invoke = (command, args = {}) => {
    const call = window.__TAURI__?.core?.invoke;
    if (typeof call !== "function") throw new Error("A MovieX Connect natív környezete nem érhető el.");
    return call(command, args);
  };
  const byId = (id) => document.getElementById(id);
  const playbackUtils = window.moviexNativePlayback;
  const STORAGE_AUTOPLAY = "moviex.native.autoplay";
  const STORAGE_RECENT = "moviex.native.recentSearches";
  const readStorage = (key, fallback) => {
    try {
      const value = window.localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch {
      return fallback;
    }
  };
  const writeStorage = (key, value) => {
    try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
  };
  const readRecentSearches = () => {
    try {
      const parsed = JSON.parse(readStorage(STORAGE_RECENT, "[]"));
      return Array.isArray(parsed)
        ? parsed.filter((entry) => typeof entry === "string" && entry.trim()).slice(0, 8)
        : [];
    } catch {
      return [];
    }
  };
  const emptyWatchState = () => ({ progress: [], watchedEpisodes: [] });
  const emptyDetailsState = () => ({
    key: null,
    mediaType: null,
    tmdbId: null,
    data: null,
    record: null,
    loading: false,
    error: "",
    seasons: [],
    seasonNumber: null,
    seasonCache: {},
    seasonLoading: false,
    seasonError: "",
    favorite: false,
    reviews: null,
    reviewsLoading: false,
    reviewsError: "",
    requestId: 0
  });
  const emptyPlayerState = () => ({
    active: false,
    context: null,
    links: [],
    selectedIndex: -1,
    currentUrl: "",
    playbackId: null,
    heartbeatTimer: 0,
    generation: 0,
    savedPosition: -1,
    savedAt: 0,
    lastKnownPosition: 0,
    localResumeSent: false,
    lastProgressErrorAt: 0
  });
  const emptySharedListState = () => ({
    token: "",
    url: "",
    inputToken: "",
    owner: "",
    sharedAt: "",
    items: [],
    loading: false,
    error: "",
    requestId: 0
  });
  const emptyDirectMessageState = () => ({
    conversations: [],
    selectedPeer: null,
    items: [],
    hasMore: false,
    readThrough: 0,
    searchResults: [],
    searchStatus: "",
    searchGeneration: 0,
    generation: 0,
    threadGeneration: 0,
    loading: false,
    polling: false,
    sending: false,
    unread: 0,
    initialized: false,
    error: "",
    pollTimer: 0
  });
  const state = {
    user: null,
    authMode: "login",
    home: null,
    profile: null,
    profileRequired: false,
    searchTimer: 0,
    toastTimer: 0,
    pairingTimer: 0,
    pairingGeneration: 0,
    currentView: "home",
    retryAction: null,
    catalog: { mediaType: null, page: 1, totalPages: 1, totalResults: 0, titles: [], loading: false },
    search: { query: "", page: 1, totalPages: 1, totalResults: 0, titles: [], loading: false },
    searchGeneration: 0,
    providerBrowse: {
      region: "",
      providers: [],
      loading: false,
      error: "",
      providerId: null,
      mediaType: "all",
      page: 0,
      totalPages: 1,
      totalResults: 0,
      titles: [],
      titlesLoading: false,
      titlesError: ""
    },
    myReviews: [],
    myReviewsLoading: false,
    myReviewsError: "",
    addedTitles: [],
    watch: emptyWatchState(),
    favorites: [],
    libraryFilter: "all",
    listBackup: { busy: false, status: "", isError: false, processed: 0, total: 0 },
    sharedList: emptySharedListState(),
    directMessages: emptyDirectMessageState(),
    catalogFilters: { genre: "", year: "", minRating: 0, sort: "popular" },
    details: emptyDetailsState(),
    player: emptyPlayerState(),
    autoplay: readStorage(STORAGE_AUTOPLAY, "true") !== "false",
    recentSearches: readRecentSearches(),
    turnstileToken: "",
    turnstileWidget: null,
    turnstileRequired: false,
    turnstileSiteKey: "",
    roomGeneration: 0,
    roomActive: false,
    roomId: null,
    roomCode: null,
    roomClientId: null,
    roomDirection: null,
    roomSocket: null,
    roomStreamId: null,
    roomLocalStream: null,
    roomIceServers: [],
    roomPeers: new Map()
  };
  let sharedListRequestSequence = 0;
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[character]);
  const assetUrl = (path, size) => {
    if (typeof path !== "string" || !/^\/[A-Za-z0-9_./-]+$/.test(path) || path.includes("..")) return "";
    return `https://image.tmdb.org/t/p/${size}${path}`;
  };
  const pad2 = (value) => String(Math.max(0, Number(value) || 0)).padStart(2, "0");
  const formatTime = (seconds) => playbackUtils.formatDuration(seconds);
  const titleKey = (title) => title?.key || (title?.mediaType && title?.tmdbId ? `${title.mediaType}:${title.tmdbId}` : "");
  const parseTitleKey = (key) => {
    const match = /^(movie|tv):(\d+)$/.exec(String(key || ""));
    return match ? { mediaType: match[1], tmdbId: Number(match[2]) } : null;
  };
  const favoriteStatusLabels = {
    "want-to-watch": "Szeretném megnézni",
    watching: "Nézem",
    watched: "Megnézve"
  };

  function toast(message) {
    const element = byId("toast");
    element.textContent = message;
    element.classList.add("visible");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => element.classList.remove("visible"), 3600);
  }

  function setConnection(isOnline, message) {
    byId("connection-indicator").className = `connection-dot ${isOnline ? "online" : "offline"}`;
    byId("connection-label").textContent = message;
  }

  function setStatus(message, retryable = false, action = null) {
    byId("page-content").hidden = true;
    byId("status-view").hidden = false;
    byId("status-message").textContent = message;
    byId("retry-button").hidden = !retryable;
    state.retryAction = retryable && typeof action === "function" ? action : null;
  }

  function normalizeTitle(title) {
    return title && typeof title.title === "string" ? title : null;
  }

  function uniqueTitles(titles) {
    const seen = new Set();
    const result = [];
    for (const title of titles) {
      const entry = normalizeTitle(title);
      if (!entry) continue;
      const key = titleKey(entry);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      result.push(entry);
    }
    return result;
  }

  function cardMarkup(title) {
    const poster = assetUrl(title.posterPath, "w342");
    const image = poster
      ? `<img loading="lazy" src="${escapeHtml(poster)}" alt="">`
      : "";
    const subtitle = title.year || title.type || "";
    const rating = title.rating && title.rating !== "—" ? ` · ★ ${escapeHtml(title.rating)}` : "";
    return `<button class="media-card" type="button" data-title-key="${escapeHtml(titleKey(title))}">
      <span class="poster">${image}<span class="poster-placeholder">${escapeHtml(title.title)}</span></span>
      <span class="media-title">${escapeHtml(title.title)}</span>
      <span class="media-subtitle">${escapeHtml(subtitle)}${rating}</span>
    </button>`;
  }

  function continueCardMarkup(progress) {
    const record = normalizeTitle(progress?.record) || {
      key: `${progress.mediaType}:${progress.tmdbId}`,
      mediaType: progress.mediaType,
      tmdbId: progress.tmdbId,
      title: progress.title || "Cím",
      posterPath: "",
      type: progress.mediaType === "movie" ? "Film" : "Sorozat"
    };
    const poster = assetUrl(record.posterPath, "w342");
    const image = poster ? `<img loading="lazy" src="${escapeHtml(poster)}" alt="">` : "";
    const position = Math.max(0, Math.floor(Number(progress.positionSeconds) || 0));
    const episode = progress.seasonNumber !== null && progress.seasonNumber !== undefined &&
      progress.episodeNumber !== null && progress.episodeNumber !== undefined
      ? `S${pad2(progress.seasonNumber)}E${pad2(progress.episodeNumber)} · `
      : "";
    return `<button class="media-card continue-card" type="button" data-title-key="${escapeHtml(titleKey(record))}">
      <span class="poster">${image}<span class="poster-placeholder">${escapeHtml(record.title)}</span><span class="poster-badge">Folytatás</span></span>
      <span class="media-title">${escapeHtml(record.title)}</span>
      <span class="media-subtitle">${escapeHtml(episode)}${escapeHtml(formatTime(position))} mentve</span>
    </button>`;
  }

  function favoriteCardMarkup(favorite) {
    const entry = normalizeTitle(favorite);
    if (!entry) return "";
    const status = favoriteStatusLabels[favorite.listStatus] || favoriteStatusLabels["want-to-watch"];
    return `<button class="media-card" type="button" data-title-key="${escapeHtml(titleKey(entry))}">
      <span class="poster">${assetUrl(entry.posterPath, "w342") ? `<img loading="lazy" src="${escapeHtml(assetUrl(entry.posterPath, "w342"))}" alt="">` : ""}<span class="poster-placeholder">${escapeHtml(entry.title)}</span></span>
      <span class="media-title">${escapeHtml(entry.title)}</span>
      <span class="media-subtitle">${escapeHtml(status)}</span>
    </button>`;
  }

  function sectionMarkup(title, titles) {
    const entries = uniqueTitles(Array.isArray(titles) ? titles : []);
    if (!entries.length) return "";
    return `<section class="content-section"><div class="section-heading"><h2>${escapeHtml(title)}</h2><span>${entries.length} cím</span></div>
      <div class="card-row">${entries.map(cardMarkup).join("")}</div></section>`;
  }

  function allTitles() {
    const homeTitles = state.home
      ? ["trending", "movies", "series"].flatMap((key) => Array.isArray(state.home[key]) ? state.home[key] : [])
      : [];
    return uniqueTitles([...homeTitles, ...state.addedTitles]);
  }

  function findTitle(key) {
    const wanted = String(key || "");
    const pools = [
      state.home?.trending, state.home?.movies, state.home?.series,
      state.addedTitles, state.catalog.titles, state.search.titles,
      state.favorites, state.sharedList.items, state.watch.progress.map((entry) => entry.record)
    ];
    for (const pool of pools) {
      if (!Array.isArray(pool)) continue;
      const found = pool.find((entry) => entry && titleKey(entry) === wanted);
      if (found) return found;
    }
    return state.details.key === wanted ? state.details.record : null;
  }

  function bindImages() {
    document.querySelectorAll("img").forEach((image) => {
      image.addEventListener("error", () => image.remove(), { once: true });
    });
  }

  function bindTitleButtons() {
    document.querySelectorAll("[data-title-key]").forEach((button) => {
      button.addEventListener("click", () => openDetails(button.dataset.titleKey));
    });
    document.querySelectorAll('[data-action="pair-tv"]').forEach((button) => {
      button.addEventListener("click", () => byId("pairing-dialog").showModal());
    });
    document.querySelectorAll('[data-action="open-login"]').forEach((button) => {
      button.addEventListener("click", () => {
        byId("login-error").textContent = "";
        byId("account-dialog").showModal();
        void renderTurnstile();
      });
    });
  }

  function updateActiveNavigation() {
    document.querySelectorAll("[data-view]").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === state.currentView);
    });
  }

  function showHome() {
    state.currentView = "home";
    updateActiveNavigation();
    const titles = allTitles();
    const featured = titles.find((title) => title.backdropPath) || titles[0];
    if (!featured) {
      setStatus("A katalógus jelenleg üres.", true, () => void loadHome());
      return;
    }
    const backdrop = assetUrl(featured.backdropPath, "w1280");
    const continueSection = state.user && state.watch.progress.length
      ? `<section class="content-section continue-section">
          <div class="section-heading"><div><h2>Folytatás</h2><p class="section-subtitle">A fiókodban mentett lejátszások</p></div>
          <button class="text-button" type="button" data-action="clear-progress">Összes törlése</button></div>
          <div class="card-row">${state.watch.progress.slice(0, 18).map(continueCardMarkup).join("")}</div>
        </section>`
      : "";
    const recentSection = state.recentSearches.length
      ? `<section class="content-section recent-section">
          <div class="section-heading"><h2>Legutóbbi keresések</h2></div>
          <div class="chip-row">${state.recentSearches.map((query) => `<button class="info-chip chip-button" type="button" data-search-query="${escapeHtml(query)}">${escapeHtml(query)}</button>`).join("")}</div>
        </section>`
      : "";
    byId("status-view").hidden = true;
    byId("page-content").hidden = false;
    byId("page-content").innerHTML = `
      <section class="hero">
        ${backdrop ? `<img class="hero-backdrop" src="${escapeHtml(backdrop)}" alt="">` : ""}
        <div class="hero-content">
          <p class="eyebrow">KIEMELT AJÁNLAT</p>
          <div class="hero-meta"><span>${escapeHtml(featured.type || "Film")}</span><span>${escapeHtml(featured.year || "")}</span><span class="rating">★ ${escapeHtml(featured.rating || "—")}</span></div>
          <h1>${escapeHtml(featured.title)}</h1>
          <p class="hero-description">${escapeHtml(featured.description || "Fedezd fel a MovieX katalógusában.")}</p>
          <div class="hero-actions"><button class="button primary" type="button" data-title-key="${escapeHtml(titleKey(featured))}">Részletek</button>
            <button class="button" type="button" data-action="pair-tv">TV csatlakoztatása</button></div>
        </div>
      </section>
      ${continueSection}
      ${recentSection}
      ${sectionMarkup("Hozzáadott címek", state.addedTitles)}
      ${sectionMarkup("Népszerű most", state.home.trending)}
      ${sectionMarkup("Filmek", state.home.movies)}
      ${sectionMarkup("Sorozatok", state.home.series)}`;
    bindImages();
    bindTitleButtons();
    document.querySelectorAll('[data-action="clear-progress"]').forEach((button) => {
      button.addEventListener("click", () => void clearAllProgress());
    });
    document.querySelectorAll("[data-search-query]").forEach((button) => {
      button.addEventListener("click", () => {
        byId("search-input").value = button.dataset.searchQuery || "";
        void searchTitles(button.dataset.searchQuery || "", 1, false);
      });
    });
  }

  async function loadHome() {
    setStatus("Kapcsolódás a katalógushoz…");
    try {
      const [homeResult, addedResult] = await Promise.allSettled([
        invoke("api_get_home"),
        invoke("api_get_added_catalog")
      ]);
      if (homeResult.status !== "fulfilled") throw homeResult.reason;
      state.home = homeResult.value;
      if (addedResult.status === "fulfilled" && Array.isArray(addedResult.value?.titles)) {
        state.addedTitles = addedResult.value.titles.filter(normalizeTitle);
      }
      setConnection(true, "Kapcsolódva");
      showHome();
    } catch (error) {
      setConnection(false, "Nem érhető el");
      setStatus(`A katalógus nem tölthető be. ${error.message || error}`, true, () => void loadHome());
    }
  }

  function requireUser(message = "A folytatáshoz jelentkezz be a MovieX-fiókodba.") {
    if (state.user) return true;
    toast(message);
    byId("login-error").textContent = "";
    byId("account-dialog").showModal();
    void renderTurnstile();
    return false;
  }

  async function loadPersonalState(silent = false) {
    if (!state.user) {
      state.watch = emptyWatchState();
      state.favorites = [];
      return;
    }
    const [watchResult, favoritesResult] = await Promise.allSettled([
      invoke("api_get_watch_state"),
      invoke("api_get_favorites")
    ]);
    if (watchResult.status === "fulfilled") {
      const progress = Array.isArray(watchResult.value?.progress) ? watchResult.value.progress : [];
      const watchedEpisodes = Array.isArray(watchResult.value?.watchedEpisodes) ? watchResult.value.watchedEpisodes : [];
      state.watch = { progress, watchedEpisodes };
    } else if (!silent) {
      toast(watchResult.reason?.message || "A megtekintési állapot nem tölthető be.");
    }
    if (favoritesResult.status === "fulfilled") {
      state.favorites = Array.isArray(favoritesResult.value?.favorites)
        ? favoritesResult.value.favorites.filter(normalizeTitle)
        : [];
    } else if (!silent) {
      toast(favoritesResult.reason?.message || "A saját lista nem tölthető be.");
    }
  }

  async function refreshAfterLogin() {
    await loadPersonalState(true);
    if (state.details.key) {
      state.details.favorite = state.favorites.some((entry) => titleKey(entry) === state.details.key);
      if (state.details.data) renderDetails();
      void loadTitleReviews(state.details.requestId);
    }
    if (state.currentView === "home") showHome();
    if (state.currentView === "library") renderLibrary();
    if (state.currentView === "reviews") showMyReviews();
  }

  function watchedEpisodeKey(tmdbId, seasonNumber, episodeNumber) {
    return `${tmdbId}:${seasonNumber}:${episodeNumber}`;
  }

  function isEpisodeWatched(tmdbId, seasonNumber, episodeNumber) {
    return state.watch.watchedEpisodes.some((entry) =>
      Number(entry.tmdbId) === Number(tmdbId) &&
      Number(entry.seasonNumber) === Number(seasonNumber) &&
      Number(entry.episodeNumber) === Number(episodeNumber));
  }

  function findTitleProgress(key) {
    const parsed = parseTitleKey(key);
    if (!parsed) return null;
    return state.watch.progress.find((entry) =>
      entry.mediaType === parsed.mediaType && Number(entry.tmdbId) === parsed.tmdbId) || null;
  }

  function canTrackWatchProgress(context) {
    if (!context || context.isTrailer || !context.record) return false;
    if (context.mediaType === "movie") return true;
    return context.mediaType === "tv" &&
      Number.isSafeInteger(Number(context.seasonNumber)) && Number(context.seasonNumber) >= 0 &&
      Number.isSafeInteger(Number(context.episodeNumber)) && Number(context.episodeNumber) >= 1 &&
      context.seasonNumber !== null && context.episodeNumber !== null;
  }

  function findPlaybackProgress(context) {
    if (!canTrackWatchProgress(context)) return null;
    return state.watch.progress.find((entry) => {
      if (entry.mediaType !== context.mediaType || Number(entry.tmdbId) !== Number(context.tmdbId)) return false;
      if (context.mediaType === "movie") return true;
      return Number(entry.seasonNumber) === Number(context.seasonNumber) &&
        Number(entry.episodeNumber) === Number(context.episodeNumber);
    }) || null;
  }

  function upsertLocalProgress(context, position, updatedAt) {
    if (!canTrackWatchProgress(context)) return;
    const entry = {
      mediaType: context.mediaType,
      tmdbId: context.tmdbId,
      title: context.record.title,
      seasonNumber: context.mediaType === "tv" ? context.seasonNumber : null,
      episodeNumber: context.mediaType === "tv" ? context.episodeNumber : null,
      positionSeconds: position,
      record: context.record,
      updatedAt: updatedAt || new Date().toISOString()
    };
    state.watch.progress = [
      entry,
      ...state.watch.progress.filter((item) =>
        !(item.mediaType === entry.mediaType && Number(item.tmdbId) === Number(entry.tmdbId)))
    ];
  }

  function removeLocalProgress(mediaType, tmdbId) {
    state.watch.progress = state.watch.progress.filter((entry) =>
      !(entry.mediaType === mediaType && Number(entry.tmdbId) === Number(tmdbId)));
  }

  async function clearTitleProgress() {
    if (!requireUser("A folytatás törléséhez jelentkezz be.")) return;
    const details = state.details;
    if (!details.mediaType || !details.tmdbId) return;
    try {
      await invoke("api_delete_watch_progress", { mediaType: details.mediaType, tmdbId: details.tmdbId });
      removeLocalProgress(details.mediaType, details.tmdbId);
      if (details.data) renderDetails();
      toast("A folytatás törölve.");
    } catch (error) {
      toast(error.message || "A folytatás nem törölhető.");
    }
  }

  async function clearAllProgress() {
    if (!requireUser("A folytatások törléséhez jelentkezz be.")) return;
    try {
      await invoke("api_clear_watch_progress");
      state.watch.progress = [];
      if (state.currentView === "home") showHome();
      if (state.currentView === "library") renderLibrary();
      if (state.details.data) renderDetails();
      toast("Az összes folytatás törölve.");
    } catch (error) {
      toast(error.message || "A folytatások nem törölhetők.");
    }
  }

  function showLibrary() {
    state.currentView = "library";
    updateActiveNavigation();
    renderLibrary();
    if (state.user) {
      void loadSharedListStatus();
      void loadPersonalState(true).then(() => {
        if (state.currentView === "library") renderLibrary();
      });
    }
  }

  function sharedListSectionMarkup() {
    const sharedItems = uniqueTitles(state.sharedList.items);
    const sharedDate = new Date(state.sharedList.sharedAt);
    const dateLabel = state.sharedList.sharedAt && !Number.isNaN(sharedDate.getTime())
      ? ` · frissítve: ${sharedDate.toLocaleDateString("hu-HU")}`
      : "";
    const ownShareControls = !state.user
      ? '<p class="muted">A saját listád megosztásához jelentkezz be.</p>'
      : state.sharedList.token
        ? `<label>Megosztási link<input id="shared-list-url" type="url" readonly value="${escapeHtml(state.sharedList.url)}"></label>
          <div class="library-toolbar">
            <button class="button" type="button" data-action="shared-list-copy"${state.sharedList.loading ? " disabled" : ""}>Link másolása</button>
            <button class="text-button" type="button" data-action="shared-list-delete"${state.sharedList.loading ? " disabled" : ""}>Megosztás megszüntetése</button>
          </div>`
        : `<button class="button primary" type="button" data-action="shared-list-create"${state.sharedList.loading ? " disabled" : ""}>Megosztási link készítése</button>`;
    return `<section class="library-share">
      <h2>Lista megosztása</h2>
      <p class="muted">A link birtokában bárki megtekintheti a mentett címeidet. A megosztást bármikor visszavonhatod.</p>
      ${ownShareControls}
      <p class="form-error" id="shared-list-error" role="alert"${state.sharedList.error ? "" : " hidden"}>${escapeHtml(state.sharedList.error)}</p>
      <form id="shared-list-open-form">
        <label>Megosztott lista linkje vagy kulcsa
          <input id="shared-list-token" name="token" type="text" maxlength="2048" autocomplete="off"
            placeholder="Illeszd be a MovieX megosztási linkjét" value="${escapeHtml(state.sharedList.inputToken)}">
        </label>
        <button class="button" type="submit" data-action="shared-list-open"${state.sharedList.loading ? " disabled" : ""}>
          ${state.sharedList.loading ? "Betöltés…" : "Lista megnyitása"}
        </button>
      </form>
      ${state.sharedList.owner
        ? `<h3>${escapeHtml(state.sharedList.owner)} megosztott listája · ${sharedItems.length} cím${dateLabel}</h3>
          ${sharedItems.length
            ? `<div class="search-grid">${sharedItems.map(cardMarkup).join("")}</div>`
            : '<p class="empty-state">Ez a megosztott lista jelenleg üres.</p>'}`
        : ""}
    </section>`;
  }

  function parseSharedListToken(value) {
    const input = String(value || "").trim();
    if (/^[a-f0-9]{32}$/i.test(input)) return input.toLowerCase();
    try {
      const url = new URL(input);
      const token = url.searchParams.get("sharedList") || "";
      return /^[a-f0-9]{32}$/i.test(token) ? token.toLowerCase() : "";
    } catch {
      return "";
    }
  }

  function sharedListUrl(token, baseUrl) {
    const url = new URL(baseUrl);
    url.pathname = "/";
    url.search = "";
    url.hash = "";
    url.searchParams.set("sharedList", token);
    return url.href;
  }

  async function loadSharedListStatus() {
    if (!state.user) return;
    const requestId = ++sharedListRequestSequence;
    state.sharedList.requestId = requestId;
    state.sharedList.loading = true;
    state.sharedList.error = "";
    if (state.currentView === "library") renderLibrary();
    try {
      const result = await invoke("api_get_shared_list");
      if (requestId !== state.sharedList.requestId || !state.user) return;
      const token = result?.token ? parseSharedListToken(result.token) : "";
      if (result?.token && !token) throw new Error("A szerver érvénytelen megosztási kulcsot küldött.");
      const baseUrl = token ? await invoke("api_get_base_url") : "";
      if (requestId !== state.sharedList.requestId || !state.user) return;
      state.sharedList.token = token;
      state.sharedList.url = token
        ? sharedListUrl(token, baseUrl)
        : "";
    } catch (error) {
      if (requestId !== state.sharedList.requestId) return;
      state.sharedList.error = error.message || "A megosztási állapot nem tölthető be.";
    } finally {
      if (requestId === state.sharedList.requestId) {
        state.sharedList.loading = false;
        if (state.currentView === "library") renderLibrary();
      }
    }
  }

  async function createSharedList() {
    if (!requireUser("A lista megosztásához jelentkezz be.")) return;
    const requestId = ++sharedListRequestSequence;
    state.sharedList.requestId = requestId;
    state.sharedList.loading = true;
    state.sharedList.error = "";
    renderLibrary();
    try {
      const result = await invoke("api_create_shared_list");
      const token = parseSharedListToken(result?.token);
      if (!token) throw new Error("A szerver érvénytelen megosztási kulcsot küldött.");
      const baseUrl = await invoke("api_get_base_url");
      if (requestId !== state.sharedList.requestId) return;
      state.sharedList.token = token;
      state.sharedList.url = sharedListUrl(token, baseUrl);
      toast("Elkészült a lista megosztási linkje.");
    } catch (error) {
      if (requestId === state.sharedList.requestId) {
        state.sharedList.error = error.message || "A megosztási link nem készíthető el.";
      }
    } finally {
      if (requestId === state.sharedList.requestId) {
        state.sharedList.loading = false;
        if (state.currentView === "library") renderLibrary();
      }
    }
  }

  async function deleteSharedList() {
    if (!state.user || !state.sharedList.token) return;
    if (!window.confirm("Megszünteted a lista megosztását? A korábbi link többé nem működik.")) return;
    const requestId = ++sharedListRequestSequence;
    state.sharedList.requestId = requestId;
    state.sharedList.loading = true;
    state.sharedList.error = "";
    renderLibrary();
    try {
      await invoke("api_delete_shared_list");
      if (requestId !== state.sharedList.requestId) return;
      state.sharedList.token = "";
      state.sharedList.url = "";
      toast("A lista megosztása megszűnt.");
    } catch (error) {
      if (requestId === state.sharedList.requestId) {
        state.sharedList.error = error.message || "A lista megosztása nem szüntethető meg.";
      }
    } finally {
      if (requestId === state.sharedList.requestId) {
        state.sharedList.loading = false;
        if (state.currentView === "library") renderLibrary();
      }
    }
  }

  async function openSharedList(value) {
    const token = parseSharedListToken(value);
    state.sharedList.inputToken = String(value || "").trim();
    const requestId = ++sharedListRequestSequence;
    state.sharedList.requestId = requestId;
    state.sharedList.owner = "";
    state.sharedList.sharedAt = "";
    state.sharedList.items = [];
    if (!token) {
      state.sharedList.error = "Adj meg érvényes MovieX megosztási linket vagy 32 karakteres kulcsot.";
      state.sharedList.loading = false;
      renderLibrary();
      return;
    }
    state.sharedList.loading = true;
    state.sharedList.error = "";
    renderLibrary();
    try {
      const result = await invoke("api_get_shared_titles", { token });
      if (requestId !== state.sharedList.requestId) return;
      if (!result?.owner || !Array.isArray(result.items)) {
        throw new Error("A szerver hiányos megosztottlista-adatot küldött.");
      }
      state.sharedList.owner = typeof result.owner.displayName === "string"
        ? result.owner.displayName
        : "MovieX-felhasználó";
      state.sharedList.sharedAt = typeof result.sharedAt === "string" ? result.sharedAt : "";
      state.sharedList.items = uniqueTitles(result.items);
    } catch (error) {
      if (requestId === state.sharedList.requestId) {
        state.sharedList.owner = "";
        state.sharedList.sharedAt = "";
        state.sharedList.items = [];
        state.sharedList.error = error.message || "A megosztott lista nem tölthető be.";
      }
    } finally {
      if (requestId === state.sharedList.requestId) {
        state.sharedList.loading = false;
        if (state.currentView === "library") renderLibrary();
      }
    }
  }

  async function copySharedListUrl() {
    if (!state.sharedList.url) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("A vágólap nem érhető el ezen az eszközön.");
      await navigator.clipboard.writeText(state.sharedList.url);
      toast("A megosztási link a vágólapra másolva.");
    } catch (error) {
      state.sharedList.error = `${error.message || "A link nem másolható."} A linket kijelölve kézzel is kimásolhatod.`;
      if (state.currentView === "library") renderLibrary();
    }
  }

  function setListBackupStatus(message, isError = false) {
    state.listBackup.status = message;
    state.listBackup.isError = isError;
  }

  function exportSavedList() {
    if (!requireUser("A saját lista exportálásához jelentkezz be.")) return;
    try {
      if (!window.moviexListBackup) throw new Error("A listaexportáló modul nem érhető el.");
      const payload = window.moviexListBackup.buildExport(state.favorites);
      if (!payload.items.length) {
        setListBackupStatus("A saját lista üres, nincs mit exportálni.", true);
        renderLibrary();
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
      setListBackupStatus(`${payload.items.length} cím exportálva.`);
      toast("A lista mentése letöltve.");
    } catch (error) {
      setListBackupStatus(error.message || "A lista nem exportálható.", true);
      toast(error.message || "A lista nem exportálható.");
    }
    if (state.currentView === "library") renderLibrary();
  }

  async function importSavedListFile(file) {
    if (!state.user || state.listBackup.busy || !file) return;
    const accountButton = byId("account-trigger");
    const wasAccountButtonDisabled = accountButton.disabled;
    try {
      if (!window.moviexListBackup) throw new Error("A listaimportáló modul nem érhető el.");
      if (!Number.isFinite(file.size) || file.size > 5 * 1024 * 1024) {
        throw new Error("Az importfájl legfeljebb 5 MB lehet.");
      }
      const items = window.moviexListBackup.parseImport(await file.text());
      const importingUser = String(state.user.id ?? state.user.email ?? "");
      let imported = 0;
      let failed = 0;
      let firstError = "";
      state.listBackup.busy = true;
      state.listBackup.processed = 0;
      state.listBackup.total = items.length;
      setListBackupStatus(`Importálás: 0 / ${items.length} cím…`);
      accountButton.disabled = true;
      if (state.currentView === "library") renderLibrary();

      for (let index = 0; index < items.length; index += 4) {
        const currentUser = state.user;
        if (!currentUser || String(currentUser.id ?? currentUser.email ?? "") !== importingUser) {
          failed += items.length - index;
          firstError = "A fiók megváltozott, ezért az importálás leállt.";
          break;
        }
        const batch = items.slice(index, index + 4);
        const results = await Promise.allSettled(batch.map(async (item) => {
          const result = await invoke("api_add_favorite", {
            mediaType: item.mediaType,
            tmdbId: item.tmdbId,
            record: item
          });
          return normalizeTitle(result?.favorite) || item;
        }));
        results.forEach((result, batchIndex) => {
          if (result.status === "fulfilled") {
            const saved = result.value;
            state.favorites = [
              saved,
              ...state.favorites.filter((entry) => titleKey(entry) !== titleKey(saved))
            ];
            imported++;
          } else {
            failed++;
            if (!firstError) firstError = result.reason?.message || "Egy cím mentése nem sikerült.";
          }
        });
        state.listBackup.processed = Math.min(index + batch.length, items.length);
        setListBackupStatus(`Importálás: ${state.listBackup.processed} / ${items.length} cím…`);
        if (state.currentView === "library") renderLibrary();
      }

      const message = `${imported} cím importálva${failed ? `, ${failed} nem sikerült` : ""}.${firstError ? ` ${firstError}` : ""}`;
      setListBackupStatus(message, failed > 0);
      toast(message);
    } catch (error) {
      setListBackupStatus(error.message || "A lista importálása nem sikerült.", true);
      toast(error.message || "A lista importálása nem sikerült.");
    } finally {
      state.listBackup.busy = false;
      accountButton.disabled = wasAccountButtonDisabled;
      if (state.currentView === "library") renderLibrary();
    }
  }

  function bindSharedListControls() {
    byId("page-content").querySelector('[data-action="shared-list-create"]')
      ?.addEventListener("click", () => void createSharedList());
    byId("page-content").querySelector('[data-action="shared-list-copy"]')
      ?.addEventListener("click", () => void copySharedListUrl());
    byId("page-content").querySelector('[data-action="shared-list-delete"]')
      ?.addEventListener("click", () => void deleteSharedList());
    byId("page-content").querySelector("#shared-list-open-form")
      ?.addEventListener("submit", (event) => {
        event.preventDefault();
        void openSharedList(event.currentTarget.elements.token.value);
      });
  }

  function renderLibrary() {
    byId("status-view").hidden = true;
    byId("page-content").hidden = false;
    if (!state.user) {
      byId("page-content").innerHTML = `<section class="search-results library-view">
        <p class="eyebrow">SAJÁT LISTA</p>
        <h1>Saját lista és folytatás</h1>
        <p class="empty-state">Jelentkezz be, hogy lásd a mentett kedvenceidet, a folytatásokat és a megnézett epizódokat.</p>
        <p class="center-actions"><button class="button primary" type="button" data-action="open-login">Bejelentkezés</button></p>
        ${sharedListSectionMarkup()}
      </section>`;
      bindImages();
      bindTitleButtons();
      bindSharedListControls();
      return;
    }
    const progress = state.watch.progress;
    const watchedCount = state.watch.watchedEpisodes.length;
    const filteredFavorites = state.libraryFilter === "all"
      ? state.favorites
      : state.favorites.filter((entry) => entry.listStatus === state.libraryFilter);
    const filters = [
      ["all", "Összes", state.favorites.length],
      ["want-to-watch", "Szeretném megnézni", state.favorites.filter((entry) => entry.listStatus === "want-to-watch").length],
      ["watching", "Nézem", state.favorites.filter((entry) => entry.listStatus === "watching").length],
      ["watched", "Megnézve", state.favorites.filter((entry) => entry.listStatus === "watched").length]
    ];
    byId("page-content").innerHTML = `<section class="search-results library-view">
      <p class="eyebrow">SAJÁT LISTA</p>
      <h1>Saját lista és folytatás</h1>
      <div class="stats-row">
        <div class="stat-card"><strong>${state.favorites.length}</strong><span>mentett cím</span></div>
        <div class="stat-card"><strong>${progress.length}</strong><span>folyamatban lévő lejátszás</span></div>
        <div class="stat-card"><strong>${watchedCount}</strong><span>megnézett epizód</span></div>
      </div>
      <div class="library-toolbar">
        <button class="button" type="button" data-action="refresh-library">Frissítés</button>
        ${progress.length ? '<button class="text-button" type="button" data-action="clear-progress">Összes folytatás törlése</button>' : ""}
        <button class="button" type="button" data-action="list-export"${state.listBackup.busy ? " disabled" : ""}>Lista exportálása</button>
        <button class="button" type="button" data-action="list-import"${state.listBackup.busy ? " disabled" : ""}>Lista importálása</button>
        <input id="list-import-file" type="file" accept="application/json,.json" hidden>
      </div>
      <p id="list-backup-status" class="list-backup-status${state.listBackup.isError ? " is-error" : ""}" role="status" aria-live="polite"${state.listBackup.status ? "" : " hidden"}>${escapeHtml(state.listBackup.status)}</p>
      <h2 class="library-heading">Folytatás</h2>
      ${progress.length
        ? `<div class="search-grid">${progress.map(continueCardMarkup).join("")}</div>`
        : '<p class="empty-state">Jelenleg nincs mentett folytatás.</p>'}
      <h2 class="library-heading">Mentett címek</h2>
      <div class="chip-row filter-row">${filters.map(([value, label, count]) =>
        `<button class="info-chip chip-button${state.libraryFilter === value ? " active" : ""}" type="button" data-library-filter="${value}">${escapeHtml(label)} (${count})</button>`).join("")}</div>
      ${filteredFavorites.length
        ? `<div class="search-grid">${filteredFavorites.map(favoriteCardMarkup).join("")}</div>`
        : `<p class="empty-state">${state.favorites.length ? "Ebben a szűrőben nincs cím." : "Még nincs mentett címed. Nyiss meg egy adatlapot, és add a saját listádhoz."}</p>`}
      ${sharedListSectionMarkup()}
    </section>`;
    bindImages();
    bindTitleButtons();
    byId("page-content").querySelector('[data-action="refresh-library"]')?.addEventListener("click", () => {
      void loadPersonalState(false).then(() => { if (state.currentView === "library") renderLibrary(); });
    });
    byId("page-content").querySelectorAll('[data-action="clear-progress"]').forEach((button) => {
      button.addEventListener("click", () => void clearAllProgress());
    });
    byId("page-content").querySelectorAll("[data-library-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.libraryFilter = button.dataset.libraryFilter || "all";
        renderLibrary();
      });
    });
    byId("page-content").querySelector('[data-action="list-export"]')
      ?.addEventListener("click", exportSavedList);
    byId("page-content").querySelector('[data-action="list-import"]')
      ?.addEventListener("click", () => byId("list-import-file").click());
    byId("page-content").querySelector("#list-import-file")
      ?.addEventListener("change", (event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void importSavedListFile(file);
      });
    bindSharedListControls();
  }

  function showMyReviews() {
    state.currentView = "reviews";
    updateActiveNavigation();
    renderMyReviews();
    if (state.user) void loadMyReviews();
  }

  function renderMyReviews() {
    byId("status-view").hidden = true;
    byId("page-content").hidden = false;
    if (!state.user) {
      byId("page-content").innerHTML = `<section class="search-results">
        <p class="eyebrow">ÉRTÉKELÉSEIM</p><h1>Saját értékeléseim</h1>
        <p class="empty-state">Jelentkezz be az értékeléseid megtekintéséhez.</p>
        <p class="center-actions"><button class="button primary" type="button" data-action="open-login">Bejelentkezés</button></p>
      </section>`;
      bindTitleButtons();
      return;
    }
    const items = state.myReviews.map((review) => {
      const key = `${review.mediaType}:${review.tmdbId}`;
      return `<article class="my-review-row">
        <div><strong>${escapeHtml(review.title || review.record?.title || "Cím")}</strong>
        <span class="muted">★ ${Number(review.rating) || 0}/10${review.comment ? ` · ${escapeHtml(review.comment)}` : ""}</span></div>
        <div class="review-form-actions">
          <button class="button" type="button" data-review-open="${escapeHtml(key)}">Adatlap</button>
          <button class="button" type="button" data-review-remove="${escapeHtml(key)}">Törlés</button>
        </div>
      </article>`;
    }).join("");
    byId("page-content").innerHTML = `<section class="search-results">
      <p class="eyebrow">ÉRTÉKELÉSEIM</p><h1>Saját értékeléseim</h1>
      ${state.myReviewsLoading ? '<p class="empty-state">Értékelések betöltése…</p>' : ""}
      ${state.myReviewsError ? `<p class="form-error" role="alert">${escapeHtml(state.myReviewsError)} <button class="text-button" type="button" data-reviews-list-retry>Újrapróbálás</button></p>` : ""}
      ${!state.myReviewsLoading && !state.myReviewsError && !state.myReviews.length ? '<p class="empty-state">Még nincs értékelésed. Nyiss meg egy film- vagy sorozat-adatlapot az értékeléshez.</p>' : ""}
      <div class="review-list">${items}</div>
    </section>`;
    byId("page-content").querySelector("[data-reviews-list-retry]")?.addEventListener("click", () => void loadMyReviews());
    byId("page-content").querySelectorAll("[data-review-open]").forEach((button) => {
      button.addEventListener("click", () => openReviewDetails(button.dataset.reviewOpen));
    });
    byId("page-content").querySelectorAll("[data-review-remove]").forEach((button) => {
      button.addEventListener("click", () => void deleteReviewFromList(button.dataset.reviewRemove));
    });
  }

  async function loadMyReviews() {
    if (!state.user) return;
    state.myReviewsLoading = true;
    state.myReviewsError = "";
    renderMyReviews();
    try {
      const result = await invoke("api_get_my_reviews");
      state.myReviews = Array.isArray(result?.reviews) ? result.reviews : [];
    } catch (error) {
      state.myReviewsError = error.message || "Az értékeléseid nem tölthetők be.";
    } finally {
      state.myReviewsLoading = false;
      if (state.currentView === "reviews") renderMyReviews();
    }
  }

  function openReviewDetails(key) {
    const review = state.myReviews.find((entry) => `${entry.mediaType}:${entry.tmdbId}` === key);
    if (!review) return;
    const record = {
      ...(review.record && typeof review.record === "object" ? review.record : {}),
      key,
      mediaType: review.mediaType,
      tmdbId: Number(review.tmdbId),
      title: review.title || review.record?.title || "Cím",
      type: review.mediaType === "movie" ? "Film" : "Sorozat"
    };
    state.addedTitles = uniqueTitles([...state.addedTitles, record]);
    openDetails(key);
  }

  async function deleteReviewFromList(key) {
    const review = state.myReviews.find((entry) => `${entry.mediaType}:${entry.tmdbId}` === key);
    if (!review || !window.confirm(`Biztosan törlöd a(z) „${review.title}” értékelésedet?`)) return;
    try {
      await invoke("api_delete_review", { mediaType: review.mediaType, tmdbId: Number(review.tmdbId) });
      state.myReviews = state.myReviews.filter((entry) => `${entry.mediaType}:${entry.tmdbId}` !== key);
      if (state.details.key === key) void loadTitleReviews(state.details.requestId);
      renderMyReviews();
      toast("Az értékelés törölve.");
    } catch (error) {
      toast(error.message || "Az értékelés nem törölhető.");
    }
  }

  async function loadAddedCatalog() {
    state.currentView = "added";
    updateActiveNavigation();
    setStatus("Hozzáadott címek betöltése…");
    try {
      const result = await invoke("api_get_added_catalog");
      state.addedTitles = Array.isArray(result?.titles) ? result.titles.filter(normalizeTitle) : [];
      byId("status-view").hidden = true;
      byId("page-content").hidden = false;
      byId("page-content").innerHTML = `<section class="search-results">
        <p class="eyebrow">KATALÓGUS</p>
        <h1>Hozzáadott címek</h1>
        <p class="muted">${state.addedTitles.length} saját vagy admin által hozzáadott cím</p>
        ${state.addedTitles.length
          ? `<div class="search-grid">${state.addedTitles.map(cardMarkup).join("")}</div>`
          : '<p class="empty-state">Még nincs hozzáadott cím a szerveren.</p>'}
      </section>`;
      bindImages();
      bindTitleButtons();
    } catch (error) {
      setStatus(`A hozzáadott címek nem tölthetők be. ${error.message || error}`, true, () => void loadAddedCatalog());
    }
  }

  function filterToolbarMarkup(titles) {
    const filters = state.catalogFilters;
    const genres = [...new Set([
      ...titles.flatMap((title) =>
        Array.isArray(title.genres) ? title.genres.filter((genre) => typeof genre === "string" && genre.trim()) : []),
      ...(filters.genre ? [filters.genre] : [])
    ])]
      .sort((left, right) => left.localeCompare(right, "hu"));
    const years = [...new Set([
      ...titles.map((title) => String(title.year || "").slice(0, 4))
        .filter((year) => /^\d{4}$/.test(year)),
      ...(filters.year ? [filters.year] : [])
    ])].sort((left, right) => right.localeCompare(left));
    return `<div class="library-toolbar catalog-toolbar" aria-label="Katalógusszűrők">
      <label>Műfaj <select data-catalog-filter="genre"><option value="">Minden műfaj</option>${genres.map((genre) =>
        `<option value="${escapeHtml(genre)}"${filters.genre === genre ? " selected" : ""}>${escapeHtml(genre)}</option>`).join("")}</select></label>
      <label>Év <select data-catalog-filter="year"><option value="">Bármelyik év</option>${years.map((year) =>
        `<option value="${year}"${filters.year === year ? " selected" : ""}>${year}</option>`).join("")}</select></label>
      <label>Minimum pont <select data-catalog-filter="minRating">
        <option value="0"${Number(filters.minRating) === 0 ? " selected" : ""}>Mind</option>
        ${[6, 7, 8].map((rating) => `<option value="${rating}"${Number(filters.minRating) === rating ? " selected" : ""}>${rating}+</option>`).join("")}
      </select></label>
      <label>Rendezés <select data-catalog-filter="sort">
        <option value="popular"${filters.sort === "popular" ? " selected" : ""}>Népszerűség</option>
        <option value="title"${filters.sort === "title" ? " selected" : ""}>Cím</option>
        <option value="rating"${filters.sort === "rating" ? " selected" : ""}>Értékelés</option>
        <option value="year"${filters.sort === "year" ? " selected" : ""}>Megjelenés</option>
      </select></label>
    </div><p class="muted">A szűrők az eddig betöltött találatokra vonatkoznak. Tölts be további oldalakat a teljes katalógusrész böngészéséhez.</p>`;
  }

  function applyCatalogFilters(titles) {
    const filters = state.catalogFilters;
    const filtered = titles.filter((title) => {
      if (filters.genre && !(Array.isArray(title.genres) &&
          title.genres.some((genre) => String(genre).toLocaleLowerCase("hu") === filters.genre.toLocaleLowerCase("hu")))) return false;
      if (filters.year && String(title.year || "").slice(0, 4) !== filters.year) return false;
      const rating = Number(String(title.rating || "").replace(",", "."));
      return !filters.minRating || (Number.isFinite(rating) && rating >= Number(filters.minRating));
    });
    if (filters.sort === "title") filtered.sort((left, right) => left.title.localeCompare(right.title, "hu"));
    if (filters.sort === "rating") filtered.sort((left, right) =>
      Number(String(right.rating || "").replace(",", ".")) - Number(String(left.rating || "").replace(",", ".")));
    if (filters.sort === "year") filtered.sort((left, right) =>
      String(right.year || "").localeCompare(String(left.year || "")));
    return filtered;
  }

  function bindCatalogFilters(render) {
    byId("page-content").querySelectorAll("[data-catalog-filter]").forEach((select) => {
      select.addEventListener("change", () => {
        state.catalogFilters[select.dataset.catalogFilter] = select.dataset.catalogFilter === "minRating"
          ? Number(select.value) || 0
          : select.value;
        render();
      });
    });
  }

  function renderCatalogView() {
    const catalog = state.catalog;
    const heading = catalog.mediaType === "movie" ? "Filmek" : "Sorozatok";
    const visibleTitles = applyCatalogFilters(catalog.titles);
    byId("status-view").hidden = true;
    byId("page-content").hidden = false;
    const hasMore = catalog.page < catalog.totalPages;
    byId("page-content").innerHTML = `<section class="search-results">
      <p class="eyebrow">KATALÓGUS</p>
      <h1>${heading}</h1>
      <p class="muted">${catalog.totalResults ? `${catalog.totalResults} cím · ` : ""}${catalog.page}. / ${catalog.totalPages} oldal</p>
      ${filterToolbarMarkup(catalog.titles)}
      ${visibleTitles.length
        ? `<div class="search-grid">${visibleTitles.map(cardMarkup).join("")}</div>`
        : '<p class="empty-state">Nincs megjeleníthető cím.</p>'}
      ${hasMore ? `<p class="center-actions"><button class="button" id="catalog-load-more" type="button"${catalog.loading ? " disabled" : ""}>${catalog.loading ? "Betöltés…" : "További címek betöltése"}</button></p>` : ""}
    </section>`;
    bindImages();
    bindTitleButtons();
    bindCatalogFilters(renderCatalogView);
    byId("catalog-load-more")?.addEventListener("click", () =>
      void loadCatalog(catalog.mediaType, catalog.page + 1, true));
  }

  async function loadCatalog(mediaType, page = 1, append = false) {
    state.currentView = mediaType === "movie" ? "movies" : "series";
    updateActiveNavigation();
    if (!append) {
      state.catalog = { mediaType, page: 1, totalPages: 1, totalResults: 0, titles: [], loading: true };
      setStatus("Katalógus betöltése…");
    } else {
      state.catalog.loading = true;
      renderCatalogView();
    }
    try {
      const result = await invoke("api_get_catalog", { mediaType, page });
      const titles = Array.isArray(result?.results) ? result.results.filter(normalizeTitle) : [];
      state.catalog = {
        mediaType,
        page: Number(result?.page) || page,
        totalPages: Math.max(1, Number(result?.totalPages) || 1),
        totalResults: Math.max(0, Number(result?.totalResults) || 0),
        titles: append ? uniqueTitles([...state.catalog.titles, ...titles]) : uniqueTitles(titles),
        loading: false
      };
      const scrollY = window.scrollY;
      renderCatalogView();
      if (append) window.scrollTo({ top: scrollY });
    } catch (error) {
      state.catalog.loading = false;
      if (append) {
        renderCatalogView();
        toast(error.message || "A további címek nem tölthetők be.");
      } else {
        setStatus(`A katalógus nem tölthető be. ${error.message || error}`, true,
          () => void loadCatalog(mediaType, page, false));
      }
    }
  }

  function recordRecentSearch(query) {
    const normalized = query.trim();
    if (normalized.length < 2) return;
    state.recentSearches = [
      normalized,
      ...state.recentSearches.filter((entry) => entry.toLocaleLowerCase("hu") !== normalized.toLocaleLowerCase("hu"))
    ].slice(0, 8);
    writeStorage(STORAGE_RECENT, JSON.stringify(state.recentSearches));
  }

  function renderSearchView() {
    const search = state.search;
    const visibleTitles = applyCatalogFilters(search.titles);
    byId("status-view").hidden = true;
    byId("page-content").hidden = false;
    const hasMore = search.page < search.totalPages;
    byId("page-content").innerHTML = `<section class="search-results">
      <p class="eyebrow">KERESÉS</p>
      <h1>Találatok: ${escapeHtml(search.query)}</h1>
      <p class="muted">${search.totalResults ? `${search.totalResults} találat · ` : ""}${search.page}. / ${search.totalPages} oldal</p>
      ${filterToolbarMarkup(search.titles)}
      ${visibleTitles.length
        ? `<div class="search-grid">${visibleTitles.map(cardMarkup).join("")}</div>`
        : '<p class="empty-state">Nincs találat. Próbálj másik keresést.</p>'}
      ${hasMore ? `<p class="center-actions"><button class="button" id="search-load-more" type="button"${search.loading ? " disabled" : ""}>${search.loading ? "Betöltés…" : "További találatok"}</button></p>` : ""}
    </section>`;
    bindImages();
    bindTitleButtons();
    bindCatalogFilters(renderSearchView);
    byId("search-load-more")?.addEventListener("click", () =>
      void searchTitles(search.query, search.page + 1, true));
  }

  async function searchTitles(query, page = 1, append = false) {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      if (state.currentView === "search") showHome();
      return;
    }
    state.currentView = "search";
    updateActiveNavigation();
    if (!append) {
      state.searchGeneration++;
      state.search = { query: trimmed, page: 1, totalPages: 1, totalResults: 0, titles: [], loading: true };
      setStatus("Keresés…");
    } else {
      state.search.loading = true;
      renderSearchView();
    }
    const generation = state.searchGeneration;
    try {
      const result = await invoke("api_search", { query: trimmed, page });
      if (generation !== state.searchGeneration) return;
      if (byId("search-input").value.trim() !== trimmed) return;
      const titles = Array.isArray(result?.results) ? result.results.filter(normalizeTitle) : [];
      state.search = {
        query: trimmed,
        page: Number(result?.page) || page,
        totalPages: Math.max(1, Number(result?.totalPages) || 1),
        totalResults: Math.max(0, Number(result?.totalResults) || 0),
        titles: append ? uniqueTitles([...state.search.titles, ...titles]) : uniqueTitles(titles),
        loading: false
      };
      if (page === 1) recordRecentSearch(trimmed);
      const scrollY = window.scrollY;
      renderSearchView();
      if (append) window.scrollTo({ top: scrollY });
    } catch (error) {
      if (generation !== state.searchGeneration) return;
      state.search.loading = false;
      if (append) {
        renderSearchView();
        toast(error.message || "A keresés nem sikerült.");
      } else {
        setStatus(`A keresés nem sikerült. ${error.message || error}`, true,
          () => void searchTitles(trimmed, 1, false));
      }
    }
  }

  function renderProviderBrowser() {
    const browse = state.providerBrowse;
    const selectedProvider = browse.providers.find((provider) => Number(provider.id) === Number(browse.providerId));
    byId("status-view").hidden = true;
    byId("page-content").hidden = false;
    byId("page-content").innerHTML = `<section class="provider-browser">
      <p class="eyebrow">STREAMING</p>
      <h1>Szolgáltatók katalógusa</h1>
      <p class="muted">${browse.region ? `Elérhetőség a(z) ${escapeHtml(browse.region)} régióban.` : "A szolgáltatók az API beállított régiója szerint jelennek meg."}</p>
      <div class="provider-filters">
        <label for="provider-media-type">Tartalom</label>
        <select id="provider-media-type">
          <option value="all"${browse.mediaType === "all" ? " selected" : ""}>Film és sorozat</option>
          <option value="movie"${browse.mediaType === "movie" ? " selected" : ""}>Filmek</option>
          <option value="tv"${browse.mediaType === "tv" ? " selected" : ""}>Sorozatok</option>
        </select>
        ${selectedProvider ? `<span class="info-chip">${escapeHtml(selectedProvider.name)}</span>` : ""}
      </div>
      ${browse.loading ? '<p class="empty-state">Szolgáltatók betöltése…</p>' : ""}
      ${browse.error ? `<p class="form-error" role="alert">${escapeHtml(browse.error)} <button class="text-button" type="button" data-provider-retry>Újrapróbálás</button></p>` : ""}
      ${browse.providers.length ? `<div class="provider-grid">${browse.providers.map((provider) => {
        const logo = assetUrl(provider.logoPath, "w92");
        return `<button class="provider-card${Number(provider.id) === Number(browse.providerId) ? " active" : ""}" type="button" data-provider-id="${Number(provider.id)}" aria-pressed="${Number(provider.id) === Number(browse.providerId)}">
          ${logo ? `<img class="provider-logo" loading="lazy" src="${escapeHtml(logo)}" alt="">` : ""}
          <span>${escapeHtml(provider.name)}</span>
        </button>`;
      }).join("")}</div>` : ""}
      ${!browse.loading && !browse.error && !browse.providers.length ? '<p class="empty-state">Ehhez a régióhoz nem érkezett szolgáltatólista.</p>' : ""}
      ${selectedProvider ? `<section class="provider-titles">
        <div class="section-heading"><h2>${escapeHtml(selectedProvider.name)} · ${browse.mediaType === "tv" ? "Sorozatok" : browse.mediaType === "movie" ? "Filmek" : "Filmek és sorozatok"}</h2>
        <span>${browse.totalResults ? `${browse.totalResults} cím` : ""}</span></div>
        ${browse.titlesLoading && !browse.titles.length ? '<p class="empty-state">Címek betöltése…</p>' : ""}
        ${browse.titlesError ? `<p class="form-error" role="alert">${escapeHtml(browse.titlesError)} <button class="text-button" type="button" data-provider-titles-retry>Újrapróbálás</button></p>` : ""}
        ${browse.titles.length ? `<div class="search-grid">${browse.titles.map(cardMarkup).join("")}</div>` : ""}
        ${!browse.titlesLoading && !browse.titlesError && !browse.titles.length ? '<p class="empty-state">Ehhez a szolgáltatóhoz nem találhatók címek.</p>' : ""}
        ${browse.page < browse.totalPages ? `<p class="center-actions"><button class="button" type="button" data-provider-load-more${browse.titlesLoading ? " disabled" : ""}>${browse.titlesLoading ? "Betöltés…" : "További címek betöltése"}</button></p>` : ""}
      </section>` : '<p class="empty-state">Válassz szolgáltatót a hozzá tartozó filmek és sorozatok megtekintéséhez.</p>'}
    </section>`;
    bindImages();
    bindTitleButtons();
    byId("provider-media-type").addEventListener("change", (event) => {
      browse.mediaType = event.currentTarget.value;
      browse.page = 0;
      browse.titles = [];
      browse.titlesError = "";
      renderProviderBrowser();
      if (browse.providerId !== null) void loadProviderTitles(1, false);
    });
    byId("page-content").querySelectorAll("[data-provider-id]").forEach((button) => {
      button.addEventListener("click", () => {
        const providerId = Number(button.dataset.providerId);
        if (!Number.isSafeInteger(providerId)) return;
        browse.providerId = providerId;
        browse.page = 0;
        browse.titles = [];
        browse.titlesError = "";
        void loadProviderTitles(1, false);
      });
    });
    byId("page-content").querySelector("[data-provider-retry]")?.addEventListener("click", () => void loadProviders(true));
    byId("page-content").querySelector("[data-provider-titles-retry]")?.addEventListener("click", () => void loadProviderTitles(1, false));
    byId("page-content").querySelector("[data-provider-load-more]")?.addEventListener("click", () =>
      void loadProviderTitles(browse.page + 1, true));
  }

  async function showProviderBrowser() {
    state.currentView = "providers";
    updateActiveNavigation();
    renderProviderBrowser();
    if (!state.providerBrowse.providers.length && !state.providerBrowse.loading) {
      await loadProviders();
    }
  }

  async function loadProviders(force = false) {
    const browse = state.providerBrowse;
    if (browse.loading || (browse.providers.length && !force)) return;
    browse.loading = true;
    browse.error = "";
    renderProviderBrowser();
    try {
      const result = await invoke("api_get_providers", { mediaType: "all" });
      browse.providers = Array.isArray(result?.providers)
        ? result.providers.filter((provider) =>
          Number.isSafeInteger(Number(provider?.id)) && Number(provider.id) > 0 &&
          typeof provider.name === "string" && provider.name.trim())
          .map((provider) => ({
            id: Number(provider.id),
            name: provider.name.trim(),
            logoPath: typeof provider.logoPath === "string" ? provider.logoPath : ""
          }))
        : [];
      browse.region = typeof result?.region === "string" ? result.region : "";
    } catch (error) {
      browse.error = error.message || "A szolgáltatók nem tölthetők be.";
    } finally {
      browse.loading = false;
      if (state.currentView === "providers") renderProviderBrowser();
    }
  }

  async function loadProviderTitles(page, append) {
    const browse = state.providerBrowse;
    if (!Number.isSafeInteger(Number(browse.providerId)) || browse.titlesLoading) return;
    browse.titlesLoading = true;
    browse.titlesError = "";
    if (!append) {
      browse.page = 0;
      browse.titles = [];
      browse.totalPages = 1;
      browse.totalResults = 0;
    }
    renderProviderBrowser();
    try {
      const result = await invoke("api_get_provider_titles", {
        providerId: browse.providerId,
        mediaType: browse.mediaType,
        page
      });
      const titles = Array.isArray(result?.results) ? result.results.filter(normalizeTitle) : [];
      browse.page = Number(result?.page) || page;
      browse.totalPages = Math.max(1, Number(result?.totalPages) || 1);
      browse.totalResults = Math.max(0, Number(result?.totalResults) || 0);
      browse.titles = append ? uniqueTitles([...browse.titles, ...titles]) : uniqueTitles(titles);
    } catch (error) {
      browse.titlesError = error.message || "A szolgáltató címei nem tölthetők be.";
    } finally {
      browse.titlesLoading = false;
      if (state.currentView === "providers") renderProviderBrowser();
    }
  }

  function setDetailsBackdrop(path) {
    const backdrop = assetUrl(path, "w780");
    const container = byId("details-backdrop");
    container.replaceChildren();
    if (!backdrop) return;
    const image = document.createElement("img");
    image.src = backdrop;
    image.alt = "";
    image.addEventListener("error", () => image.remove(), { once: true });
    container.append(image);
  }

  function buildRecordFromDetails(details, mediaType, tmdbId, fallback = null) {
    const record = {
      key: `${mediaType}:${tmdbId}`,
      tmdbId,
      mediaType,
      type: mediaType === "movie" ? "Film" : "Sorozat",
      isCustom: details?.isCustom === true || fallback?.isCustom === true,
      title: String(details?.title || fallback?.title || "Cím"),
      year: /^\d{4}/.test(details?.releaseDate || "")
        ? details.releaseDate.slice(0, 4) : (fallback?.year || ""),
      genres: Array.isArray(details?.genres)
        ? details.genres.filter((entry) => typeof entry === "string").slice(0, 12)
        : (fallback?.genres || []),
      rating: typeof details?.rating === "string" && details.rating ? details.rating : (fallback?.rating || "—"),
      description: typeof details?.overview === "string" ? details.overview : (fallback?.description || ""),
      posterPath: typeof details?.posterPath === "string" ? details.posterPath : (fallback?.posterPath || ""),
      backdropPath: typeof details?.backdropPath === "string" ? details.backdropPath : (fallback?.backdropPath || ""),
      listStatus: "want-to-watch"
    };
    if (mediaType === "tv" && Array.isArray(details?.seasons)) {
      record.seasons = details.seasons
        .map((season) => ({
          seasonNumber: Number(season.seasonNumber),
          name: typeof season.name === "string" ? season.name : "",
          episodeCount: Number(season.episodeCount) || 0,
          airDate: typeof season.airDate === "string" ? season.airDate : "",
          posterPath: typeof season.posterPath === "string" ? season.posterPath : "",
          episodes: Array.isArray(season.episodes)
            ? season.episodes.map((episode) => ({
              episodeNumber: Number(episode.episodeNumber),
              name: typeof episode.name === "string" ? episode.name : "",
              overview: typeof episode.overview === "string" ? episode.overview : "",
              airDate: typeof episode.airDate === "string" ? episode.airDate : "",
              runtime: Number(episode.runtime) || 0
            }))
            : []
        }))
        .filter((season) => Number.isSafeInteger(season.seasonNumber) && season.seasonNumber >= 0);
    }
    return record;
  }

  function renderDetailsReviews() {
    const details = state.details;
    const container = byId("details-reviews");
    if (!details.key || details.loading) {
      container.replaceChildren();
      return;
    }
    if (details.reviewsLoading) {
      container.innerHTML = '<h3 id="details-reviews-title">Közösségi értékelések</h3><p class="muted">Értékelések betöltése…</p>';
      return;
    }
    if (details.reviewsError) {
      container.innerHTML = `<h3 id="details-reviews-title">Közösségi értékelések</h3>
        <p class="form-error" role="alert">${escapeHtml(details.reviewsError)}</p>
        <button class="button" type="button" data-reviews-retry>Újrapróbálás</button>`;
      container.querySelector("[data-reviews-retry]")?.addEventListener("click", () => void loadTitleReviews(details.requestId));
      return;
    }
    const data = details.reviews || { reviews: [], reviewCount: 0, averageRating: 0, ownReview: null };
    const ownReview = data.ownReview || null;
    const summary = data.reviewCount
      ? `★ ${Number(data.averageRating).toFixed(1)} · ${Number(data.reviewCount)} értékelés`
      : "Még nincs értékelés";
    const reviews = Array.isArray(data.reviews) ? data.reviews : [];
    const reviewItems = reviews.length
      ? reviews.map((review) => {
        const date = new Date(review.updatedAt || review.createdAt || "");
        const dateLabel = Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("hu-HU");
        return `<article class="review-item">
          <div class="review-heading"><strong>${escapeHtml(review.author || "MovieX-felhasználó")}</strong><span class="review-rating">★ ${Number(review.rating) || 0}/10</span></div>
          ${dateLabel ? `<small class="review-date">${escapeHtml(dateLabel)}</small>` : ""}
          ${review.comment ? `<p class="review-comment">${escapeHtml(review.comment)}</p>` : ""}
        </article>`;
      }).join("")
      : '<p class="muted">Legyél te az első, aki értékeli ezt a címet.</p>';
    const form = state.user
      ? `<form id="details-review-form" class="review-form">
          <label for="details-review-rating">Értékelés</label>
          <select id="details-review-rating" name="rating" required>${Array.from({ length: 10 }, (_, index) => 10 - index).map((rating) =>
        `<option value="${rating}"${Number(ownReview?.rating || 8) === rating ? " selected" : ""}>${rating}/10</option>`).join("")}</select>
          <label for="details-review-comment">Vélemény (nem kötelező)</label>
          <textarea id="details-review-comment" name="comment" maxlength="1000" placeholder="Legfeljebb 1000 karakter"></textarea>
          <div class="review-form-actions"><button class="button primary" type="submit">${ownReview ? "Értékelés frissítése" : "Értékelés mentése"}</button>
          ${ownReview ? '<button class="button" type="button" data-review-delete>Saját értékelés törlése</button>' : ""}</div>
          <p class="form-error" id="details-review-error" role="alert"></p>
        </form>`
      : '<p class="muted">Értékelés írásához jelentkezz be.</p><button class="button" type="button" data-review-login>Bejelentkezés</button>';
    container.innerHTML = `<h3 id="details-reviews-title">Közösségi értékelések</h3>
      <p class="muted">${escapeHtml(summary)}</p><div class="review-list">${reviewItems}</div>${form}`;
    container.querySelector("[data-review-login]")?.addEventListener("click", () => {
      byId("details-dialog").close();
      byId("account-dialog").showModal();
      void renderTurnstile();
    });
    container.querySelector("#details-review-form")?.addEventListener("submit", (event) => void saveTitleReview(event));
    container.querySelector("[data-review-delete]")?.addEventListener("click", () => void deleteTitleReview());
  }

  async function loadTitleReviews(requestId = state.details.requestId) {
    const details = state.details;
    if (!details.key || requestId !== details.requestId) return;
    details.reviewsLoading = true;
    details.reviewsError = "";
    renderDetailsReviews();
    try {
      const result = await invoke("api_get_title_reviews", {
        mediaType: details.mediaType,
        tmdbId: details.tmdbId
      });
      if (requestId !== state.details.requestId) return;
      details.reviews = {
        reviews: Array.isArray(result?.reviews) ? result.reviews : [],
        reviewCount: Math.max(0, Number(result?.reviewCount) || 0),
        averageRating: Math.max(0, Number(result?.averageRating) || 0),
        ownReview: result?.ownReview && typeof result.ownReview === "object" ? result.ownReview : null
      };
    } catch (error) {
      if (requestId !== state.details.requestId) return;
      details.reviewsError = error.message || "Az értékelések nem tölthetők be.";
    } finally {
      if (requestId === state.details.requestId) {
        details.reviewsLoading = false;
        renderDetailsReviews();
      }
    }
  }

  async function saveTitleReview(event) {
    event.preventDefault();
    if (!requireUser("Értékelés írásához jelentkezz be a MovieX-fiókodba.")) return;
    const details = state.details;
    if (!details.record) return;
    const form = new FormData(event.currentTarget);
    const submit = event.currentTarget.querySelector('[type="submit"]');
    const errorElement = byId("details-review-error");
    submit.disabled = true;
    errorElement.textContent = "";
    try {
      await invoke("api_save_review", {
        mediaType: details.mediaType,
        tmdbId: details.tmdbId,
        title: details.record.title,
        rating: Number(form.get("rating")),
        comment: String(form.get("comment") || ""),
        record: details.record
      });
      await loadTitleReviews(details.requestId);
      toast("Az értékelés mentve.");
    } catch (error) {
      errorElement.textContent = error.message || "Az értékelés nem menthető.";
    } finally {
      if (submit.isConnected) submit.disabled = false;
    }
  }

  async function deleteTitleReview() {
    if (!requireUser("Értékelés törléséhez jelentkezz be.")) return;
    const details = state.details;
    if (!details.key || !details.reviews?.ownReview) return;
    if (!window.confirm("Biztosan törlöd a saját értékelésedet?")) return;
    try {
      await invoke("api_delete_review", { mediaType: details.mediaType, tmdbId: details.tmdbId });
      await loadTitleReviews(details.requestId);
      toast("A saját értékelés törölve.");
    } catch (error) {
      toast(error.message || "Az értékelés nem törölhető.");
    }
  }

  function renderDetails() {
    const details = state.details;
    if (!details.key) return;
    if (details.loading || !details.data) {
      byId("details-reviews").replaceChildren();
      if (details.error) {
        byId("details-title").textContent = findTitle(details.key)?.title || "Részletek";
        byId("details-meta").textContent = "";
        byId("details-description").textContent = details.error;
        byId("details-actions").replaceChildren();
        byId("details-extra").innerHTML = `<p class="empty-state">Az adatlap nem tölthető be.<br><button class="button" type="button" data-details-retry>Újrapróbálás</button></p>`;
        byId("details-seasons").hidden = true;
        byId("details-extra").querySelector("[data-details-retry]")?.addEventListener("click", () => {
          details.error = "";
          details.loading = true;
          byId("details-description").textContent = "Részletek betöltése…";
          byId("details-extra").innerHTML = '<p class="empty-state">A cím adatlapjának betöltése…</p>';
          void fetchDetailsData(details.requestId);
        });
      } else {
        byId("details-actions").replaceChildren();
        byId("details-extra").innerHTML = '<p class="empty-state">A cím adatlapjának betöltése…</p>';
        byId("details-reviews").replaceChildren();
        byId("details-seasons").hidden = true;
      }
      return;
    }
    const data = details.data;
    const record = details.record || buildRecordFromDetails(data, details.mediaType, details.tmdbId);
    const progress = findTitleProgress(details.key);
    const playLabel = details.mediaType === "movie"
      ? (progress && progress.positionSeconds > 5 ? "Folytatás" : "Lejátszás")
      : (progress && progress.seasonNumber !== null && progress.seasonNumber !== undefined ? "Folytatás" : "Lejátszás");
    const metaParts = [
      record.type,
      record.year,
      data.rating ? `★ ${data.rating}` : "",
      data.runtime ? `${data.runtime} perc` : "",
      record.genres.slice(0, 3).join(", ")
    ].filter(Boolean);
    byId("details-title").textContent = record.title;
    byId("details-meta").textContent = metaParts.join(" · ");
    byId("details-description").textContent = record.description || "Ehhez a címhez nincs leírás.";

    byId("details-actions").innerHTML = `
      <button class="button primary" type="button" data-details-action="play">▶ ${playLabel}</button>
      <button class="button" type="button" data-details-action="favorite" aria-pressed="${details.favorite ? "true" : "false"}">${details.favorite ? "★ Saját listán" : "☆ Saját listához"}</button>
      ${details.mediaType === "tv" ? '<button class="button" type="button" data-details-action="title-play">Cím-szintű források</button>' : ""}
      ${data.officialTrailer?.key ? '<button class="button" type="button" data-details-action="trailer">Előzetes</button>' : ""}
      ${progress ? '<button class="button" type="button" data-details-action="clear-progress">Folytatás törlése</button>' : ""}`;
    byId("details-actions").querySelector('[data-details-action="play"]')?.addEventListener("click", () => {
      if (!requireUser("A lejátszáshoz jelentkezz be a MovieX-fiókodba.")) return;
      if (details.mediaType === "movie") void playMovie();
      else void playResumeOrFirstEpisode();
    });
    byId("details-actions").querySelector('[data-details-action="favorite"]')?.addEventListener("click", () => void toggleFavorite());
    byId("details-actions").querySelector('[data-details-action="title-play"]')?.addEventListener("click", () => {
      if (!requireUser("A lejátszáshoz jelentkezz be a MovieX-fiókodba.")) return;
      if (!details.record) return;
      void openPlayer({
        mediaType: "tv",
        tmdbId: details.tmdbId,
        seasonNumber: null,
        episodeNumber: null,
        record: details.record,
        displayTitle: details.record.title
      });
    });
    byId("details-actions").querySelector('[data-details-action="trailer"]')?.addEventListener("click", () => openTrailer());
    byId("details-actions").querySelector('[data-details-action="clear-progress"]')?.addEventListener("click", () => void clearTitleProgress());

    const facts = [];
    if (data.isCustom) facts.push("Saját adatlap");
    if (data.numberOfSeasons) facts.push(`${data.numberOfSeasons} évad`);
    if (data.numberOfEpisodes) facts.push(`${data.numberOfEpisodes} epizód`);
    const infoChips = [
      ...facts.map((fact) => `<span class="info-chip">${escapeHtml(fact)}</span>`),
      ...record.genres.map((genre) => `<span class="info-chip">${escapeHtml(genre)}</span>`)
    ];
    const castMarkup = Array.isArray(data.cast) && data.cast.length
      ? `<section class="details-block"><h3>Szereplők</h3><div class="chip-row">${data.cast.map((person) =>
        `<span class="info-chip">${escapeHtml(person.name)}${person.character ? ` · ${escapeHtml(person.character)}` : ""}</span>`).join("")}</div></section>`
      : "";
    const crewMarkup = Array.isArray(data.crew) && data.crew.length
      ? `<section class="details-block"><h3>Alkotók</h3><div class="chip-row">${data.crew.map((person) =>
        `<span class="info-chip">${escapeHtml(person.name)} · ${escapeHtml(person.role)}</span>`).join("")}</div></section>`
      : "";
    const providerLabels = {
      flatrate: "Előfizetés", free: "Ingyenes", ads: "Reklámokkal", rent: "Kölcsönzés", buy: "Vásárlás"
    };
    const providers = data.watchProviders;
    const providerMarkup = providers
      ? `<section class="details-block"><h3>Streaming elérhetőség (${escapeHtml(providers.region || "")})</h3>
          <ul class="provider-list">${Object.entries(providerLabels).flatMap(([key, label]) =>
            (Array.isArray(providers[key]) ? providers[key] : []).length
              ? `<li><strong>${label}:</strong> ${providers[key].map((provider) => escapeHtml(provider.name)).join(", ")}</li>`
              : []).join("")}</ul>
          ${providers.link ? `<p class="muted">Részletek a TMDB oldalán: ${escapeHtml(providers.link)}</p>` : ""}
        </section>`
      : "";
    byId("details-extra").innerHTML = `
      ${infoChips.length ? `<div class="chip-row">${infoChips.join("")}</div>` : ""}
      ${castMarkup}
      ${crewMarkup}
      ${providerMarkup}
      <p class="muted details-hint">A lejátszási források a fő Lejátszás gombbal érhetők el; sorozatnál válassz évadot és epizódot.</p>`;
    renderDetailsReviews();

    const seasonSection = byId("details-seasons");
    if (details.mediaType !== "tv") {
      seasonSection.hidden = true;
      seasonSection.replaceChildren();
      return;
    }
    seasonSection.hidden = false;
    const seasons = Array.isArray(details.seasons) ? details.seasons : [];
    seasonSection.innerHTML = `
      <div class="details-section-heading"><h3>Évadok és epizódok</h3></div>
      ${seasons.length
        ? `<div class="season-picker" role="tablist" aria-label="Évadok">${seasons.map((season) =>
          `<button class="season-button${Number(season.seasonNumber) === Number(details.seasonNumber) ? " active" : ""}" type="button" role="tab" aria-selected="${Number(season.seasonNumber) === Number(details.seasonNumber) ? "true" : "false"}" data-season-number="${Number(season.seasonNumber)}">${escapeHtml(season.name || `${season.seasonNumber}. évad`)}<small>${Number(season.episodeCount) || 0} epizód</small></button>`).join("")}</div>`
        : '<p class="empty-state">Ehhez a sorozathoz nincs évadadat.</p>'}
      <div id="episode-panel" class="episode-panel">${seasons.length ? renderEpisodePanel() : ""}</div>`;
    seasonSection.querySelectorAll("[data-season-number]").forEach((button) => {
      button.addEventListener("click", () => {
        const seasonNumber = Number(button.dataset.seasonNumber);
        if (seasonNumber === Number(details.seasonNumber) && !details.seasonError) return;
        void loadSeason(seasonNumber);
      });
    });
    bindEpisodePanel();
  }

  function renderEpisodePanel() {
    const details = state.details;
    if (details.seasonLoading) return '<p class="empty-state">Epizódok betöltése…</p>';
    if (details.seasonError) {
      return `<div class="empty-state"><p>${escapeHtml(details.seasonError)}</p>
        <button class="button" type="button" data-action="retry-season">Újrapróbálás</button></div>`;
    }
    const episodes = details.seasonCache[details.seasonNumber];
    if (!Array.isArray(episodes)) return '<p class="empty-state">Válassz évadot az epizódok betöltéséhez.</p>';
    if (!episodes.length) return '<p class="empty-state">Ehhez az évadhoz nincs epizódadat.</p>';
    return episodes.map((episode) => {
      const episodeNumber = Number(episode.episodeNumber);
      const seasonNumber = Number(details.seasonNumber);
      const watched = isEpisodeWatched(details.tmdbId, seasonNumber, episodeNumber);
      const progress = state.watch.progress.find((entry) =>
        entry.mediaType === "tv" && Number(entry.tmdbId) === Number(details.tmdbId) &&
        Number(entry.seasonNumber) === seasonNumber && Number(entry.episodeNumber) === episodeNumber);
      const meta = [
        `S${pad2(seasonNumber)}E${pad2(episodeNumber)}`,
        episode.airDate || "",
        episode.runtime ? `${episode.runtime} perc` : "",
        progress ? `Folytatás: ${formatTime(progress.positionSeconds)}` : ""
      ].filter(Boolean).join(" · ");
      return `<article class="episode-row${watched ? " watched" : ""}" data-episode-number="${episodeNumber}">
        <div class="episode-number">E${pad2(episodeNumber)}</div>
        <div class="episode-info">
          <h3>${escapeHtml(episode.name || `${episodeNumber}. epizód`)}</h3>
          <p class="episode-meta">${escapeHtml(meta)}</p>
          ${episode.overview ? `<p class="episode-overview">${escapeHtml(episode.overview)}</p>` : ""}
        </div>
        <div class="episode-actions">
          <button class="button primary" type="button" data-play-episode="${episodeNumber}">▶ ${progress ? "Folytatás" : "Lejátszás"}</button>
          <button class="button" type="button" data-toggle-watched="${episodeNumber}" aria-pressed="${watched ? "true" : "false"}">${watched ? "Megnézve ✓" : "Megnézve"}</button>
        </div>
      </article>`;
    }).join("");
  }

  function bindEpisodePanel() {
    const details = state.details;
    const panel = byId("episode-panel");
    if (!panel) return;
    panel.querySelector('[data-action="retry-season"]')?.addEventListener("click", () => {
      if (details.seasonNumber !== null) void loadSeason(details.seasonNumber, true);
    });
    const episodes = details.seasonCache[details.seasonNumber] || [];
    panel.querySelectorAll("[data-play-episode]").forEach((button) => {
      button.addEventListener("click", () => {
        const episodeNumber = Number(button.dataset.playEpisode);
        const episode = episodes.find((entry) => Number(entry.episodeNumber) === episodeNumber);
        playEpisode(Number(details.seasonNumber), episodeNumber, episode?.name || "");
      });
    });
    panel.querySelectorAll("[data-toggle-watched]").forEach((button) => {
      button.addEventListener("click", () => {
        const episodeNumber = Number(button.dataset.toggleWatched);
        const watched = isEpisodeWatched(details.tmdbId, Number(details.seasonNumber), episodeNumber);
        void toggleWatchedEpisode(details.tmdbId, Number(details.seasonNumber), episodeNumber, !watched);
      });
    });
  }

  async function loadSeason(seasonNumber, force = false) {
    const details = state.details;
    if (!details.key || details.mediaType !== "tv") return;
    const numericSeason = Number(seasonNumber);
    if (details.seasonCache[numericSeason] && !force) {
      details.seasonNumber = numericSeason;
      details.seasonLoading = false;
      details.seasonError = "";
      renderDetails();
      return;
    }
    const requestKey = details.key;
    details.seasonNumber = numericSeason;
    details.seasonLoading = true;
    details.seasonError = "";
    renderDetails();
    try {
      const season = await invoke("api_get_season", { tmdbId: details.tmdbId, seasonNumber: numericSeason });
      if (state.details.key !== requestKey || Number(state.details.seasonNumber) !== numericSeason) return;
      state.details.seasonCache[numericSeason] = Array.isArray(season?.episodes)
        ? season.episodes
          .filter((episode) => Number.isSafeInteger(Number(episode.episodeNumber)) && Number(episode.episodeNumber) > 0)
          .map((episode) => ({
            episodeNumber: Number(episode.episodeNumber),
            name: typeof episode.name === "string" ? episode.name : "",
            overview: typeof episode.overview === "string" ? episode.overview : "",
            airDate: typeof episode.airDate === "string" ? episode.airDate : "",
            runtime: Number(episode.runtime) || 0,
            stillPath: typeof episode.stillPath === "string" ? episode.stillPath : ""
          }))
        : [];
      state.details.seasonLoading = false;
      renderDetails();
    } catch (error) {
      if (state.details.key !== requestKey || Number(state.details.seasonNumber) !== numericSeason) return;
      state.details.seasonLoading = false;
      state.details.seasonError = error.message || "Az évad epizódjai nem tölthetők be.";
      renderDetails();
    }
  }

  function openDetails(key) {
    const parsed = parseTitleKey(key);
    if (!parsed) return;
    const base = findTitle(key);
    const requestId = state.details.requestId + 1;
    state.details = {
      ...emptyDetailsState(),
      key,
      mediaType: parsed.mediaType,
      tmdbId: parsed.tmdbId,
      loading: true,
      favorite: state.favorites.some((entry) => titleKey(entry) === key),
      requestId
    };
    byId("details-title").textContent = base?.title || "Részletek betöltése…";
    byId("details-meta").textContent = base
      ? [base.type, base.year, base.rating && base.rating !== "—" ? `★ ${base.rating}` : ""].filter(Boolean).join(" · ")
      : "";
    byId("details-description").textContent = base?.description || "Részletek betöltése…";
    setDetailsBackdrop(base?.backdropPath || base?.posterPath || "");
    byId("details-actions").replaceChildren();
    byId("details-extra").innerHTML = '<p class="empty-state">A cím adatlapjának betöltése…</p>';
    byId("details-seasons").hidden = true;
    byId("details-seasons").replaceChildren();
    if (!byId("details-dialog").open) byId("details-dialog").showModal();
    void fetchDetailsData(requestId);
  }

  async function fetchDetailsData(requestId) {
    const details = state.details;
    if (requestId !== details.requestId) return;
    try {
      const data = await invoke("api_get_details", { mediaType: details.mediaType, tmdbId: details.tmdbId });
      if (requestId !== state.details.requestId) return;
      if (!data || typeof data.title !== "string") {
        throw new Error("A szerver érvénytelen adatlapot küldött.");
      }
      state.details.data = data;
      state.details.loading = false;
      state.details.error = "";
      state.details.record = buildRecordFromDetails(data, details.mediaType, details.tmdbId, findTitle(details.key));
      state.details.favorite = state.favorites.some((entry) => titleKey(entry) === state.details.key);
      setDetailsBackdrop(data.backdropPath || data.posterPath || "");
      const seasons = details.mediaType === "tv" && Array.isArray(data.seasons)
        ? data.seasons
          .filter((season) => Number.isSafeInteger(Number(season.seasonNumber)) && Number(season.seasonNumber) >= 0)
          .map((season) => ({
            ...season,
            seasonNumber: Number(season.seasonNumber),
            name: typeof season.name === "string" ? season.name : "",
            episodeCount: Number(season.episodeCount) || 0
          }))
          .sort((left, right) => left.seasonNumber - right.seasonNumber)
        : [];
      state.details.seasons = seasons;
      void loadTitleReviews(requestId);
      if (details.mediaType === "tv" && seasons.length) {
        const titleProgress = findTitleProgress(details.key);
        const continuedSeason = titleProgress && titleProgress.seasonNumber !== null && titleProgress.seasonNumber !== undefined
          ? seasons.find((season) => Number(season.seasonNumber) === Number(titleProgress.seasonNumber))
          : null;
        const initialSeason = continuedSeason ||
          seasons.find((season) => Number(season.seasonNumber) > 0) ||
          seasons[0];
        state.details.seasonNumber = Number(initialSeason.seasonNumber);
        renderDetails();
        void loadSeason(state.details.seasonNumber);
      } else {
        state.details.seasonNumber = null;
        renderDetails();
      }
    } catch (error) {
      if (requestId !== state.details.requestId) return;
      state.details.loading = false;
      state.details.error = error.message || "Az adatlap nem tölthető be.";
      renderDetails();
    }
  }

  async function toggleFavorite() {
    if (!requireUser("A saját listához jelentkezz be a MovieX-fiókodba.")) return;
    const details = state.details;
    if (!details.record) return;
    const key = details.key;
    try {
      if (details.favorite) {
        await invoke("api_delete_favorite", { mediaType: details.mediaType, tmdbId: details.tmdbId });
        state.favorites = state.favorites.filter((entry) => titleKey(entry) !== key);
        details.favorite = false;
        toast("Eltávolítva a saját listából.");
      } else {
        const record = details.record;
        const result = await invoke("api_add_favorite", {
          mediaType: details.mediaType, tmdbId: details.tmdbId, record
        });
        const saved = normalizeTitle(result?.favorite) || { ...record, listStatus: "want-to-watch" };
        state.favorites = [saved, ...state.favorites.filter((entry) => titleKey(entry) !== key)];
        details.favorite = true;
        toast("Hozzáadva a saját listához.");
      }
      if (state.details.key === key && state.details.data) renderDetails();
      if (state.currentView === "library") renderLibrary();
    } catch (error) {
      toast(error.message || "A saját lista nem módosítható.");
    }
  }

  async function toggleWatchedEpisode(tmdbId, seasonNumber, episodeNumber, watched) {
    if (!requireUser("Az epizód megjelöléséhez jelentkezz be.")) return;
    try {
      await invoke("api_set_watched_episode", { tmdbId, seasonNumber, episodeNumber, watched });
      if (watched) {
        if (!isEpisodeWatched(tmdbId, seasonNumber, episodeNumber)) {
          state.watch.watchedEpisodes = [{ tmdbId, seasonNumber, episodeNumber }, ...state.watch.watchedEpisodes];
        }
      } else {
        state.watch.watchedEpisodes = state.watch.watchedEpisodes.filter((entry) =>
          !(Number(entry.tmdbId) === Number(tmdbId) &&
            Number(entry.seasonNumber) === Number(seasonNumber) &&
            Number(entry.episodeNumber) === Number(episodeNumber)));
      }
      if (state.details.data) renderDetails();
      if (state.currentView === "library") renderLibrary();
      toast(watched ? "Az epizód megjelölve megnézettként." : "A megjelölés eltávolítva.");
    } catch (error) {
      toast(error.message || "Az epizód megjelölése nem sikerült.");
    }
  }

  function playEpisode(seasonNumber, episodeNumber, episodeName = "") {
    if (!requireUser("A lejátszáshoz jelentkezz be a MovieX-fiókodba.")) return;
    const details = state.details;
    if (!details.record) return;
    const displayTitle = `${details.record.title} · S${pad2(seasonNumber)}E${pad2(episodeNumber)}${episodeName ? ` · ${episodeName}` : ""}`;
    void openPlayer({
      mediaType: "tv",
      tmdbId: details.tmdbId,
      seasonNumber,
      episodeNumber,
      record: details.record,
      displayTitle
    });
  }

  function playMovie() {
    if (!requireUser("A lejátszáshoz jelentkezz be a MovieX-fiókodba.")) return;
    const details = state.details;
    if (!details.record) return;
    void openPlayer({
      mediaType: "movie",
      tmdbId: details.tmdbId,
      seasonNumber: null,
      episodeNumber: null,
      record: details.record,
      displayTitle: details.record.title
    });
  }

  async function playResumeOrFirstEpisode() {
    const details = state.details;
    if (!details.record) return;
    const titleProgress = findTitleProgress(details.key);
    if (titleProgress && titleProgress.seasonNumber !== null && titleProgress.seasonNumber !== undefined &&
        titleProgress.episodeNumber !== null && titleProgress.episodeNumber !== undefined) {
      playEpisode(Number(titleProgress.seasonNumber), Number(titleProgress.episodeNumber), titleProgress.record?.title || "");
      return;
    }
    const seasons = details.seasons || [];
    let seasonNumber = details.seasonNumber;
    if (seasonNumber === null || seasonNumber === undefined) {
      const firstSeason = seasons.find((season) => Number(season.seasonNumber) > 0) || seasons[0];
      if (!firstSeason) {
        toast("Ehhez a sorozathoz nincs évadadat.");
        return;
      }
      seasonNumber = Number(firstSeason.seasonNumber);
    }
    let episodes = details.seasonCache[seasonNumber];
    if (!Array.isArray(episodes)) {
      await loadSeason(seasonNumber);
      if (state.details.key !== details.key) return;
      episodes = state.details.seasonCache[seasonNumber];
    }
    if (!Array.isArray(episodes) || !episodes.length) {
      toast("Ehhez az évadhoz nincs lejátszható epizód.");
      return;
    }
    const firstEpisode = episodes[0];
    playEpisode(Number(seasonNumber), Number(firstEpisode.episodeNumber), firstEpisode.name || "");
  }

  function openTrailer() {
    const details = state.details;
    const trailerKey = details.data?.officialTrailer?.key;
    if (!trailerKey || !details.record) return;
    void openPlayer({
      isTrailer: true,
      trailerKey,
      mediaType: details.mediaType,
      tmdbId: details.tmdbId,
      seasonNumber: null,
      episodeNumber: null,
      record: details.record,
      displayTitle: `${details.record.title} – Előzetes`
    });
  }

  function releasePlaybackLease() {
    const player = state.player;
    clearInterval(player.heartbeatTimer);
    player.heartbeatTimer = 0;
    const playbackId = player.playbackId;
    player.playbackId = null;
    if (playbackId && state.user) {
      void invoke("api_delete_playback", { playbackId }).catch(() => {});
    }
  }

  function clearPlayerMedia() {
    const stage = byId("player-stage");
    if (!stage) return;
    stage.querySelectorAll("iframe, video").forEach((element) => {
      if (element.tagName === "VIDEO") {
        try { element.pause(); } catch { /* ignore */ }
        element.removeAttribute("src");
        try { element.load(); } catch { /* ignore */ }
      }
      element.remove();
    });
    const placeholder = byId("player-placeholder");
    if (placeholder) placeholder.hidden = false;
    const progressWrap = byId("player-progress-wrap");
    if (progressWrap) progressWrap.hidden = true;
    const progress = byId("player-progress");
    if (progress) progress.value = 0;
    const time = byId("player-time");
    if (time) time.textContent = "";
  }

  function stopPlayback() {
    const player = state.player;
    const context = player.context;
    const video = byId("player-stage")?.querySelector("video");
    if (context && canTrackWatchProgress(context)) {
      const position = video
        ? Math.floor(Number(video.currentTime) || 0)
        : Math.floor(Number(player.lastKnownPosition) || 0);
      if (position > 0) void saveWatchProgress(context, position, true);
    }
    player.generation++;
    if (video) {
      try { video.pause(); } catch { /* ignore */ }
    }
    releasePlaybackLease();
    player.active = false;
    player.context = null;
    player.links = [];
    player.selectedIndex = -1;
    player.currentUrl = "";
    player.savedPosition = -1;
    player.savedAt = 0;
    player.lastKnownPosition = 0;
    player.localResumeSent = false;
    clearPlayerMedia();
    const placeholder = byId("player-placeholder");
    if (placeholder) {
      placeholder.hidden = false;
      placeholder.textContent = "Válassz egy videóforrást a lejátszáshoz.";
    }
    const sources = byId("player-sources");
    if (sources) {
      sources.replaceChildren();
      sources.hidden = true;
    }
    const status = byId("player-status");
    if (status) status.textContent = "";
    const next = byId("player-next");
    if (next) {
      next.hidden = true;
      next.onclick = null;
    }
  }

  function renderPlayerSources(links, selectedIndex = -1) {
    const container = byId("player-sources");
    container.replaceChildren();
    container.hidden = !links.length;
    links.forEach((link, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `source-button${index === selectedIndex ? " active" : ""}`;
      button.dataset.sourceIndex = String(index);
      const type = playbackUtils.normalizePlayerType(link.playerType || link.player_type) || "iframe";
      const typeLabel = type === "youtube" ? "YouTube" : type === "video" ? "Videófájl" : "Beágyazott";
      button.textContent = `${link.label || "Forrás"} · ${typeLabel}`;
      button.addEventListener("click", () => {
        if (!state.player.active || !state.player.context) return;
        playLink(state.player.links[index], index);
      });
      container.append(button);
    });
    if (selectedIndex >= 0) {
      container.querySelectorAll(".source-button").forEach((button) => {
        button.classList.toggle("active", Number(button.dataset.sourceIndex) === selectedIndex);
      });
    }
  }

  function updatePlayerNextButton() {
    const context = state.player.context;
    const button = byId("player-next");
    if (!button) return;
    button.hidden = true;
    button.onclick = null;
    if (!context || context.isTrailer || context.mediaType !== "tv" ||
        context.seasonNumber === null || context.seasonNumber === undefined ||
        !state.details.data || state.details.key !== `tv:${context.tmdbId}`) {
      return;
    }
    const seasonNumber = Number(context.seasonNumber);
    const episodeNumber = Number(context.episodeNumber);
    const episodes = state.details.seasonCache?.[seasonNumber];
    const nextEpisode = Array.isArray(episodes)
      ? episodes.find((episode) => Number(episode.episodeNumber) > episodeNumber)
      : null;
    if (nextEpisode) {
      button.hidden = false;
      button.textContent = "Következő epizód";
      button.onclick = () => playEpisode(seasonNumber, Number(nextEpisode.episodeNumber), nextEpisode.name || "");
      return;
    }
    const seasonNumbers = (state.details.seasons || [])
      .map((season) => Number(season.seasonNumber))
      .filter((value) => Number.isInteger(value))
      .sort((left, right) => left - right);
    const nextSeason = seasonNumbers.find((value) => value > seasonNumber);
    if (nextSeason === undefined) return;
    button.hidden = false;
    button.textContent = "Következő évad";
    button.onclick = async () => {
      await loadSeason(nextSeason);
      if (!state.player.context || state.player.context.isTrailer) return;
      const loaded = state.details.seasonCache?.[nextSeason];
      if (Array.isArray(loaded) && loaded.length) {
        playEpisode(nextSeason, Number(loaded[0].episodeNumber), loaded[0].name || "");
      } else {
        toast("Ehhez az évadhoz nincs lejátszható epizód.");
      }
    };
  }

  function playLink(link, index = 0) {
    const player = state.player;
    const context = player.context;
    if (!player.active || !context || !link) return false;
    const validation = playbackUtils.validatePlayableLink({
      playerType: link.playerType || link.player_type || "iframe",
      url: link.url
    });
    const status = byId("player-status");
    if (validation.error) {
      status.textContent = validation.error;
      toast(validation.error);
      return false;
    }
    const generation = player.generation;
    clearPlayerMedia();
    const placeholder = byId("player-placeholder");
    if (placeholder) placeholder.hidden = true;
    player.selectedIndex = index;
    player.currentUrl = validation.url;
    renderPlayerSources(player.links, index);

    if (validation.type === "youtube") {
      const iframe = document.createElement("iframe");
      iframe.className = "player-media";
      iframe.src = validation.url;
      iframe.title = link.label || "YouTube-lejátszó";
      iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      status.textContent = "YouTube-lejátszó betöltése…";
      iframe.addEventListener("load", () => {
        if (state.player.generation !== generation) return;
        status.textContent = "YouTube-lejátszó betöltve.";
      }, { once: true });
      byId("player-stage").append(iframe);
      return true;
    }

    if (validation.type === "iframe") {
      const policy = playbackUtils.iframeSandbox(validation.url, link.adblockMode || link.adblock_mode || "auto");
      const iframe = document.createElement("iframe");
      iframe.className = "player-media";
      iframe.src = validation.url;
      iframe.title = link.label || "Videólejátszó";
      iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "no-referrer";
      if (policy.sandbox) iframe.setAttribute("sandbox", policy.sandbox);
      let localPlayer = false;
      try {
        const source = new URL(validation.url);
        localPlayer = source.pathname === "/player" && Boolean(source.searchParams.get("ticket"));
      } catch { /* ignore */ }
      player.localResumeSent = false;
      player.lastKnownPosition = 0;
      status.textContent = localPlayer ? "Helyi videólejátszó betöltése…" : "Külső lejátszó betöltése…";
      iframe.addEventListener("load", () => {
        if (state.player.generation !== generation) return;
        if (localPlayer) {
          status.textContent = "A helyi videólejátszó betöltődött.";
        } else if (policy.effectiveAdblock) {
          status.textContent = `${policy.policy.label || "Forrás"}: adblock és felugró korlátozás bekapcsolva.`;
        } else {
          status.textContent = "A külső lejátszó betöltődött. Ha nem indul, a forrás letilthatja a beágyazást.";
        }
      }, { once: true });
      byId("player-stage").append(iframe);
      return true;
    }

    const video = document.createElement("video");
    video.className = "player-media";
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = validation.url;
    const progressWrap = byId("player-progress-wrap");
    const progress = byId("player-progress");
    const timeLabel = byId("player-time");
    progressWrap.hidden = false;
    progress.value = 0;
    timeLabel.textContent = "";
    const saved = findPlaybackProgress(context);
    const resumeSeconds = saved ? Math.max(0, Number(saved.positionSeconds) || 0) : 0;
    let resumeApplied = false;
    video.addEventListener("loadedmetadata", () => {
      if (state.player.generation !== generation) return;
      if (Number.isFinite(video.duration) && video.duration > 0) progress.max = video.duration;
      if (!resumeApplied && resumeSeconds > 5 && Number.isFinite(video.duration) &&
          resumeSeconds < video.duration - 5) {
        try { video.currentTime = resumeSeconds; } catch { /* ignore */ }
      }
      resumeApplied = true;
      status.textContent = resumeSeconds > 5
        ? `Videó betöltve. Folytatás innen: ${formatTime(resumeSeconds)}.`
        : "Videó betöltve.";
    });
    video.addEventListener("timeupdate", () => {
      if (state.player.generation !== generation) return;
      const position = Math.max(0, Math.floor(Number(video.currentTime) || 0));
      state.player.lastKnownPosition = position;
      if (Number.isFinite(video.duration) && video.duration > 0) progress.value = position;
      timeLabel.textContent = `${formatTime(position)} / ${formatTime(video.duration || 0)}`;
      if (position >= 5) void saveWatchProgress(context, position);
    });
    video.addEventListener("pause", () => {
      if (state.player.generation !== generation || video.ended) return;
      const position = Math.floor(Number(video.currentTime) || 0);
      if (position > 0) void saveWatchProgress(context, position, true);
    });
    video.addEventListener("ended", () => {
      if (state.player.generation !== generation) return;
      void handlePlaybackEnded(context);
    });
    video.addEventListener("canplay", () => {
      if (state.player.generation !== generation) return;
      status.textContent = "A videó lejátszásra kész.";
    });
    video.addEventListener("error", () => {
      if (state.player.generation !== generation) return;
      status.textContent = "A videólink nem érhető el vagy a formátum nem támogatott.";
    });
    byId("player-stage").append(video);
    status.textContent = "Videó betöltése…";
    if (state.autoplay) {
      const playPromise = video.play();
      if (playPromise?.catch) {
        playPromise.catch(() => {
          if (state.player.generation !== generation) return;
          status.textContent = "Nyomj a lejátszás gombra a videó indításához.";
        });
      }
    } else {
      status.textContent = "A videó kész. Nyomj a lejátszás gombra.";
    }
    return true;
  }

  async function openPlayer(context) {
    if (!context.isTrailer && !requireUser("A lejátszáshoz jelentkezz be a MovieX-fiókodba.")) return;
    stopPlayback();
    const player = state.player;
    const generation = player.generation;
    player.active = true;
    player.context = context;
    player.links = [];
    player.selectedIndex = -1;
    player.currentUrl = "";
    player.savedPosition = -1;
    player.savedAt = 0;
    player.lastKnownPosition = 0;
    player.localResumeSent = false;

    byId("player-title").textContent = context.displayTitle || context.record?.title || "Videó";
    byId("player-context").textContent = context.isTrailer
      ? "ELŐZETES"
      : context.mediaType === "tv" && context.seasonNumber !== null && context.seasonNumber !== undefined
        ? `S${pad2(context.seasonNumber)}E${pad2(context.episodeNumber)}`
        : context.mediaType === "tv" ? "SOROZAT · CÍM-SZINTŰ FORRÁS" : "FILM";
    byId("player-sources").replaceChildren();
    byId("player-sources").hidden = true;
    byId("player-status").textContent = "Források betöltése…";
    const placeholder = byId("player-placeholder");
    placeholder.hidden = false;
    placeholder.textContent = "Források betöltése…";
    byId("player-progress-wrap").hidden = true;
    byId("player-next").hidden = true;
    if (!byId("player-dialog").open) byId("player-dialog").showModal();
    updatePlayerNextButton();

    if (!context.isTrailer) {
      try {
        const lease = await invoke("api_create_playback", {
          mediaType: context.mediaType,
          tmdbId: context.tmdbId,
          seasonNumber: context.seasonNumber ?? null,
          episodeNumber: context.episodeNumber ?? null
        });
        if (generation !== player.generation) {
          if (lease?.playbackId) void invoke("api_delete_playback", { playbackId: lease.playbackId }).catch(() => {});
          return;
        }
        if (!lease?.playbackId) throw new Error("A szerver nem adott lejátszási azonosítót.");
        player.playbackId = lease.playbackId;
        player.heartbeatTimer = setInterval(() => {
          const playbackId = state.player.playbackId;
          if (!playbackId) return;
          void invoke("api_refresh_playback", { playbackId }).catch((error) => {
            if (state.player.playbackId !== playbackId) return;
            clearInterval(state.player.heartbeatTimer);
            state.player.heartbeatTimer = 0;
            state.player.playbackId = null;
            toast(error.message || "A lejátszási kapcsolat frissítése nem sikerült.");
          });
        }, 30000);
      } catch (error) {
        if (generation !== player.generation) return;
        player.active = false;
        player.context = null;
        byId("player-status").textContent = error.message || "A lejátszás nem indítható el.";
        placeholder.textContent = "A lejátszás nem indítható el.";
        return;
      }
    }

    let links;
    if (context.isTrailer) {
      links = [{
        label: "Hivatalos előzetes",
        playerType: "youtube",
        player_type: "youtube",
        url: `https://www.youtube-nocookie.com/embed/${context.trailerKey}`,
        adblockMode: "off",
        adblock_mode: "off"
      }];
    } else {
      try {
        const result = await invoke("api_get_video_links", {
          mediaType: context.mediaType,
          tmdbId: context.tmdbId,
          seasonNumber: context.seasonNumber ?? null,
          episodeNumber: context.episodeNumber ?? null
        });
        if (generation !== player.generation) return;
        links = Array.isArray(result?.links)
          ? result.links.filter((link) => link && typeof link.url === "string" && link.url.trim())
          : [];
      } catch (error) {
        if (generation !== player.generation) return;
        releasePlaybackLease();
        player.active = false;
        byId("player-status").textContent = error.message || "A videóforrások nem tölthetők be.";
        placeholder.textContent = "A videóforrások nem tölthetők be.";
        return;
      }
    }
    if (generation !== player.generation) return;
    player.links = links;
    renderPlayerSources(links, -1);
    if (!links.length) {
      releasePlaybackLease();
      byId("player-status").textContent = context.mediaType === "tv" &&
        (context.seasonNumber === null || context.seasonNumber === undefined)
        ? "Ehhez a sorozathoz nincs cím-szintű videóforrás. Válassz évadot és epizódot."
        : "Ehhez a címhez nincs beállított lejátszható forrás.";
      placeholder.textContent = "Nincs elérhető videóforrás.";
      return;
    }
    const firstValidIndex = links.findIndex((link) =>
      !playbackUtils.validatePlayableLink({
        playerType: link.playerType || link.player_type || "iframe",
        url: link.url
      }).error);
    const index = firstValidIndex >= 0 ? firstValidIndex : 0;
    playLink(links[index], index);
  }

  async function saveWatchProgress(context, positionSeconds, force = false) {
    if (!state.user || !canTrackWatchProgress(context)) return;
    const position = Math.min(604800, Math.max(0, Math.floor(Number(positionSeconds) || 0)));
    const now = Date.now();
    if (!force) {
      const sameContext = state.player.context === context;
      if (position < 5) return;
      if (sameContext && (
        (state.player.savedPosition >= 0 && position - state.player.savedPosition < 10) ||
        (state.player.savedAt && now - state.player.savedAt < 8000)
      )) return;
    }
    if (state.player.context === context) {
      state.player.savedPosition = position;
      state.player.savedAt = now;
    }
    try {
      await invoke("api_save_watch_progress", {
        mediaType: context.mediaType,
        tmdbId: context.tmdbId,
        seasonNumber: context.mediaType === "tv" ? context.seasonNumber : null,
        episodeNumber: context.mediaType === "tv" ? context.episodeNumber : null,
        positionSeconds: position,
        record: context.record
      });
      upsertLocalProgress(context, position);
    } catch (error) {
      if (now - state.player.lastProgressErrorAt > 30000) {
        state.player.lastProgressErrorAt = now;
        toast(error.message || "A megtekintési pozíció mentése nem sikerült.");
      }
    }
  }

  async function handlePlaybackEnded(context) {
    if (!state.user || !canTrackWatchProgress(context)) return;
    try {
      if (context.mediaType === "tv") {
        await invoke("api_set_watched_episode", {
          tmdbId: context.tmdbId,
          seasonNumber: context.seasonNumber,
          episodeNumber: context.episodeNumber,
          watched: true
        });
        if (!isEpisodeWatched(context.tmdbId, context.seasonNumber, context.episodeNumber)) {
          state.watch.watchedEpisodes = [{
            tmdbId: context.tmdbId,
            seasonNumber: context.seasonNumber,
            episodeNumber: context.episodeNumber
          }, ...state.watch.watchedEpisodes];
        }
        byId("player-status").textContent = "Az epizód megtekintve.";
      } else {
        byId("player-status").textContent = "A film véget ért.";
      }
      await invoke("api_delete_watch_progress", { mediaType: context.mediaType, tmdbId: context.tmdbId });
      removeLocalProgress(context.mediaType, context.tmdbId);
      if (state.details.data) renderDetails();
    } catch (error) {
      byId("player-status").textContent = error.message || "A megtekintési állapot nem menthető.";
    }
  }

  async function togglePlayerFullscreen() {
    const stage = byId("player-stage");
    if (document.fullscreenElement) {
      await document.exitFullscreen?.().catch(() => {});
      return;
    }
    if (stage?.requestFullscreen) {
      try {
        await stage.requestFullscreen();
        return;
      } catch { /* fall back to the app window */ }
    }
    const currentWindow = getWindow();
    if (!currentWindow) return;
    try {
      const isFullscreen = await currentWindow.isFullscreen();
      await currentWindow.setFullscreen(!isFullscreen);
    } catch (error) {
      toast(error.message || "A teljes képernyő nem kapcsolható be.");
    }
  }

  function refreshAfterPlayback() {
    if (state.currentView === "home") showHome();
    else if (state.currentView === "library") renderLibrary();
    if (byId("details-dialog").open && state.details.data) renderDetails();
  }

  function handleEmbeddedPlayerMessage(event) {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    const player = state.player;
    if (!player.active || !player.context || !state.baseUrl) return;
    let origin;
    try {
      origin = new URL(state.baseUrl).origin;
    } catch {
      return;
    }
    if (event.origin !== origin) return;
    const frame = byId("player-stage")?.querySelector("iframe.player-media");
    if (!frame || event.source !== frame.contentWindow) return;
    let frameUrl;
    try {
      frameUrl = new URL(frame.src);
    } catch {
      return;
    }
    if (frameUrl.pathname !== "/player") return;
    const videoId = frameUrl.searchParams.get("v") || "";
    if (!videoId || String(data.videoId || "") !== videoId) return;
    const context = player.context;
    if (!canTrackWatchProgress(context)) return;
    if (data.type === "moviex-local-video-ready") {
      const saved = findPlaybackProgress(context);
      const resume = saved ? Math.floor(Number(saved.positionSeconds) || 0) : 0;
      if (!player.localResumeSent && resume > 5) {
        const duration = Number(data.duration);
        if (!Number.isFinite(duration) || duration <= 0 || resume < duration - 5) {
          player.localResumeSent = true;
          frame.contentWindow.postMessage({ type: "moviex-local-video-seek", videoId, position: resume }, origin);
          byId("player-status").textContent = `Helyi videó betöltve. Folytatás innen: ${formatTime(resume)}.`;
          return;
        }
      }
      byId("player-status").textContent = "A helyi videó lejátszásra kész.";
      return;
    }
    if (data.type === "moviex-local-video-ended") {
      byId("player-status").textContent = "A videó véget ért.";
      void handlePlaybackEnded(context);
      return;
    }
    if (data.type !== "moviex-local-video-position") return;
    const position = Math.floor(Number(data.position));
    if (!Number.isFinite(position) || position < 0) return;
    player.lastKnownPosition = position;
    byId("player-status").textContent = `Helyi videó: ${formatTime(position)}`;
    if (position >= 5) void saveWatchProgress(context, position);
  }

  function renderDirectMessageConversations() {
    const dm = state.directMessages;
    const badge = byId("messages-unread");
    const unread = dm.conversations.reduce((sum, conversation) => sum + conversation.unread, 0);
    badge.hidden = unread === 0;
    badge.textContent = unread > 99 ? "99+" : String(unread);
    const container = byId("message-conversations");
    const buttons = dm.conversations.map((conversation) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `message-peer-button${dm.selectedPeer?.id === conversation.peerId ? " active" : ""}`;
      button.disabled = dm.sending;
      button.setAttribute("aria-pressed", String(dm.selectedPeer?.id === conversation.peerId));
      button.textContent = `${conversation.displayName}${conversation.unread ? ` · ${conversation.unread} új` : ""}\n${conversation.lastMessage}`;
      button.addEventListener("click", () => void selectDirectMessagePeer({
        id: conversation.peerId,
        displayName: conversation.displayName
      }));
      return button;
    });
    if (!buttons.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "Még nincs beszélgetésed.";
      buttons.push(empty);
    }
    container.replaceChildren(...buttons);
  }

  function renderDirectMessageSearchResults() {
    const container = byId("message-search-results");
    const dm = state.directMessages;
    const results = dm.searchResults.map((peer) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "message-peer-button";
      button.disabled = dm.sending;
      button.textContent = peer.displayName;
      button.addEventListener("click", () => void selectDirectMessagePeer(peer));
      return button;
    });
    if (dm.searchStatus) {
      const status = document.createElement("p");
      status.className = dm.searchStatus.startsWith("Hiba:") ? "form-error" : "muted";
      status.textContent = dm.searchStatus;
      results.unshift(status);
    }
    container.replaceChildren(...results);
  }

  function renderDirectMessageHistory() {
    const history = byId("message-history");
    const currentUserId = Number(state.user?.id);
    const nodes = state.directMessages.items.map((message) => {
      const own = message.senderId === currentUserId;
      const entry = document.createElement("article");
      entry.className = `direct-message${own ? " own-message" : ""}`;
      const body = document.createElement("p");
      body.textContent = message.body;
      const time = document.createElement("time");
      const createdAt = new Date(message.createdAt);
      if (!Number.isNaN(createdAt.getTime())) {
        time.dateTime = createdAt.toISOString();
        time.textContent = createdAt.toLocaleString("hu-HU", { dateStyle: "short", timeStyle: "short" });
      }
      entry.append(body, time);
      return entry;
    });
    if (!nodes.length && state.directMessages.selectedPeer) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "Még nincs üzenet ebben a beszélgetésben.";
      nodes.push(empty);
    }
    history.replaceChildren(...nodes);
    byId("message-older").hidden = !state.directMessages.hasMore;
  }

  function setDirectMessageError(message) {
    state.directMessages.error = message;
    const element = byId("message-status");
    element.textContent = message;
    element.hidden = !message;
  }

  function renderDirectMessageStatus() {
    const element = byId("message-status");
    element.textContent = state.directMessages.error;
    element.hidden = !state.directMessages.error;
  }

  async function loadDirectMessageHistory(before = null) {
    const dm = state.directMessages;
    if (!state.user || !dm.selectedPeer || dm.loading) return;
    const accountGeneration = dm.generation;
    const threadGeneration = dm.threadGeneration;
    const peerId = dm.selectedPeer.id;
    const history = byId("message-history");
    const previousHeight = history.scrollHeight;
    const previousTop = history.scrollTop;
    const wasAtBottom = history.scrollHeight - history.scrollTop - history.clientHeight < 40;
    const wasEmpty = dm.items.length === 0;
    dm.loading = true;
    byId("message-older").disabled = true;
    try {
      const result = await invoke("api_get_messages", { peerId, before });
      if (state.directMessages !== dm || accountGeneration !== dm.generation || threadGeneration !== dm.threadGeneration ||
          !state.user || dm.selectedPeer?.id !== peerId) return;
      const existing = new Map(dm.items.map((message) => [message.id, message]));
      let changed = false;
      for (const message of Array.isArray(result?.messages) ? result.messages : []) {
        const id = Number(message?.id);
        const senderId = Number(message?.senderId);
        if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(senderId) ||
            typeof message?.body !== "string") continue;
        if (!existing.has(id)) changed = true;
        existing.set(id, {
          id,
          senderId,
          body: message.body,
          createdAt: typeof message.createdAt === "string" ? message.createdAt : ""
        });
      }
      dm.items = [...existing.values()].sort((left, right) => left.id - right.id);
      dm.hasMore = Boolean(result?.hasMore);
      if (changed || wasEmpty) {
        renderDirectMessageHistory();
        if (before) {
          history.scrollTop = previousTop + history.scrollHeight - previousHeight;
        } else if (wasEmpty || wasAtBottom) {
          history.scrollTop = history.scrollHeight;
        } else {
          history.scrollTop = previousTop;
        }
      } else {
        byId("message-older").hidden = !dm.hasMore;
      }
      if (!before) {
        const newestIncoming = dm.items.reduce((newest, message) =>
          message.senderId !== Number(state.user.id) ? Math.max(newest, message.id) : newest, 0);
        if (newestIncoming > dm.readThrough) {
          await invoke("api_mark_messages_read", { peerId, through: newestIncoming });
          if (state.directMessages === dm && accountGeneration === dm.generation &&
              threadGeneration === dm.threadGeneration) {
            dm.readThrough = newestIncoming;
          }
        }
      }
      setDirectMessageError("");
    } catch (error) {
      if (state.directMessages === dm && accountGeneration === dm.generation &&
          threadGeneration === dm.threadGeneration) {
        setDirectMessageError(error.message || "Az üzenetek nem tölthetők be.");
      }
    } finally {
      if (state.directMessages === dm && accountGeneration === dm.generation &&
          threadGeneration === dm.threadGeneration) {
        dm.loading = false;
        byId("message-older").disabled = false;
        renderDirectMessageStatus();
      }
    }
  }

  async function pollDirectMessages() {
    const dm = state.directMessages;
    if (!state.user || dm.polling || document.hidden) return;
    const accountGeneration = dm.generation;
    const userId = String(state.user.id ?? state.user.email ?? "");
    dm.polling = true;
    try {
      if (byId("messages-dialog").open && dm.selectedPeer) await loadDirectMessageHistory();
      const result = await invoke("api_get_message_conversations");
      if (state.directMessages !== dm || accountGeneration !== dm.generation || !state.user ||
          String(state.user.id ?? state.user.email ?? "") !== userId) return;
      dm.conversations = (Array.isArray(result?.conversations) ? result.conversations : [])
        .map((conversation) => ({
          peerId: Number(conversation.peerId),
          displayName: typeof conversation.displayName === "string" ? conversation.displayName : "",
          unread: Math.max(0, Number(conversation.unread) || 0),
          lastMessage: typeof conversation.lastMessage === "string" ? conversation.lastMessage : ""
        }))
        .filter((conversation) => Number.isSafeInteger(conversation.peerId) && conversation.peerId > 0);
      renderDirectMessageConversations();
      const unread = dm.conversations.reduce((sum, conversation) => sum + conversation.unread, 0);
      if (dm.initialized && unread > dm.unread && !byId("messages-dialog").open) {
        toast("Új privát üzeneted érkezett.");
      }
      dm.unread = unread;
      dm.initialized = true;
    } catch (error) {
      if (state.directMessages === dm && accountGeneration === dm.generation &&
          byId("messages-dialog").open) {
        setDirectMessageError(error.message || "A beszélgetések nem frissíthetők.");
      }
    } finally {
      if (state.directMessages === dm && accountGeneration === dm.generation) dm.polling = false;
    }
  }

  async function searchMessageUsers(event) {
    event.preventDefault();
    if (!state.user) return;
    const query = byId("message-user-query").value.trim();
    const dm = state.directMessages;
    const searchGeneration = ++dm.searchGeneration;
    dm.searchResults = [];
    dm.searchStatus = "Keresés…";
    renderDirectMessageSearchResults();
    try {
      const result = await invoke("api_search_message_users", { query });
      if (state.directMessages !== dm || searchGeneration !== dm.searchGeneration || !state.user) return;
      dm.searchResults = (Array.isArray(result?.users) ? result.users : [])
        .map((user) => ({ id: Number(user.id), displayName: String(user.displayName || "") }))
        .filter((user) => Number.isSafeInteger(user.id) && user.id > 0 && user.displayName);
      dm.searchStatus = dm.searchResults.length ? "" : "Nincs találat.";
    } catch (error) {
      if (state.directMessages === dm && searchGeneration === dm.searchGeneration) {
        dm.searchStatus = `Hiba: ${error.message || "A keresés nem sikerült."}`;
      }
    } finally {
      if (state.directMessages === dm && searchGeneration === dm.searchGeneration) {
        renderDirectMessageSearchResults();
      }
    }
  }

  async function selectDirectMessagePeer(peer) {
    if (state.directMessages.sending) return;
    const peerId = Number(peer?.id);
    if (!state.user || !Number.isSafeInteger(peerId) || peerId < 1 ||
        peerId === Number(state.user.id) || typeof peer.displayName !== "string") return;
    const dm = state.directMessages;
    dm.threadGeneration++;
    dm.selectedPeer = { id: peerId, displayName: peer.displayName };
    dm.items = [];
    dm.hasMore = false;
    dm.readThrough = 0;
    dm.loading = false;
    dm.sending = false;
    byId("message-send-form").querySelector('[type="submit"]').disabled = false;
    setDirectMessageError("");
    byId("message-peer").textContent = peer.displayName;
    byId("message-send-form").hidden = false;
    byId("message-input").value = "";
    byId("messages-dialog").showModal();
    renderDirectMessageConversations();
    renderDirectMessageHistory();
    await loadDirectMessageHistory();
  }

  async function sendDirectMessage(event) {
    event.preventDefault();
    const dm = state.directMessages;
    const peer = dm.selectedPeer;
    const input = byId("message-input");
    const body = input.value.trim();
    if (!state.user || !peer || dm.sending || !body) return;
    const accountGeneration = dm.generation;
    const threadGeneration = dm.threadGeneration;
    const userId = String(state.user.id ?? state.user.email ?? "");
    const submit = event.currentTarget.querySelector('[type="submit"]');
    const accountButton = byId("account-trigger");
    const wasAccountButtonDisabled = accountButton.disabled;
    dm.sending = true;
    submit.disabled = true;
    accountButton.disabled = true;
    document.querySelectorAll("#message-conversations button, #message-search-results button")
      .forEach((button) => { button.disabled = true; });
    setDirectMessageError("");
    try {
      const result = await invoke("api_send_message", { peerId: peer.id, body });
      if (state.directMessages !== dm || String(state.user?.id ?? state.user?.email ?? "") !== userId) return;
      const message = result?.message;
      if (!Number.isSafeInteger(Number(message?.id)) || typeof message?.body !== "string" ||
          Number(message.senderId) !== Number(state.user?.id)) {
        throw new Error("A szerver nem küldött vissza érvényes üzenetet.");
      }
      if (state.directMessages === dm && accountGeneration === dm.generation &&
          threadGeneration === dm.threadGeneration &&
          dm.selectedPeer?.id === peer.id) {
        dm.items = [...dm.items.filter((item) => item.id !== Number(message.id)), {
          id: Number(message.id),
          senderId: Number(message.senderId),
          body: message.body,
          createdAt: typeof message.createdAt === "string" ? message.createdAt : ""
        }].sort((left, right) => left.id - right.id);
        input.value = "";
        renderDirectMessageHistory();
        byId("message-history").scrollTop = byId("message-history").scrollHeight;
        setDirectMessageError("");
      }
      void pollDirectMessages();
    } catch (error) {
      if (state.directMessages === dm && accountGeneration === dm.generation &&
          threadGeneration === dm.threadGeneration) {
        setDirectMessageError(error.message || "Az üzenet nem küldhető el.");
      }
    } finally {
      accountButton.disabled = wasAccountButtonDisabled;
      if (state.directMessages === dm && accountGeneration === dm.generation &&
          threadGeneration === dm.threadGeneration) {
        dm.sending = false;
        submit.disabled = false;
        document.querySelectorAll("#message-conversations button, #message-search-results button")
          .forEach((button) => { button.disabled = false; });
      }
    }
  }

  function openDirectMessages() {
    if (!state.user) {
      openAccountSettings();
      return;
    }
    byId("messages-dialog").showModal();
    setDirectMessageError("");
    renderDirectMessageConversations();
    renderDirectMessageSearchResults();
    if (state.directMessages.selectedPeer) {
      byId("message-peer").textContent = state.directMessages.selectedPeer.displayName;
      byId("message-send-form").hidden = false;
      renderDirectMessageHistory();
    } else {
      byId("message-peer").textContent = "Válassz beszélgetést";
      byId("message-send-form").hidden = true;
      byId("message-history").replaceChildren();
    }
    void pollDirectMessages();
  }

  function syncDirectMessages(previousUserId) {
    const user = state.user;
    if (user && String(previousUserId) === String(user.id ?? null)) return;
    clearInterval(state.directMessages.pollTimer);
    const generation = state.directMessages.generation + 1;
    state.directMessages = emptyDirectMessageState();
    state.directMessages.generation = generation;
    byId("messages-open").hidden = !user;
    byId("messages-unread").hidden = true;
    byId("messages-unread").textContent = "";
    byId("message-conversations").replaceChildren();
    byId("message-search-results").replaceChildren();
    byId("message-history").replaceChildren();
    byId("message-peer").textContent = "Válassz beszélgetést";
    byId("message-send-form").hidden = true;
    byId("message-send-form").querySelector('[type="submit"]').disabled = false;
    byId("message-input").value = "";
    setDirectMessageError("");
    if (byId("messages-dialog").open) byId("messages-dialog").close();
    if (user) {
      state.directMessages.pollTimer = setInterval(() => void pollDirectMessages(), 15000);
      void pollDirectMessages();
    }
  }

  function setUser(user) {
    const previousUserId = state.user?.id ?? null;
    state.user = user || null;
    if (!state.user || String(previousUserId) !== String(state.user.id ?? null)) {
      state.sharedList.token = "";
      state.sharedList.url = "";
      state.sharedList.loading = false;
      state.sharedList.error = "";
      state.sharedList.requestId = ++sharedListRequestSequence;
    }
    if (!state.user) state.myReviews = [];
    const label = state.user?.displayName || state.user?.email || "Bejelentkezés";
    byId("account-label").textContent = label;
    byId("account-avatar").textContent = state.user ? String(label).trim().charAt(0).toUpperCase() : "?";
    byId("account-trigger").setAttribute("aria-label", state.user ? `Fiók: ${label}` : "Bejelentkezés");
    syncDirectMessages(previousUserId);
  }

  function openAccountSettings() {
    if (!state.user) {
      state.authMode = "login";
      byId("account-auth-title").textContent = "Jelentkezz be";
      byId("account-auth-submit").textContent = "Bejelentkezés";
      byId("account-auth-toggle").textContent = "Új fiók létrehozása";
      byId("account-reset-request").hidden = false;
      byId("login-form").elements.password.autocomplete = "current-password";
      byId("login-form").hidden = false;
      byId("account-panel").hidden = true;
      byId("login-error").textContent = "";
      byId("account-dialog").showModal();
      void renderTurnstile();
      return;
    }
    byId("login-form").hidden = true;
    byId("account-panel").hidden = false;
    byId("account-email").textContent = state.user.email || "";
    byId("account-profile-form").elements.displayName.value = state.user.displayName || "";
    byId("account-profile-form").elements.emailNotifications.checked = state.user.emailNotifications !== false;
    byId("account-profile-error").textContent = "";
    byId("account-password-error").textContent = "";
    byId("account-password-form").reset();
    byId("account-dialog").showModal();
  }

  async function logoutCurrentUser() {
    if (!state.user || !window.confirm("Kijelentkezel a MovieX-fiókból?")) return;
    try {
      stopPlayback();
      await stopRoom();
      await invoke("api_logout");
      setUser(null);
      state.watch = emptyWatchState();
      state.favorites = [];
      state.details = emptyDetailsState();
      if (byId("player-dialog").open) byId("player-dialog").close();
      if (byId("details-dialog").open) byId("details-dialog").close();
      if (byId("account-dialog").open) byId("account-dialog").close();
      byId("search-input").value = "";
      showHome();
      toast("Sikeresen kijelentkeztél.");
    } catch (error) {
      toast(error.message || "A kijelentkezés nem sikerült.");
    }
  }

  function detectDeviceProfile() {
    const agent = navigator.userAgent || "";
    if (/(google tv|android tv|chromecast|crkey|fire tv|firetv|aft[a-z0-9]*|roku|mi box|mibox|nvidia shield)/i.test(agent)) {
      return "streaming_device";
    }
    if (/(smart[- ]?tv|smarttv|tizen|web0s|webos|hbbtv|netcast|bravia|leanback)/i.test(agent)) {
      return "tv";
    }
    if (/(android|iphone|ipad|ipod)/i.test(agent)) return "phone_tablet";
    return "desktop";
  }

  function applyDeviceProfile(profile) {
    state.profile = profile;
    document.documentElement.dataset.deviceProfile = profile;
    document.documentElement.dataset.mobilePlatform = /android|iphone|ipad|ipod/i.test(navigator.userAgent || "")
      ? "true"
      : "false";
  }

  function openDeviceProfileDialog(required = false, suggestion = state.profile || detectDeviceProfile()) {
    state.profileRequired = required;
    byId("device-profile-close").hidden = required;
    byId("device-profile-error").textContent = "";
    const option = document.querySelector(`input[name="profile"][value="${CSS.escape(suggestion)}"]`);
    if (option) option.checked = true;
    byId("device-profile-dialog").showModal();
    option?.focus();
  }

  function openPairingDialog() {
    byId("pairing-dialog").showModal();
    byId("start-pairing").focus();
  }

  function stopTvPairing() {
    state.pairingGeneration++;
    clearTimeout(state.pairingTimer);
    state.pairingTimer = 0;
    byId("start-pairing").disabled = false;
  }

  function openRoomDialog() {
    if (!state.user) {
      byId("login-error").textContent = "";
      byId("account-dialog").showModal();
      void renderTurnstile();
      return;
    }
    byId("room-error").textContent = "";
    byId("room-dialog").showModal();
  }

  function setRoomStatus(message) {
    byId("room-status").textContent = message;
  }

  function showRoomFailure(message) {
    byId("room-live").hidden = false;
    byId("room-stop-button").hidden = true;
    byId("room-create-button").hidden = false;
    byId("room-join-form").hidden = false;
    byId("room-error").textContent = message;
  }

  function sendRoomSignal(message) {
    const socket = state.roomSocket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error("A signaling kapcsolat megszakadt.");
    }
    socket.send(JSON.stringify({
      roomId: state.roomId,
      requestId: crypto.randomUUID(),
      ...message
    }));
  }

  function createRoomPeer(peerId) {
    if (state.roomPeers.has(peerId)) return state.roomPeers.get(peerId);
    if (typeof RTCPeerConnection !== "function") {
      throw new Error("Ezen az eszközön nem érhető el a WebRTC.");
    }
    const peer = {
      connection: new RTCPeerConnection({ iceServers: state.roomIceServers }),
      pendingCandidates: []
    };
    state.roomPeers.set(peerId, peer);
    if (state.roomDirection === "publish" && state.roomLocalStream) {
      for (const track of state.roomLocalStream.getTracks()) {
        peer.connection.addTrack(track, state.roomLocalStream);
      }
    }
    peer.connection.onicecandidate = (event) => {
      if (!event.candidate || !state.roomActive) return;
      try {
        sendRoomSignal({
          type: "ice-candidate",
          from: state.roomClientId,
          to: peerId,
          candidate: {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex
          }
        });
      } catch (error) {
        byId("room-error").textContent = error.message || "Az ICE-jelölt nem küldhető el.";
      }
    };
    peer.connection.ontrack = (event) => {
      const video = byId("room-remote-video");
      video.srcObject = event.streams[0] || new MediaStream([event.track]);
      video.hidden = false;
      void video.play().catch(() => setRoomStatus("A videó lejátszásához nyomd meg a lejátszás gombot."));
      setRoomStatus("A megosztott képernyő csatlakozott.");
    };
    peer.connection.onconnectionstatechange = () => {
      const status = peer.connection.connectionState;
      if (status === "connected") setRoomStatus("A képernyőmegosztás aktív.");
      if (status === "failed" || status === "disconnected") {
        setRoomStatus("A képernyőmegosztás kapcsolata megszakadt.");
      }
    };
    return peer;
  }

  async function flushRoomCandidates(peer) {
    if (!peer.connection.remoteDescription) return;
    for (const candidate of peer.pendingCandidates.splice(0)) {
      await peer.connection.addIceCandidate(candidate);
    }
  }

  async function makeRoomOffer(peerId) {
    const peer = createRoomPeer(peerId);
    if (peer.connection.signalingState !== "stable") return;
    const offer = await peer.connection.createOffer();
    await peer.connection.setLocalDescription(offer);
    sendRoomSignal({
      type: "offer",
      from: state.roomClientId,
      to: peerId,
      sdp: peer.connection.localDescription.sdp
    });
  }

  async function handleRoomMessage(message, generation) {
    if (!state.roomActive || generation !== state.roomGeneration) return;
    if (message.type === "error") {
      throw new Error(message.message || "A signaling szolgáltatás hibát jelzett.");
    }
    if (message.type === "joined") {
      setRoomStatus("Csatlakozva. Várakozás a megosztásra…");
      if (state.roomDirection === "publish") {
        for (const peerId of message.peers || []) await makeRoomOffer(peerId);
      }
      return;
    }
    if (message.type === "peer-joined") {
      if (state.roomDirection === "publish") await makeRoomOffer(message.clientId);
      return;
    }
    if (message.type === "peer-left") {
      const peer = state.roomPeers.get(message.clientId);
      peer?.connection.close();
      state.roomPeers.delete(message.clientId);
      if (!state.roomPeers.size) {
        byId("room-remote-video").srcObject = null;
        byId("room-remote-video").hidden = true;
        setRoomStatus("A másik eszköz levált. Várakozás újracsatlakozásra…");
      }
      return;
    }
    if (message.type === "offer" && message.to === state.roomClientId) {
      const peer = createRoomPeer(message.from);
      await peer.connection.setRemoteDescription({ type: "offer", sdp: message.sdp });
      await flushRoomCandidates(peer);
      const answer = await peer.connection.createAnswer();
      await peer.connection.setLocalDescription(answer);
      sendRoomSignal({
        type: "answer",
        from: state.roomClientId,
        to: message.from,
        sdp: peer.connection.localDescription.sdp
      });
      setRoomStatus("A megosztás fogadása folyamatban…");
      return;
    }
    if (message.type === "answer" && message.to === state.roomClientId) {
      const peer = state.roomPeers.get(message.from);
      if (!peer) return;
      await peer.connection.setRemoteDescription({ type: "answer", sdp: message.sdp });
      await flushRoomCandidates(peer);
      return;
    }
    if (message.type === "ice-candidate" && message.to === state.roomClientId) {
      const peer = createRoomPeer(message.from);
      const candidate = message.candidate;
      if (!candidate || typeof candidate.candidate !== "string") return;
      const init = {
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex
      };
      if (peer.connection.remoteDescription) await peer.connection.addIceCandidate(init);
      else peer.pendingCandidates.push(init);
    }
  }

  function connectRoom(room, stream, direction, localStream, clientId) {
    const endpoint = new URL(stream.signalingUrl);
    if (!["wss:", "ws:"].includes(endpoint.protocol) ||
        typeof stream.signalingToken !== "string" ||
        !Number.isFinite(Number(stream.tokenExpiresAt)) ||
        Number(stream.tokenExpiresAt) <= Date.now()) {
      throw new Error("A szerver érvénytelen vagy lejárt signaling adatokat küldött.");
    }
    const generation = ++state.roomGeneration;
    state.roomActive = true;
    state.roomId = room.roomId;
    state.roomCode = room.joinCode || null;
    state.roomClientId = clientId;
    state.roomDirection = direction;
    state.roomStreamId = stream.streamId;
    state.roomLocalStream = localStream;
    state.roomIceServers = Array.isArray(stream.iceServers) ? stream.iceServers : [];
    state.roomPeers = new Map();
    byId("room-create-button").hidden = true;
    byId("room-join-form").hidden = true;
    byId("room-live").hidden = false;
    byId("room-stop-button").hidden = false;
    byId("room-code-panel").hidden = !state.roomCode;
    byId("room-code").textContent = state.roomCode || "";
    byId("room-error").textContent = "";
    if (localStream) {
      const localVideo = byId("room-local-video");
      localVideo.srcObject = localStream;
      localVideo.hidden = false;
    }
    setRoomStatus(direction === "publish"
      ? "A megosztás csatlakozik. A kódot add meg a fogadó eszközön."
      : "Csatlakozás a megosztóhoz…");

    return new Promise((resolve, reject) => {
      const socket = new WebSocket(endpoint.toString());
      state.roomSocket = socket;
      let joined = false;
      const timeout = setTimeout(() => {
        if (!joined) reject(new Error("A signaling szerver nem válaszolt időben."));
      }, 12_000);
      socket.addEventListener("open", () => {
        if (generation !== state.roomGeneration) return socket.close();
        socket.send(JSON.stringify({
          type: "join",
          roomId: room.roomId,
          requestId: crypto.randomUUID(),
          clientId,
          streamId: stream.streamId,
          signalingToken: stream.signalingToken
        }));
        stream.signalingToken = "";
      }, { once: true });
      socket.addEventListener("message", (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          reject(new Error("A signaling szerver hibás üzenetet küldött."));
          return;
        }
        if (!joined && message.type === "joined") {
          joined = true;
          clearTimeout(timeout);
          resolve();
        } else if (!joined && message.type === "error") {
          clearTimeout(timeout);
          reject(new Error(message.message || "A szobához nem sikerült csatlakozni."));
          return;
        }
        void handleRoomMessage(message, generation).catch((error) => {
          const message = error.message || "A WebRTC-kapcsolat hibát jelzett.";
          void stopRoom().then(() => showRoomFailure(message));
        });
      });
      socket.addEventListener("error", () => {
        clearTimeout(timeout);
        if (!joined) reject(new Error("A signaling WebSocket nem érhető el."));
        else if (generation === state.roomGeneration) void stopRoom();
      });
      socket.addEventListener("close", () => {
        clearTimeout(timeout);
        if (!joined) reject(new Error("A signaling kapcsolat a csatlakozás előtt megszakadt."));
        else if (generation === state.roomGeneration && state.roomActive) {
          void stopRoom();
          toast("A signaling kapcsolat megszakadt.");
        }
      });
    });
  }

  async function beginScreenShare() {
    if (!state.user) return openRoomDialog();
    const button = byId("room-create-button");
    button.disabled = true;
    byId("room-error").textContent = "";
    let capture = null;
    let stream = null;
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error("A képernyőrögzítés ezen az eszközön vagy WebView-verzión nem támogatott.");
      }
      capture = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: true
      });
      if (!capture.getVideoTracks().length) throw new Error("A képernyőrögzítés nem adott videósávot.");
      if (!byId("room-dialog").open) {
        capture.getTracks().forEach((track) => track.stop());
        return;
      }
      const room = await invoke("api_create_room", { mode: "screen-share" });
      if (!byId("room-dialog").open) {
        capture.getTracks().forEach((track) => track.stop());
        return;
      }
      const clientId = crypto.randomUUID();
      stream = await invoke("api_create_stream", {
        roomId: room.roomId,
        direction: "publish",
        kind: "screen",
        clientId
      });
      if (!byId("room-dialog").open) {
        capture.getTracks().forEach((track) => track.stop());
        await invoke("api_close_stream", { streamId: stream.streamId });
        return;
      }
      await connectRoom(room, stream, "publish", capture, clientId);
      const videoTrack = capture.getVideoTracks()[0];
      const generation = state.roomGeneration;
      videoTrack.addEventListener("ended", () => {
        if (generation === state.roomGeneration) void stopRoom();
      }, { once: true });
    } catch (error) {
      if (state.roomActive) await stopRoom();
      else {
        capture?.getTracks().forEach((track) => track.stop());
        if (stream?.streamId) {
          await invoke("api_close_stream", { streamId: stream.streamId }).catch((closeError) => {
            toast(closeError.message || "A streamet nem sikerült lezárni.");
          });
        }
      }
      showRoomFailure(error.message || "A képernyőmegosztás nem indítható el.");
    } finally {
      button.disabled = false;
    }
  }

  async function joinScreenShare(event) {
    event.preventDefault();
    if (!state.user) return openRoomDialog();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    byId("room-error").textContent = "";
    let stream = null;
    try {
      const joinCode = String(new FormData(form).get("joinCode") || "").trim().toUpperCase();
      const room = await invoke("api_join_room", { joinCode });
      if (!byId("room-dialog").open) return;
      if (room.mode !== "screen-share") {
        throw new Error("Ez a szobakód nem képernyőmegosztási szobához tartozik.");
      }
      const clientId = crypto.randomUUID();
      stream = await invoke("api_create_stream", {
        roomId: room.roomId,
        direction: "subscribe",
        kind: "screen",
        clientId
      });
      if (!byId("room-dialog").open) {
        await invoke("api_close_stream", { streamId: stream.streamId });
        return;
      }
      await connectRoom(room, stream, "subscribe", null, clientId);
      form.reset();
    } catch (error) {
      if (state.roomActive) await stopRoom();
      else if (stream?.streamId) {
        await invoke("api_close_stream", { streamId: stream.streamId }).catch((closeError) => {
          toast(closeError.message || "A streamet nem sikerült lezárni.");
        });
      }
      showRoomFailure(error.message || "Nem sikerült csatlakozni a megosztáshoz.");
    } finally {
      submit.disabled = false;
    }
  }

  async function stopRoom() {
    if (!state.roomActive && !state.roomStreamId && !state.roomLocalStream) return;
    state.roomGeneration++;
    const socket = state.roomSocket;
    const streamId = state.roomStreamId;
    const localStream = state.roomLocalStream;
    state.roomActive = false;
    state.roomSocket = null;
    state.roomStreamId = null;
    state.roomLocalStream = null;
    if (socket?.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({
          type: "leave",
          roomId: state.roomId,
          requestId: crypto.randomUUID(),
          clientId: state.roomClientId
        }));
      } catch (error) {
        toast(error.message || "A signaling munkamenet nem zárható le tisztán.");
      }
    }
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    for (const peer of state.roomPeers.values()) peer.connection.close();
    state.roomPeers.clear();
    localStream?.getTracks().forEach((track) => track.stop());
    byId("room-local-video").srcObject = null;
    byId("room-local-video").hidden = true;
    byId("room-remote-video").srcObject = null;
    byId("room-remote-video").hidden = true;
    byId("room-code-panel").hidden = true;
    byId("room-live").hidden = true;
    byId("room-create-button").hidden = false;
    byId("room-join-form").hidden = false;
    state.roomId = null;
    state.roomCode = null;
    state.roomClientId = null;
    state.roomDirection = null;
    state.roomIceServers = [];
    if (streamId) {
      try {
        await invoke("api_close_stream", { streamId });
      } catch (error) {
        if (!String(error.message || error).includes("HTTP 404:")) {
          toast(error.message || "A stream leállt, de a szerver nem tudta lezárni.");
        }
      }
      setRoomStatus("A megosztás leállt.");
    }
  }

  async function beginTvPairing() {
    stopTvPairing();
    const generation = state.pairingGeneration;
    const button = byId("start-pairing");
    const codeArea = byId("pairing-code-area");
    button.disabled = true;
    codeArea.hidden = true;
    byId("pairing-create-error").textContent = "";
    byId("pairing-status").textContent = "Kapcsolódás a párosítási szolgáltatáshoz…";
    try {
      const pairing = await invoke("api_create_pairing");
      if (generation !== state.pairingGeneration) return;
      if (typeof pairing.code !== "string" || typeof pairing.pollToken !== "string") {
        throw new Error("A szerver hibás párosítási adatokat küldött.");
      }
      byId("pairing-code").textContent = pairing.code;
      byId("pairing-status").textContent = "Várakozás a telefonon vagy számítógépen történő jóváhagyásra…";
      codeArea.hidden = false;
      button.disabled = false;

      const poll = async () => {
        if (generation !== state.pairingGeneration || !byId("pairing-dialog").open) return;
        try {
          const result = await invoke("api_get_pairing_status", { pollToken: pairing.pollToken });
          if (generation !== state.pairingGeneration) return;
          if (result.status === "paired") {
            setUser(result.user);
            byId("pairing-status").textContent = "Sikeres párosítás. Ez az eszköz mostantól be van jelentkezve.";
            setConnection(true, "Kapcsolódva");
            stopTvPairing();
            void refreshAfterLogin();
            return;
          }
          byId("pairing-status").textContent = "A kód aktív. Jóváhagyásra vár…";
          state.pairingTimer = setTimeout(poll, 1800);
        } catch (error) {
          if (generation !== state.pairingGeneration) return;
          const message = String(error.message || error);
          if (/HTTP 4\d\d:/.test(message)) {
            byId("pairing-status").textContent = message.includes("410")
              ? "A kód lejárt. Kérj egy új kódot."
              : `A párosítás nem folytatható. ${message}`;
            stopTvPairing();
            return;
          }
          byId("pairing-status").textContent = `Kapcsolati hiba, újrapróbálás… ${message}`;
          state.pairingTimer = setTimeout(poll, 3500);
        }
      };
      state.pairingTimer = setTimeout(poll, 800);
    } catch (error) {
      if (generation !== state.pairingGeneration) return;
      byId("pairing-create-error").textContent = error.message || "Nem sikerült párosítási kódot kérni.";
      button.disabled = false;
    }
  }

  function getWindow() {
    return window.__TAURI__?.window?.getCurrentWindow?.();
  }

  function moveRemoteFocus(key) {
    const current = document.activeElement;
    if (current && /^(INPUT|TEXTAREA|SELECT)$/.test(current.tagName)) return false;
    const controls = Array.from(document.querySelectorAll(
      "button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])"
    )).filter((element) => element.getClientRects().length > 0 &&
      (!document.querySelector("dialog[open]") || document.querySelector("dialog[open]").contains(element)));
    if (!controls.length) return false;
    const currentRect = current?.getBoundingClientRect();
    if (!currentRect || !controls.includes(current)) {
      controls[0].focus();
      return true;
    }
    const centerX = currentRect.left + currentRect.width / 2;
    const centerY = currentRect.top + currentRect.height / 2;
    const direction = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1]
    }[key];
    let next = null;
    let bestScore = Infinity;
    for (const candidate of controls) {
      if (candidate === current) continue;
      const rect = candidate.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - centerX;
      const dy = rect.top + rect.height / 2 - centerY;
      const primary = direction[0] ? dx * direction[0] : dy * direction[1];
      if (primary <= 1) continue;
      const secondary = direction[0] ? Math.abs(dy) : Math.abs(dx);
      const score = primary + secondary * 2.5;
      if (score < bestScore) {
        next = candidate;
        bestScore = score;
      }
    }
    if (!next) return false;
    next.focus();
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
    return true;
  }

  async function initialize() {
    try {
      const [session, baseUrl, publicConfig, profile, sessionStorage] = await Promise.all([
        invoke("api_get_session"),
        invoke("api_get_base_url"),
        invoke("api_get_public_config"),
        invoke("api_get_device_profile"),
        invoke("api_get_session_storage")
      ]);
      setUser(session.user);
      state.baseUrl = baseUrl;
      byId("settings-form").elements.baseUrl.value = baseUrl;
      byId("autoplay-toggle").checked = state.autoplay;
      if (state.user) await loadPersonalState(true);
      byId("session-storage-copy").textContent = sessionStorage === "memory"
        ? "Androidon a munkamenet csak az alkalmazás futása alatt él; újraindítás után jelentkezz be újra. A jelszavad nem kerül mentésre."
        : "A munkamenetet az operációs rendszer biztonságos tárhelye védi. A jelszavad nem kerül mentésre.";
      state.turnstileRequired = publicConfig.turnstile?.required === true;
      state.turnstileSiteKey = publicConfig.turnstile?.siteKey || "";
      if (profile) {
        applyDeviceProfile(profile);
      } else {
        applyDeviceProfile(detectDeviceProfile());
        openDeviceProfileDialog(true, state.profile);
      }
    } catch (error) {
      toast(error.message || "Az alkalmazás beállításai nem tölthetők be.");
    }
    await loadHome();
  }

  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      byId("search-input").value = "";
      if (button.dataset.view === "home") showHome();
      if (button.dataset.view === "movies") void loadCatalog("movie");
      if (button.dataset.view === "series") void loadCatalog("tv");
      if (button.dataset.view === "providers") void showProviderBrowser();
      if (button.dataset.view === "added") void loadAddedCatalog();
      if (button.dataset.view === "library") showLibrary();
    });
  });
  document.querySelectorAll('[data-action="pair-tv"]').forEach((button) => {
    button.addEventListener("click", () => byId("pairing-dialog").showModal());
  });
  document.querySelector('[data-action="open-room"]').addEventListener("click", openRoomDialog);
  document.querySelector('[data-action="settings"]').addEventListener("click", async () => {
    try {
      byId("settings-form").elements.baseUrl.value = await invoke("api_get_base_url");
      byId("autoplay-toggle").checked = state.autoplay;
      byId("settings-error").textContent = "";
      byId("settings-dialog").showModal();
    } catch (error) {
      toast(error.message || "A beállítások nem tölthetők be.");
    }
  });
  byId("account-trigger").addEventListener("click", async () => {
    openAccountSettings();
  });
  byId("messages-open").addEventListener("click", openDirectMessages);
  byId("message-search-form").addEventListener("submit", (event) => void searchMessageUsers(event));
  byId("message-send-form").addEventListener("submit", (event) => void sendDirectMessage(event));
  byId("message-older").addEventListener("click", () => {
    const oldest = state.directMessages.items[0]?.id;
    if (oldest) void loadDirectMessageHistory(oldest);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void pollDirectMessages();
  });
  byId("account-profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    const error = byId("account-profile-error");
    submit.disabled = true;
    error.textContent = "";
    try {
      const result = await invoke("api_update_account", {
        displayName: form.elements.displayName.value,
        emailNotifications: form.elements.emailNotifications.checked
      });
      if (!result?.user) throw new Error("A szerver nem küldött frissített fiókadatot.");
      setUser(result.user);
      form.elements.displayName.value = result.user.displayName || "";
      toast("A fiókbeállítások mentve.");
    } catch (requestError) {
      error.textContent = requestError.message || "A fiókbeállítások nem menthetők.";
    } finally {
      submit.disabled = false;
    }
  });
  byId("account-password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    const error = byId("account-password-error");
    const values = new FormData(form);
    submit.disabled = true;
    error.textContent = "";
    try {
      const result = await invoke("api_change_password", {
        currentPassword: String(values.get("currentPassword") || ""),
        newPassword: String(values.get("newPassword") || "")
      });
      form.reset();
      toast(result?.message || "A jelszó módosult.");
    } catch (requestError) {
      error.textContent = requestError.message || "A jelszó nem módosítható.";
    } finally {
      submit.disabled = false;
    }
  });
  byId("account-logout").addEventListener("click", () => void logoutCurrentUser());
  byId("open-my-reviews").addEventListener("click", () => {
    byId("account-dialog").close();
    showMyReviews();
  });
  async function renderTurnstile() {
    if (!state.turnstileRequired) return;
    if (!state.turnstileSiteKey) {
      byId("login-error").textContent = "A biztonsági ellenőrzés nincs konfigurálva a szerveren.";
      return;
    }
    if (state.turnstileWidget !== null) {
      window.turnstile?.reset(state.turnstileWidget);
      state.turnstileToken = "";
      return;
    }
    if (!window.turnstile) {
      byId("login-error").textContent = "A biztonsági ellenőrzés nem tölthető be. Ellenőrizd az internetkapcsolatot.";
      return;
    }
    state.turnstileWidget = window.turnstile.render("#turnstile-container", {
      sitekey: state.turnstileSiteKey,
      callback: (token) => { state.turnstileToken = token; },
      "expired-callback": () => { state.turnstileToken = ""; },
      "error-callback": () => {
        state.turnstileToken = "";
        byId("login-error").textContent = "A biztonsági ellenőrzés hibát jelzett. Próbáld újra.";
      }
    });
  }
  byId("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const authMode = state.authMode;
    const form = new FormData(event.currentTarget);
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    byId("login-error").textContent = "";
    try {
      const result = await invoke(authMode === "register" ? "api_register" : "api_login", {
        email: String(form.get("email") || ""),
        password: String(form.get("password") || ""),
        turnstileToken: state.turnstileToken || null
      });
      setUser(result.user);
      state.turnstileToken = "";
      event.currentTarget.reset();
      byId("account-dialog").close();
      await refreshAfterLogin();
      toast(authMode === "register" ? "A MovieX-fiók létrejött." : "Sikeres bejelentkezés.");
    } catch (error) {
      byId("login-error").textContent = error.message || "A bejelentkezés nem sikerült.";
    } finally {
      submit.disabled = false;
      if (state.turnstileWidget !== null) window.turnstile?.reset(state.turnstileWidget);
    }
  });
  byId("account-auth-toggle").addEventListener("click", () => {
    state.authMode = state.authMode === "login" ? "register" : "login";
    byId("account-auth-title").textContent = state.authMode === "register" ? "Fiók létrehozása" : "Jelentkezz be";
    byId("account-auth-submit").textContent = state.authMode === "register" ? "Regisztráció" : "Bejelentkezés";
    byId("account-auth-toggle").textContent = state.authMode === "register" ? "Már van fiókom" : "Új fiók létrehozása";
    byId("account-reset-request").hidden = state.authMode !== "login";
    byId("login-form").elements.password.autocomplete = state.authMode === "register" ? "new-password" : "current-password";
    byId("login-error").textContent = "";
    state.turnstileToken = "";
    if (state.turnstileWidget !== null) window.turnstile?.reset(state.turnstileWidget);
  });
  byId("account-reset-request").addEventListener("click", async () => {
    const form = byId("login-form");
    const email = form.elements.email.value.trim();
    byId("login-error").textContent = "";
    if (!email) {
      byId("login-error").textContent = "Add meg az e-mail-címedet a visszaállításhoz.";
      form.elements.email.focus();
      return;
    }
    try {
      const result = await invoke("api_request_password_reset", {
        email,
        turnstileToken: state.turnstileToken || null
      });
      byId("login-error").textContent = result?.message || "Ha létezik ilyen fiók, küldtünk rá visszaállító e-mailt.";
    } catch (error) {
      byId("login-error").textContent = error.message || "A jelszó-visszaállítási kérelem nem küldhető el.";
    } finally {
      state.turnstileToken = "";
      if (state.turnstileWidget !== null) window.turnstile?.reset(state.turnstileWidget);
    }
  });
  byId("pairing-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    byId("pairing-error").textContent = "";
    try {
      const result = await invoke("api_claim_tv", { code: String(new FormData(event.currentTarget).get("code") || "") });
      byId("pairing-dialog").close();
      event.currentTarget.reset();
      toast(result.message || "A TV párosítása sikerült.");
    } catch (error) {
      byId("pairing-error").textContent = error.message || "A TV párosítása nem sikerült.";
    } finally {
      submit.disabled = false;
    }
  });
  byId("device-profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const profile = new FormData(event.currentTarget).get("profile");
    if (!profile) {
      byId("device-profile-error").textContent = "Válassz eszköztípust a folytatáshoz.";
      return;
    }
    const wasRequired = state.profileRequired;
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    byId("device-profile-error").textContent = "";
    try {
      const savedProfile = await invoke("api_set_device_profile", { profile });
      applyDeviceProfile(savedProfile);
      state.profileRequired = false;
      byId("device-profile-dialog").close();
      toast("Az eszköztípus mentve.");
      if (wasRequired && ["tv", "streaming_device"].includes(savedProfile)) {
        openPairingDialog();
      }
    } catch (error) {
      byId("device-profile-error").textContent = error.message || "Az eszköztípus nem menthető.";
    } finally {
      submit.disabled = false;
    }
  });
  byId("settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    byId("settings-error").textContent = "";
    try {
      const result = await invoke("api_set_base_url", { baseUrl: event.currentTarget.elements.baseUrl.value });
      event.currentTarget.elements.baseUrl.value = result;
      state.baseUrl = result;
      stopPlayback();
      if (byId("player-dialog").open) byId("player-dialog").close();
      if (byId("details-dialog").open) byId("details-dialog").close();
      byId("settings-dialog").close();
      toast("Az API-alapcím mentve. A katalógus frissül.");
      await loadHome();
    } catch (error) {
      byId("settings-error").textContent = error.message || "A beállítás nem menthető.";
    } finally {
      submit.disabled = false;
    }
  });
  byId("change-device-profile").addEventListener("click", () => {
    byId("settings-dialog").close();
    openDeviceProfileDialog(false);
  });
  byId("autoplay-toggle").addEventListener("change", (event) => {
    state.autoplay = event.currentTarget.checked;
    writeStorage(STORAGE_AUTOPLAY, state.autoplay ? "true" : "false");
  });
  byId("player-fullscreen").addEventListener("click", () => void togglePlayerFullscreen());
  byId("start-pairing").addEventListener("click", () => void beginTvPairing());
  byId("room-create-button").addEventListener("click", () => void beginScreenShare());
  byId("room-join-form").addEventListener("submit", (event) => void joinScreenShare(event));
  byId("room-stop-button").addEventListener("click", () => void stopRoom());
  byId("room-join-form").elements.joinCode.addEventListener("input", (event) => {
    event.currentTarget.value = event.currentTarget.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "");
  });
  byId("pairing-login").addEventListener("click", () => {
    byId("pairing-dialog").close();
    byId("login-error").textContent = "";
    byId("account-dialog").showModal();
    void renderTurnstile();
  });
  byId("search-input").addEventListener("input", (event) => {
    clearTimeout(state.searchTimer);
    const query = event.currentTarget.value;
    if (query.trim().length < 2) {
      if (state.currentView === "search") showHome();
      return;
    }
    state.searchTimer = setTimeout(() => void searchTitles(query), 300);
  });
  byId("retry-button").addEventListener("click", () => {
    const action = state.retryAction || loadHome;
    state.retryAction = null;
    void action();
  });
  document.querySelectorAll("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => button.closest("dialog").close());
  });
  document.querySelectorAll("dialog").forEach((dialog) => {
    dialog.addEventListener("close", () => {
      if (dialog.id === "pairing-dialog") stopTvPairing();
      if (dialog.id === "room-dialog") void stopRoom();
      if (dialog.id === "player-dialog") stopPlayback();
      if (dialog.id === "details-dialog") state.details = emptyDetailsState();
      if (dialog.id === "account-dialog") {
        state.authMode = "login";
        byId("account-auth-title").textContent = "Jelentkezz be";
        byId("account-auth-submit").textContent = "Bejelentkezés";
        byId("account-auth-toggle").textContent = "Új fiók létrehozása";
        byId("account-reset-request").hidden = false;
        byId("login-form").elements.password.autocomplete = "current-password";
        byId("login-form").hidden = false;
        byId("account-panel").hidden = true;
      }
    });
    dialog.addEventListener("cancel", (event) => {
      if (dialog.id === "device-profile-dialog" && state.profileRequired) event.preventDefault();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog &&
          !(dialog.id === "device-profile-dialog" && state.profileRequired)) {
        dialog.close();
      }
    });
  });
  document.querySelectorAll("[data-window-action]").forEach((button) => {
    button.addEventListener("click", async () => {
      const currentWindow = getWindow();
      if (!currentWindow) return;
      if (button.dataset.windowAction === "minimize") await currentWindow.minimize();
      if (button.dataset.windowAction === "maximize") await currentWindow.toggleMaximize();
      if (button.dataset.windowAction === "close") await currentWindow.close();
    });
  });
  window.addEventListener("keydown", async (event) => {
    if (["tv", "streaming_device"].includes(state.profile) &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) &&
        moveRemoteFocus(event.key)) {
      event.preventDefault();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      byId("search-input").focus();
    } else if (event.key === "F11") {
      event.preventDefault();
      const currentWindow = getWindow();
      if (currentWindow) await currentWindow.setFullscreen(!(await currentWindow.isFullscreen()));
    } else if (event.key === "Escape") {
      const currentWindow = getWindow();
      if (currentWindow && await currentWindow.isFullscreen()) await currentWindow.setFullscreen(false);
    }
  });
  window.addEventListener("online", () => void loadHome());
  window.addEventListener("offline", () => {
    setConnection(false, "Nincs internet");
    toast("Nincs internetkapcsolat. Ellenőrizd a hálózatot, majd próbáld újra.");
  });
  window.addEventListener("message", handleEmbeddedPlayerMessage);

  void initialize();
})();
