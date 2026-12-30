(() => {
  "use strict";

  const invoke = (command, args = {}) => {
    const call = window.__TAURI__?.core?.invoke;
    if (typeof call !== "function") throw new Error("A MovieX Connect natív környezete nem érhető el.");
    return call(command, args);
  };
  const byId = (id) => document.getElementById(id);
  const state = {
    user: null,
    home: null,
    profile: null,
    profileRequired: false,
    searchTimer: 0,
    toastTimer: 0,
    pairingTimer: 0,
    pairingGeneration: 0,
    currentView: "home",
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
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[character]);
  const assetUrl = (path, size) => {
    if (typeof path !== "string" || !/^\/[A-Za-z0-9_./-]+$/.test(path) || path.includes("..")) return "";
    return `https://image.tmdb.org/t/p/${size}${path}`;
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

  function setStatus(message, retryable = false) {
    byId("page-content").hidden = true;
    byId("status-view").hidden = false;
    byId("status-message").textContent = message;
    byId("retry-button").hidden = !retryable;
  }

  function normalizeTitle(title) {
    return title && typeof title.title === "string" ? title : null;
  }

  function cardMarkup(title) {
    const poster = assetUrl(title.posterPath, "w342");
    const image = poster
      ? `<img loading="lazy" src="${escapeHtml(poster)}" alt="">`
      : "";
    return `<button class="media-card" type="button" data-title-key="${escapeHtml(title.key || `${title.mediaType}:${title.tmdbId}`)}">
      <span class="poster">${image}<span class="poster-placeholder">${escapeHtml(title.title)}</span></span>
      <span class="media-title">${escapeHtml(title.title)}</span>
      <span class="media-subtitle">${escapeHtml(title.year || title.type || "")}${title.rating ? ` · ★ ${escapeHtml(title.rating)}` : ""}</span>
    </button>`;
  }

  function sectionMarkup(title, titles) {
    const entries = (Array.isArray(titles) ? titles : []).map(normalizeTitle).filter(Boolean);
    if (!entries.length) return "";
    return `<section class="content-section"><div class="section-heading"><h2>${escapeHtml(title)}</h2><span>${entries.length} cím</span></div>
      <div class="card-row">${entries.map(cardMarkup).join("")}</div></section>`;
  }

  function allTitles() {
    if (!state.home) return [];
    return ["trending", "movies", "series"].flatMap((key) => Array.isArray(state.home[key]) ? state.home[key] : []);
  }

  function showHome() {
    state.currentView = "home";
    updateActiveNavigation();
    const titles = allTitles();
    const featured = titles.find((title) => title.backdropPath) || titles[0];
    if (!featured) {
      setStatus("A katalógus jelenleg üres.", true);
      return;
    }
    const backdrop = assetUrl(featured.backdropPath, "w1280");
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
          <div class="hero-actions"><button class="button primary" type="button" data-title-key="${escapeHtml(featured.key || `${featured.mediaType}:${featured.tmdbId}`)}">Részletek</button>
            <button class="button" type="button" data-action="pair-tv">TV csatlakoztatása</button></div>
        </div>
      </section>
      ${sectionMarkup("Népszerű most", state.home.trending)}
      ${sectionMarkup("Filmek", state.home.movies)}
      ${sectionMarkup("Sorozatok", state.home.series)}`;
    bindImages();
    bindTitleButtons();
  }

  function updateActiveNavigation() {
    document.querySelectorAll("[data-view]").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === state.currentView);
    });
  }

  async function loadHome() {
    setStatus("Kapcsolódás a katalógushoz…");
    try {
      state.home = await invoke("api_get_home");
      setConnection(true, "Kapcsolódva");
      showHome();
    } catch (error) {
      setConnection(false, "Nem érhető el");
      setStatus(`A katalógus nem tölthető be. ${error.message || error}`, true);
    }
  }

  async function loadCatalog(mediaType) {
    state.currentView = mediaType === "movie" ? "movies" : "series";
    updateActiveNavigation();
    setStatus("Katalógus betöltése…");
    try {
      const result = await invoke("api_get_catalog", { mediaType, page: 1 });
      const titles = Array.isArray(result.results) ? result.results.filter(normalizeTitle) : [];
      byId("status-view").hidden = true;
      byId("page-content").hidden = false;
      byId("page-content").innerHTML = `<section class="search-results"><h1>${mediaType === "movie" ? "Filmek" : "Sorozatok"}</h1>
        <div class="search-grid">${titles.map(cardMarkup).join("")}</div>${titles.length ? "" : '<p class="empty-state">Nincs megjeleníthető cím.</p>'}</section>`;
      bindImages();
      bindTitleButtons();
    } catch (error) {
      setStatus(`A katalógus nem tölthető be. ${error.message || error}`, true);
    }
  }

  async function searchTitles(query) {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      if (state.currentView === "search") showHome();
      return;
    }
    state.currentView = "search";
    updateActiveNavigation();
    try {
      const result = await invoke("api_search", { query: trimmed });
      if (byId("search-input").value.trim() !== trimmed) return;
      const titles = Array.isArray(result.results) ? result.results.filter(normalizeTitle) : [];
      byId("status-view").hidden = true;
      byId("page-content").hidden = false;
      byId("page-content").innerHTML = `<section class="search-results"><h1>Keresési találatok: ${escapeHtml(trimmed)}</h1>
        <div class="search-grid">${titles.map(cardMarkup).join("")}</div>${titles.length ? "" : '<p class="empty-state">Nincs találat. Próbálj másik keresést.</p>'}</section>`;
      bindImages();
      bindTitleButtons();
    } catch (error) {
      toast(error.message || "A keresés nem sikerült.");
    }
  }

  function openDetails(titleKey) {
    const title = allTitles().find((entry) => (entry.key || `${entry.mediaType}:${entry.tmdbId}`) === titleKey) ||
      document.querySelector(`[data-title-key="${CSS.escape(titleKey)}"]`);
    if (!title) return;
    const isData = typeof title === "object";
    const titleData = isData && title.title ? title : null;
    if (!titleData) {
      const card = document.querySelector(`[data-title-key="${CSS.escape(titleKey)}"]`);
      if (!card) return;
      byId("details-title").textContent = card.querySelector(".media-title")?.textContent || "Részletek";
      byId("details-meta").textContent = card.querySelector(".media-subtitle")?.textContent || "";
      byId("details-description").textContent = "A cím részletei megnyithatók a MovieX webes katalógusában.";
      byId("details-backdrop").replaceChildren();
      byId("details-dialog").showModal();
      return;
    }
    byId("details-title").textContent = titleData.title;
    byId("details-meta").textContent = [titleData.type, titleData.year, titleData.rating && `★ ${titleData.rating}`].filter(Boolean).join(" · ");
    byId("details-description").textContent = titleData.description || "Ehhez a címhez nincs leírás.";
    const backdrop = assetUrl(titleData.backdropPath || titleData.posterPath, "w780");
    byId("details-backdrop").replaceChildren();
    if (backdrop) {
      const image = document.createElement("img");
      image.src = backdrop;
      image.alt = "";
      byId("details-backdrop").append(image);
    }
    byId("details-dialog").showModal();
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
  }

  function setUser(user) {
    state.user = user || null;
    const label = state.user?.displayName || state.user?.email || "Bejelentkezés";
    byId("account-label").textContent = label;
    byId("account-avatar").textContent = state.user ? String(label).trim().charAt(0).toUpperCase() : "?";
    byId("account-trigger").setAttribute("aria-label", state.user ? `Fiók: ${label}` : "Bejelentkezés");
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
      byId("settings-form").elements.baseUrl.value = baseUrl;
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
    });
  });
  document.querySelectorAll('[data-action="pair-tv"]').forEach((button) => {
    button.addEventListener("click", () => byId("pairing-dialog").showModal());
  });
  document.querySelector('[data-action="open-room"]').addEventListener("click", openRoomDialog);
  document.querySelector('[data-action="settings"]').addEventListener("click", async () => {
    try {
      byId("settings-form").elements.baseUrl.value = await invoke("api_get_base_url");
      byId("settings-error").textContent = "";
      byId("settings-dialog").showModal();
    } catch (error) {
      toast(error.message || "A beállítások nem tölthetők be.");
    }
  });
  byId("account-trigger").addEventListener("click", async () => {
    if (!state.user) {
      byId("login-error").textContent = "";
      byId("account-dialog").showModal();
      void renderTurnstile();
      return;
    }
    if (confirm("Kijelentkezel a MovieX-fiókból?")) {
      try {
        await stopRoom();
        await invoke("api_logout");
        setUser(null);
        toast("Sikeresen kijelentkeztél.");
      } catch (error) {
        toast(error.message || "A kijelentkezés nem sikerült.");
      }
    }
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
    const form = new FormData(event.currentTarget);
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    byId("login-error").textContent = "";
    try {
      const result = await invoke("api_login", {
        email: String(form.get("email") || ""),
        password: String(form.get("password") || ""),
        turnstileToken: state.turnstileToken || null
      });
      setUser(result.user);
      state.turnstileToken = "";
      event.currentTarget.reset();
      byId("account-dialog").close();
      toast("Sikeres bejelentkezés.");
    } catch (error) {
      byId("login-error").textContent = error.message || "A bejelentkezés nem sikerült.";
    } finally {
      submit.disabled = false;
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
  byId("retry-button").addEventListener("click", () => void loadHome());
  document.querySelectorAll("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => button.closest("dialog").close());
  });
  document.querySelectorAll("dialog").forEach((dialog) => {
    dialog.addEventListener("close", () => {
      if (dialog.id === "pairing-dialog") stopTvPairing();
      if (dialog.id === "room-dialog") void stopRoom();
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

  void initialize();
})();
