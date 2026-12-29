(() => {
  const invitation = document.querySelector("#screen-share-invitation");
  const inviteText = document.querySelector("#screen-share-invitation-text");
  const inviteError = document.querySelector("#screen-share-invitation-error");
  const accept = document.querySelector("#screen-share-accept");
  const viewer = document.querySelector("#screen-share-viewer");
  const viewerStatus = document.querySelector("#screen-share-viewer-status");
  const remoteVideo = document.querySelector("#screen-share-remote");
  const indicator = document.querySelector("#screen-share-indicator");
  const localVideo = document.querySelector("#screen-share-local");
  const indicatorStatus = document.querySelector("#screen-share-indicator-status");
  const requestButton = document.querySelector("#screen-share-request");
  const select = document.querySelector("#admin-activity-user");
  const prefCheckbox = document.querySelector("#account-screen-share-enabled");
  const prefSubmit = document.querySelector("#account-screen-share-submit");
  const prefError = document.querySelector("#account-screen-share-error");
  const prefStatus = document.querySelector("#account-screen-share-status");
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  const clientId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  let user = null;
  let session = null;
  let pending = null;
  let timer = null;
  let polling = false;
  let requestPending = false;
  let preferenceVersion = 0;
  let sequence = 0;
  let exitingFullscreen = false;
  let fullscreenExitFailedFor = null;

  function setText(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }
  function updateRequestButton() {
    requestButton.disabled = !user || user.role !== "admin" || !select.value ||
      Number(select.value) === Number(user.id) || Boolean(session) || requestPending;
  }
  function api(path, method, data) {
    return requestApi(path, {
      method, deduplicate: false, headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
  }
  function closeRemote(id) {
    return api(`/screen-share/requests/${encodeURIComponent(id)}/close`, "POST", { clientId });
  }
  function hideIndicator() {
    if (typeof indicator.hidePopover === "function" && indicator.matches(":popover-open")) indicator.hidePopover();
    indicator.hidden = true;
  }
  function showIndicator(name, stream) {
    document.querySelector("#screen-share-indicator-name").textContent = `Megtekinti: ${name}`;
    indicatorStatus.textContent = "Kapcsolódás…";
    localVideo.srcObject = stream;
    indicator.hidden = false;
    if (typeof indicator.showPopover === "function" && !indicator.matches(":popover-open")) indicator.showPopover();
  }
  function stopLocal(item) {
    if (!item) return;
    clearTimeout(item.connectTimeout);
    if (item.stream) item.stream.getTracks().forEach((track) => track.stop());
    if (item.pc) item.pc.close();
    if (item.side === "target") {
      localVideo.srcObject = null;
      hideIndicator();
    } else {
      remoteVideo.srcObject = null;
    }
  }
  async function stopCurrent(message, notify = true) {
    const item = session;
    if (!item) return;
    session = null;
    sequence++;
    stopLocal(item);
    updateRequestButton();
    if (item.side === "admin") viewerStatus.textContent = message;
    else showToast(message);
    if (notify) {
      try {
        await closeRemote(item.id);
      } catch (error) {
        console.warn("A megosztás szerveroldali lezárása nem sikerült:", error.message);
      }
    }
  }
  function gather(pc) {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pc.removeEventListener("icegatheringstatechange", changed);
        reject(new Error("A hálózati kapcsolat előkészítése túllépte az időkorlátot."));
      }, 10000);
      function changed() {
        if (pc.iceGatheringState !== "complete") return;
        clearTimeout(timeout);
        pc.removeEventListener("icegatheringstatechange", changed);
        resolve();
      }
      pc.addEventListener("icegatheringstatechange", changed);
      changed();
    });
  }
  function makePeer(item) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    item.pc = pc;
    pc.addEventListener("connectionstatechange", () => {
      if (session !== item) return;
      if (pc.connectionState === "connected") {
        clearTimeout(item.connectTimeout);
        if (item.side === "admin") viewerStatus.textContent = "A felhasználó által jóváhagyott megosztás aktív.";
        else indicatorStatus.textContent = "A megosztás aktív.";
      } else if (pc.connectionState === "failed") {
        void stopCurrent("A közvetlen kapcsolat nem sikerült. A két hálózat között TURN-kiszolgáló lehet szükséges.");
      }
    });
    return pc;
  }
  function startConnectionTimeout(item) {
    item.connectTimeout = setTimeout(() => {
      if (session === item && item.pc?.connectionState !== "connected") {
        void stopCurrent("A közvetlen kapcsolat nem jött létre. A két hálózat között TURN-kiszolgáló lehet szükséges.");
      }
    }, 30000);
  }
  async function showPending() {
    if (!pending || session || invitation.open || document.hidden || exitingFullscreen) return;
    const requestId = pending.id;
    if (document.fullscreenElement) {
      if (fullscreenExitFailedFor === requestId) return;
      exitingFullscreen = true;
      try {
        await document.exitFullscreen();
      } catch (error) {
        if (pending?.id === requestId && !session) {
          fullscreenExitFailedFor = requestId;
          console.warn("Nem sikerült kilépni a teljes képernyőből:", error.message);
          showToast("A megosztási kéréshez lépj ki a teljes képernyőből.");
        }
        return;
      } finally {
        exitingFullscreen = false;
      }
    }
    if (pending?.id !== requestId || session || invitation.open || document.hidden || document.fullscreenElement) return;
    inviteText.textContent = `${pending.adminName} szeretné megnézni a képernyődet.`;
    setText(inviteError, "");
    accept.disabled = false;
    invitation.showModal();
  }
  async function loadPreference() {
    if (!user) return;
    const id = user.id;
    const version = ++preferenceVersion;
    prefCheckbox.disabled = true;
    prefSubmit.disabled = true;
    try {
      const result = await requestApi("/screen-share/preference", { deduplicate: false });
      if (!user || user.id !== id || version !== preferenceVersion) return;
      prefCheckbox.checked = result.enabled;
      prefCheckbox.disabled = false;
      prefSubmit.disabled = false;
      setText(prefError, "");
    } catch (error) {
      if (version === preferenceVersion) setText(prefError, `A beállítás nem tölthető be: ${error.message}`);
    }
  }
  async function poll() {
    if (!user || polling || (!session && document.hidden)) return;
    const id = user.id;
    const version = sequence;
    const item = session;
    polling = true;
    try {
      if (!item) {
        const result = await requestApi("/screen-share/inbox", { deduplicate: false });
        if (!user || user.id !== id || version !== sequence || session) return;
        pending = result.request;
        if (!pending && invitation.open) invitation.close();
        void showPending();
        return;
      }
      const state = await requestApi(`/screen-share/requests/${encodeURIComponent(item.id)}?clientId=${clientId}`, { deduplicate: false });
      if (!user || user.id !== id || item !== session) return;
      if (state.status === "closed") {
        const message = state.reason === "declined" ? "A felhasználó elutasította a kérést."
          : state.reason === "disabled" ? "A felhasználó kikapcsolta a megosztást."
            : state.reason === "expired" ? "A megosztás kapcsolata lejárt."
              : "A képernyőmegosztás véget ért.";
        await stopCurrent(message, false);
      } else if (item.side === "admin" && state.offer && !item.answering) {
        item.answering = true;
        const pc = makePeer(item);
        pc.addEventListener("track", (event) => {
          if (session === item && event.streams[0]) remoteVideo.srcObject = event.streams[0];
        });
        await pc.setRemoteDescription({ type: "offer", sdp: state.offer });
        await pc.setLocalDescription(await pc.createAnswer());
        await gather(pc);
        if (session !== item) return;
        await api(`/screen-share/requests/${encodeURIComponent(item.id)}/answer`, "POST",
          { clientId, answer: pc.localDescription.sdp });
        if (session === item) {
          viewerStatus.textContent = "Kapcsolódás a jóváhagyott megosztáshoz…";
          startConnectionTimeout(item);
        }
      } else if (item.side === "target" && state.answer && !item.answered) {
        item.answered = true;
        await item.pc.setRemoteDescription({ type: "answer", sdp: state.answer });
      }
    } catch (error) {
      if (item && session === item) await stopCurrent(`A megosztás megszakadt: ${error.message}`);
      else if (!item && user?.id === id) console.warn("A megosztási kérések ellenőrzése nem sikerült:", error.message);
    } finally {
      polling = false;
    }
  }
  function setUser(nextUser) {
    if (user?.id === nextUser?.id && user?.role === nextUser?.role) {
      user = nextUser;
      return;
    }
    if (session) void stopCurrent("A képernyőmegosztás a fiókváltás miatt leállt.");
    user = nextUser;
    sequence++;
    preferenceVersion++;
    pending = null;
    if (invitation.open) invitation.close();
    if (viewer.open) viewer.close();
    clearInterval(timer);
    timer = null;
    prefCheckbox.disabled = true;
    prefSubmit.disabled = true;
    updateRequestButton();
    if (user) {
      void loadPreference();
      void poll();
      timer = setInterval(poll, 5000);
    }
  }

  requestButton.addEventListener("click", async () => {
    if (!user || user.role !== "admin" || !select.value || session || requestPending) return;
    const userId = user.id;
    requestPending = true;
    updateRequestButton();
    try {
      const result = await api("/screen-share/requests", "POST", { userId: Number(select.value), clientId });
      if (!user || user.id !== userId) return;
      session = { id: result.id, side: "admin", pc: null };
      viewerStatus.textContent = "Várakozás a felhasználó jóváhagyására…";
      if (!viewer.open) viewer.showModal();
      void poll();
    } catch (error) {
      showToast(`A megosztás kérése nem sikerült: ${error.message}`);
    } finally {
      requestPending = false;
      updateRequestButton();
    }
  });
  select.addEventListener("change", updateRequestButton);
  document.querySelector("#screen-share-decline").addEventListener("click", async () => {
    const item = pending;
    pending = null;
    if (invitation.open) invitation.close();
    if (session?.side === "target") {
      await stopCurrent("A képernyőmegosztási kérést elutasítottad.");
      return;
    }
    if (!item) return;
    try { await closeRemote(item.id); } catch (error) {
      showToast(`A kérés elutasítása nem sikerült: ${error.message}`);
    }
  });
  invitation.addEventListener("cancel", (event) => {
    event.preventDefault();
    document.querySelector("#screen-share-decline").click();
  });
  accept.addEventListener("click", async () => {
    if (!pending || session) return;
    if (!navigator.mediaDevices?.getDisplayMedia || !window.isSecureContext) {
      setText(inviteError, "A képernyőmegosztáshoz HTTPS és támogatott böngésző szükséges.");
      return;
    }
    const item = { id: pending.id, adminName: pending.adminName, side: "target", pc: null, stream: null };
    const version = ++sequence;
    session = item;
    pending = null;
    accept.disabled = true;
    setText(inviteError, "");
    try {
      const capture = navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const stream = await capture;
      if (session !== item || version !== sequence) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      item.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error("Nem érkezett megosztható videó.");
      stream.getAudioTracks().forEach((audioTrack) => audioTrack.stop());
      track.addEventListener("ended", () => { if (session === item) void stopCurrent("A képernyőmegosztás leállt."); });
      if (invitation.open) invitation.close();
      showIndicator(item.adminName, stream);
      const pc = makePeer(item);
      pc.addTrack(track, stream);
      await pc.setLocalDescription(await pc.createOffer());
      await gather(pc);
      if (session !== item) return;
      await api(`/screen-share/requests/${encodeURIComponent(item.id)}/accept`, "POST",
        { clientId, offer: pc.localDescription.sdp });
      if (session === item) {
        startConnectionTimeout(item);
        void poll();
      }
    } catch (error) {
      if (session === item) await stopCurrent(`A képernyőmegosztás nem indult el: ${error.message}`);
      if (invitation.open) invitation.close();
    } finally {
      accept.disabled = false;
    }
  });
  document.querySelector("#screen-share-stop").addEventListener("click", () => void stopCurrent("A képernyőmegosztást leállítottad."));
  document.querySelector("#screen-share-viewer-close").addEventListener("click", () => viewer.close());
  viewer.addEventListener("close", () => {
    if (session?.side === "admin") void stopCurrent("A képernyőmegosztást bezártad.");
  });
  document.querySelector("#account-screen-share-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!user) return;
    const id = user.id;
    const enabled = prefCheckbox.checked;
    prefSubmit.disabled = true;
    prefCheckbox.disabled = true;
    setText(prefError, "");
    if (!enabled && session?.side === "target") await stopCurrent("A képernyőmegosztást leállítottad.");
    try {
      await api("/screen-share/preference", "PUT", { enabled });
      if (!user || user.id !== id) return;
      if (!enabled && invitation.open) invitation.close();
      if (!enabled) pending = null;
      setText(prefStatus, enabled ? "A megosztási kérések engedélyezve." : "A megosztási kérések kikapcsolva.");
      await loadPreference();
    } catch (error) {
      if (user?.id === id) {
        await loadPreference();
        setText(prefError, `A beállítás mentése nem sikerült: ${error.message}`);
      }
    }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { void showPending(); void poll(); } });
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) fullscreenExitFailedFor = null;
    void showPending();
  });
  window.addEventListener("pagehide", () => {
    if (!session) return;
    const item = session;
    session = null;
    stopLocal(item);
    fetch(`${API_BASE}/screen-share/requests/${encodeURIComponent(item.id)}/close`, {
      method: "POST", credentials: "same-origin", keepalive: true,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId })
    }).catch((error) => console.warn("A megosztás lezárása nem sikerült:", error.message));
  });
  window.moviexScreenShare = { setUser, loadPreference, updateRequestButton };
  setUser(currentUser);
})();
