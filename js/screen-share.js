(() => {
  const invitation = document.querySelector("#screen-share-invitation");
  const inviteText = document.querySelector("#screen-share-invitation-text");
  const inviteError = document.querySelector("#screen-share-invitation-error");
  const accept = document.querySelector("#screen-share-accept");
  const audioToggle = document.querySelector("#screen-share-audio-toggle");
  const viewer = document.querySelector("#screen-share-viewer");
  const viewerStatus = document.querySelector("#screen-share-viewer-status");
  const viewerStats = document.querySelector("#screen-share-viewer-stats");
  const viewerMute = document.querySelector("#screen-share-viewer-mute");
  const viewerFullscreen = document.querySelector("#screen-share-viewer-fullscreen");
  const viewerPip = document.querySelector("#screen-share-viewer-pip");
  const viewerCall = document.querySelector("#screen-share-viewer-call");
  const viewerShowControls = document.querySelector("#screen-share-viewer-show-controls");
  const viewerCallStatus = document.querySelector("#screen-share-call-status");
  const remoteVideo = document.querySelector("#screen-share-remote");
  const indicator = document.querySelector("#screen-share-indicator");
  const indicatorName = document.querySelector("#screen-share-indicator-name");
  const localVideo = document.querySelector("#screen-share-local");
  const indicatorStatus = document.querySelector("#screen-share-indicator-status");
  const indicatorCall = document.querySelector("#screen-share-call-start");
  const indicatorHide = document.querySelector("#screen-share-indicator-hide");
  const indicatorRestore = document.querySelector("#screen-share-restore");
  const callDialog = document.querySelector("#screen-share-call-dialog");
  const callText = document.querySelector("#screen-share-call-text");
  const callError = document.querySelector("#screen-share-call-error");
  const callAccept = document.querySelector("#screen-share-call-accept");
  const callDecline = document.querySelector("#screen-share-call-decline");
  const callBar = document.querySelector("#screen-share-call-bar");
  const callBarStatus = document.querySelector("#screen-share-call-bar-status");
  const callMute = document.querySelector("#screen-share-call-mute");
  const callHangup = document.querySelector("#screen-share-call-hangup");
  const callAudio = document.querySelector("#screen-share-call-audio");
  const requestButton = document.querySelector("#screen-share-request");
  const select = document.querySelector("#admin-activity-user");
  const prefCheckbox = document.querySelector("#account-screen-share-enabled");
  const prefAutoAccept = document.querySelector("#account-screen-share-auto-accept");
  const prefAutoHide = document.querySelector("#account-screen-share-auto-hide");
  const prefHideSeconds = document.querySelector("#account-screen-share-hide-seconds");
  const prefAutoContent = document.querySelector("#account-screen-share-auto-content");
  const prefAutoFullscreen = document.querySelector("#account-screen-share-auto-fullscreen");
  const prefSubmit = document.querySelector("#account-screen-share-submit");
  const prefError = document.querySelector("#account-screen-share-error");
  const prefStatus = document.querySelector("#account-screen-share-status");
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  const clientId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const defaultPreferences = {
    enabled: true, autoAccept: true, autoHideIndicator: true, indicatorHideSeconds: 4,
    autoContentOnly: true, autoFullscreen: true
  };
  const minHideSeconds = 2;
  const maxHideSeconds = 60;
  let user = null;
  let session = null;
  let pending = null;
  let timer = null;
  let polling = false;
  let pollQueued = false;
  let requestPending = false;
  let preferenceVersion = 0;
  let preferenceLoaded = false;
  let preferencePromise = null;
  let preferences = { ...defaultPreferences };
  let sequence = 0;
  let exitingFullscreen = false;
  let fullscreenExitFailedFor = null;
  let iceConfigPromise = null;
  let autoAttemptedId = null;
  let indicatorVisible = false;
  let indicatorHideTimer = null;
  let voiceCall = null;
  let incomingCall = null;
  let callStarting = false;
  let callPollTimer = null;
  let viewerContentOnly = false;
  let viewerGestureArmed = false;
  let viewerPlaybackBlocked = false;
  let viewerAutoFullscreenAttempted = false;

  function setText(element, message) {
    if (!element) return;
    element.textContent = message;
    element.hidden = !message;
  }
  function updateRequestButton() {
    if (!requestButton) return;
    requestButton.disabled = !user || user.role !== "admin" || !select?.value ||
      Number(select.value) === Number(user.id) || Boolean(session) || requestPending;
  }
  function api(path, method, data) {
    const apiPath = path.startsWith("/screen-share/")
      ? path
      : `/screen-share/${path.replace(/^\/+/, "")}`;
    return requestApi(apiPath, {
      method, deduplicate: false, headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
  }
  function closeRemote(id) {
    return api(`/screen-share/requests/${encodeURIComponent(id)}/close`, "POST", { clientId });
  }
  function normalizePreferences(value) {
    const seconds = Number(value?.indicatorHideSeconds);
    return {
      enabled: value?.enabled !== false,
      autoAccept: value?.autoAccept !== false,
      autoHideIndicator: value?.autoHideIndicator !== false,
      indicatorHideSeconds: Number.isInteger(seconds) && seconds >= minHideSeconds &&
        seconds <= maxHideSeconds ? seconds : defaultPreferences.indicatorHideSeconds,
      autoContentOnly: value?.autoContentOnly !== false,
      autoFullscreen: value?.autoFullscreen !== false
    };
  }
  function setPreferenceInputsDisabled(disabled) {
    for (const input of [prefCheckbox, prefAutoAccept, prefAutoHide, prefHideSeconds, prefAutoContent,
      prefAutoFullscreen, prefSubmit]) {
      if (input) input.disabled = disabled;
    }
  }
  function applyPreferenceInputs() {
    if (prefCheckbox) prefCheckbox.checked = preferences.enabled;
    if (prefAutoAccept) prefAutoAccept.checked = preferences.autoAccept;
    if (prefAutoHide) prefAutoHide.checked = preferences.autoHideIndicator;
    if (prefHideSeconds) prefHideSeconds.value = String(preferences.indicatorHideSeconds);
    if (prefAutoContent) prefAutoContent.checked = preferences.autoContentOnly;
    if (prefAutoFullscreen) prefAutoFullscreen.checked = preferences.autoFullscreen;
  }
  function clearIndicatorHide() {
    if (indicatorHideTimer !== null) {
      clearTimeout(indicatorHideTimer);
      indicatorHideTimer = null;
    }
  }
  function hideIndicator(showRestore = false) {
    clearIndicatorHide();
    if (typeof indicator.hidePopover === "function" && indicator.matches(":popover-open")) {
      indicator.hidePopover();
    }
    indicator.hidden = true;
    indicatorVisible = false;
    if (indicatorRestore) {
      indicatorRestore.hidden = !(showRestore && session?.side === "target" && session.stream);
    }
  }
  function scheduleIndicatorHide() {
    clearIndicatorHide();
    if (session?.side !== "target" || !indicatorVisible || !preferences.autoHideIndicator) return;
    const seconds = Math.min(maxHideSeconds, Math.max(minHideSeconds, Number(preferences.indicatorHideSeconds) || 4));
    indicatorHideTimer = setTimeout(() => {
      indicatorHideTimer = null;
      if (session?.side === "target" && indicatorVisible) hideIndicator(true);
    }, seconds * 1000);
  }
  function showIndicator(name, stream, hasAudio = false, keepStatus = false) {
    if (indicatorName) indicatorName.textContent = `Megtekinti: ${name || ""}`;
    if (!keepStatus) {
      indicatorStatus.textContent = hasAudio ? "Kapcsolódás… rendszerhang megosztásával" : "Kapcsolódás…";
    }
    localVideo.srcObject = stream;
    indicator.hidden = false;
    indicatorVisible = true;
    if (indicatorRestore) indicatorRestore.hidden = true;
    if (typeof indicator.showPopover === "function" && !indicator.matches(":popover-open")) {
      indicator.showPopover();
    }
    scheduleIndicatorHide();
  }
  function syncIndicatorAutoHide() {
    if (session?.side !== "target" || !indicatorVisible) return;
    if (preferences.autoHideIndicator) scheduleIndicatorHide();
    else clearIndicatorHide();
  }
  function setViewerContentOnly(enabled) {
    viewerContentOnly = Boolean(enabled);
    if (viewer?.classList?.toggle) viewer.classList.toggle("is-content-only", viewerContentOnly);
    if (viewerShowControls) {
      viewerShowControls.hidden = !viewerContentOnly;
      viewerShowControls.textContent = "Vezérlők megjelenítése";
    }
  }
  function disarmViewerGestureUnlock() {
    if (!viewerGestureArmed) return;
    viewerGestureArmed = false;
    document.removeEventListener("pointerdown", unlockViewerGesture);
    document.removeEventListener("keydown", unlockViewerGesture);
  }
  function armViewerGestureUnlock() {
    if (viewerGestureArmed) return;
    viewerGestureArmed = true;
    document.addEventListener("pointerdown", unlockViewerGesture);
    document.addEventListener("keydown", unlockViewerGesture);
  }
  function unlockViewerGesture() {
    disarmViewerGestureUnlock();
    if (session?.side === "admin" && remoteVideo?.srcObject) {
      viewerPlaybackBlocked = false;
      remoteVideo.muted = false;
      try {
        const played = remoteVideo.play?.();
        if (played?.catch) played.catch(() => {});
      } catch (error) {
        console.warn("A megosztott hang lejátszása nem sikerült:", error.message);
      }
    }
    if (preferences.autoFullscreen && session?.side === "admin" && remoteVideo?.srcObject &&
        !document.fullscreenElement && typeof remoteVideo?.requestFullscreen === "function") {
      try {
        const requested = remoteVideo.requestFullscreen();
        if (requested?.catch) requested.catch(() => {});
      } catch {
        // Fullscreen remains available from the viewer button.
      }
    }
    syncViewerControls();
  }
  function startViewerMediaAutomatically() {
    if (session?.side !== "admin" || !remoteVideo?.srcObject) return;
    remoteVideo.muted = false;
    try {
      const played = remoteVideo.play?.();
      if (played?.catch) {
        played.catch(() => {
          viewerPlaybackBlocked = true;
          armViewerGestureUnlock();
        });
      }
    } catch (error) {
      viewerPlaybackBlocked = true;
      armViewerGestureUnlock();
      console.warn("A megosztott hang automatikus indítása nem sikerült:", error.message);
    }
    if (preferences.autoFullscreen && !viewerAutoFullscreenAttempted && !document.fullscreenElement &&
        typeof remoteVideo?.requestFullscreen === "function") {
      viewerAutoFullscreenAttempted = true;
      try {
        const requested = remoteVideo.requestFullscreen();
        if (requested?.catch) {
          requested.catch(() => {
            armViewerGestureUnlock();
            showToast("A teljes képernyős nézet a megosztott kép megérintésével nyílik meg.");
          });
        }
      } catch {
        armViewerGestureUnlock();
      }
    }
    syncViewerControls();
  }
  function syncViewerControls() {
    if (viewerMute) {
      viewerMute.textContent = remoteVideo?.muted ? "Hang be" : "Némítás";
      viewerMute.setAttribute?.("aria-pressed", String(Boolean(remoteVideo?.muted)));
      viewerMute.disabled = !remoteVideo?.srcObject;
    }
    if (viewerFullscreen) {
      viewerFullscreen.textContent = document.fullscreenElement ? "Kilépés a teljes képernyőből" : "Teljes képernyő";
      viewerFullscreen.disabled = !remoteVideo?.srcObject ||
        (!document.fullscreenElement && typeof remoteVideo?.requestFullscreen !== "function");
    }
    if (viewerPip) {
      const canPip = Boolean(remoteVideo?.srcObject) &&
        (typeof remoteVideo?.requestPictureInPicture === "function" || Boolean(document.pictureInPictureElement));
      viewerPip.disabled = !canPip;
      viewerPip.textContent = document.pictureInPictureElement ? "Kilépés a képből" : "Kép a képben";
    }
    syncCallControls();
  }
  function syncCallControls() {
    const available = Boolean(session?.connected && !voiceCall && !incomingCall && !callStarting);
    const label = voiceCall ? "Hanghívás aktív" : callStarting ? "Hívás…" : "Hanghívás";
    if (viewerCall) {
      viewerCall.disabled = !(available && session?.side === "admin");
      viewerCall.textContent = label;
    }
    if (indicatorCall) {
      indicatorCall.disabled = !(available && session?.side === "target");
      indicatorCall.textContent = label;
    }
  }
  function updateCallBar(message) {
    if (!callBar) return;
    callBar.hidden = !message;
    if (message && callBarStatus) callBarStatus.textContent = message;
  }
  function setViewerCallStatus(message) {
    if (!viewerCallStatus) return;
    viewerCallStatus.textContent = message || "";
    viewerCallStatus.hidden = !message;
  }
  function clearCallPollTimer() {
    if (callPollTimer !== null) {
      clearTimeout(callPollTimer);
      callPollTimer = null;
    }
  }
  function cleanupVoiceCallLocal(message) {
    clearCallPollTimer();
    const call = voiceCall;
    voiceCall = null;
    incomingCall = null;
    if (call?.stream) {
      try {
        call.stream.getTracks?.().forEach((track) => track.stop());
      } catch (error) {
        console.warn("A hanghívás sávjainak leállítása nem sikerült:", error.message);
      }
    }
    if (call?.pc) {
      try {
        call.pc.close();
      } catch (error) {
        console.warn("A hanghívás kapcsolatának lezárása nem sikerült:", error.message);
      }
    }
    if (callAudio) {
      try { callAudio.pause?.(); } catch (error) { console.warn("A hanghívás leállítása nem sikerült:", error.message); }
      callAudio.srcObject = null;
    }
    if (callDialog?.open) callDialog.close();
    if (callError) setText(callError, "");
    if (callMute) {
      callMute.textContent = "Némítás";
      callMute.setAttribute?.("aria-pressed", "false");
    }
    updateCallBar("");
    setViewerCallStatus("");
    syncCallControls();
    if (message) showToast(message);
  }
  function stopStats(item) {
    if (item?.statsTimer) clearInterval(item.statsTimer);
    if (item) item.statsTimer = null;
  }
  async function updateViewerStats(item) {
    if (session !== item || item.pc?.connectionState !== "connected" || !viewerStats ||
        typeof item.pc.getStats !== "function") return;
    try {
      const report = await item.pc.getStats();
      if (session !== item) return;
      let inbound = null;
      report?.forEach?.((stat) => {
        if (stat?.type === "inbound-rtp" && (stat.kind === "video" || stat.mediaType === "video")) {
          inbound = stat;
        }
      });
      if (!inbound) return;
      const parts = ["Kapcsolat aktív"];
      const width = Number(inbound.frameWidth) || 0;
      const height = Number(inbound.frameHeight) || 0;
      if (width && height) parts.push(`${width}×${height}`);
      const fps = Number(inbound.framesPerSecond) || 0;
      if (fps > 0) parts.push(`${Math.round(fps)} fps`);
      const received = Number(inbound.bytesReceived) || 0;
      if (received > 0) parts.push(`${(received / 1048576).toFixed(1)} MB`);
      viewerStats.textContent = parts.join(" · ");
      viewerStats.hidden = false;
    } catch (error) {
      console.warn("A kapcsolat statisztikája nem olvasható:", error.message);
    }
  }
  function startStats(item) {
    stopStats(item);
    if (!item.pc || typeof item.pc.getStats !== "function") return;
    item.statsTimer = setInterval(() => { void updateViewerStats(item); }, 2000);
    void updateViewerStats(item);
  }
  function stopLocal(item) {
    if (!item) return;
    clearTimeout(item.connectTimeout);
    stopStats(item);
    if (item.stream) item.stream.getTracks().forEach((track) => track.stop());
    if (item.pc) item.pc.close();
    item.connected = false;
    if (item.side === "target") {
      localVideo.srcObject = null;
      hideIndicator(false);
      if (indicatorRestore) indicatorRestore.hidden = true;
    } else {
      remoteVideo.srcObject = null;
      remoteVideo.muted = false;
      viewerAutoFullscreenAttempted = false;
      viewerPlaybackBlocked = false;
      disarmViewerGestureUnlock();
      if (viewerStats) {
        viewerStats.textContent = "";
        viewerStats.hidden = true;
      }
      setViewerContentOnly(false);
      syncViewerControls();
    }
  }
  async function stopCurrent(message, notify = true) {
    const item = session;
    if (!item) return;
    session = null;
    sequence++;
    pollQueued = false;
    if (voiceCall || incomingCall) cleanupVoiceCallLocal();
    stopLocal(item);
    updateRequestButton();
    syncCallControls();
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
  function loadIceConfig() {
    if (!iceConfigPromise) {
      iceConfigPromise = requestApi("/screen-share/config", { deduplicate: false })
        .then((result) => Array.isArray(result?.iceServers) ? result.iceServers : [])
        .catch((error) => {
          console.warn("A hálózati konfiguráció nem tölthető be:", error.message);
          return [];
        });
    }
    return iceConfigPromise;
  }
  function gather(pc) {
    if (pc.iceGatheringState === "complete") return Promise.resolve({ complete: true });
    return new Promise((resolve) => {
      let finished = false;
      let timeout = null;
      function finish(complete) {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        pc.removeEventListener?.("icegatheringstatechange", changed);
        resolve({ complete });
      }
      function changed() {
        if (pc.iceGatheringState !== "complete") return;
        finish(true);
      }
      timeout = setTimeout(() => {
        console.warn("Az ICE-jelöltek gyűjtése időkorlát miatt részlegesen folytatódik.");
        finish(false);
      }, 10000);
      pc.addEventListener?.("icegatheringstatechange", changed);
      changed();
    });
  }
  function handlePeerState(item, pc) {
    if (session !== item) return;
    const state = pc.connectionState;
    if (state === "connected") {
      clearTimeout(item.connectTimeout);
      item.connected = true;
      if (item.side === "admin") {
        viewerStatus.textContent = item.audio
          ? "A felhasználó által jóváhagyott megosztás aktív, rendszerhanggal."
          : "A felhasználó által jóváhagyott megosztás aktív.";
        syncViewerControls();
        startStats(item);
        if (preferences.autoContentOnly && !viewerContentOnly) setViewerContentOnly(true);
      } else {
        indicatorStatus.textContent = item.audio
          ? "A megosztás aktív · rendszerhang is megosztva."
          : "A megosztás aktív.";
        scheduleIndicatorHide();
      }
    } else if (state === "disconnected") {
      item.connected = false;
      const text = "A kapcsolat megszakadt, újracsatlakozás folyamatban…";
      if (item.side === "admin") viewerStatus.textContent = text;
      else indicatorStatus.textContent = text;
      syncCallControls();
    } else if (state === "failed") {
      void stopCurrent("A közvetlen kapcsolat nem sikerült. A két hálózat között TURN-kiszolgáló lehet szükséges.");
    } else if (state === "connecting") {
      if (item.side === "admin") viewerStatus.textContent = "Kapcsolódás a jóváhagyott megosztáshoz…";
      else indicatorStatus.textContent = "Kapcsolódás a megtekintőhöz…";
    }
  }
  async function makePeer(item) {
    const iceServers = await loadIceConfig();
    if (session !== item) return null;
    const pc = new RTCPeerConnection({ iceServers });
    item.pc = pc;
    if (item.side === "admin") {
      pc.addEventListener("track", (event) => {
        if (session !== item) return;
        const stream = event.streams?.[0] ||
          (event.track && typeof MediaStream === "function" ? new MediaStream([event.track]) : null);
        if (stream) {
          remoteVideo.srcObject = stream;
          remoteVideo.muted = false;
          viewerAutoFullscreenAttempted = false;
          startViewerMediaAutomatically();
          syncViewerControls();
        }
      });
    }
    pc.addEventListener("connectionstatechange", () => handlePeerState(item, pc));
    return pc;
  }
  function startConnectionTimeout(item) {
    item.connectTimeout = setTimeout(() => {
      if (session === item && item.pc?.connectionState !== "connected") {
        void stopCurrent("A közvetlen kapcsolat nem jött létre. A két hálózat között TURN-kiszolgáló lehet szükséges.");
      }
    }, 30000);
  }
  async function captureDisplay(wantsAudio) {
    try {
      return await navigator.mediaDevices.getDisplayMedia({ video: true, audio: wantsAudio });
    } catch (error) {
      if (!wantsAudio || !["TypeError", "NotSupportedError", "OverconstrainedError"].includes(error?.name)) {
        throw error;
      }
      console.warn("A rendszerhang megosztása nem támogatott, csak videóval indul:", error.message);
      return navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    }
  }
  async function createCallPeer() {
    const iceServers = await loadIceConfig();
    if (typeof RTCPeerConnection !== "function") {
      throw new Error("A hanghívás nem támogatott ebben a böngészőben.");
    }
    const pc = new RTCPeerConnection({ iceServers });
    pc.addEventListener("track", (event) => {
      const stream = event.streams?.[0] ||
        (event.track && typeof MediaStream === "function" ? new MediaStream([event.track]) : null);
      if (!stream || !callAudio) return;
      callAudio.srcObject = stream;
      try {
        const playing = callAudio.play?.();
        if (playing?.catch) playing.catch(() => {});
      } catch (error) {
        console.warn("A hanghívás bejövő hangjának lejátszása nem sikerült:", error.message);
      }
    });
    pc.addEventListener("connectionstatechange", () => {
      if (voiceCall?.pc !== pc) return;
      if (pc.connectionState === "failed") {
        void endVoiceCall("A hanghívás kapcsolata megszakadt.", { notify: true });
      }
    });
    return pc;
  }
  function applyCallMute(muted) {
    if (!voiceCall) return;
    voiceCall.muted = Boolean(muted);
    const tracks = typeof voiceCall.stream?.getAudioTracks === "function"
      ? voiceCall.stream.getAudioTracks()
      : voiceCall.stream?.getTracks?.() || [];
    for (const track of tracks) track.enabled = !voiceCall.muted;
    if (callMute) {
      callMute.textContent = voiceCall.muted ? "Némítás ki" : "Némítás";
      callMute.setAttribute?.("aria-pressed", String(voiceCall.muted));
    }
  }
  async function finishOutgoingCall(call, item) {
    const active = voiceCall;
    if (!active || active.role !== "caller" || active.answered) return;
    active.answered = true;
    try {
      await active.pc.setRemoteDescription({ type: "answer", sdp: call.answer });
      if (session !== item || voiceCall !== active) return;
      active.status = "active";
      updateCallBar("Hanghívás aktív");
      if (item.side === "admin") setViewerCallStatus("Hanghívás aktív.");
      syncCallControls();
    } catch (error) {
      if (session === item && voiceCall === active) {
        await endVoiceCall(`A hanghívás kapcsolódása nem sikerült: ${error.message}`);
      }
    }
  }
  async function endVoiceCall(message, options = {}) {
    const item = session;
    const hasCall = Boolean(voiceCall || incomingCall);
    if (hasCall && item && options.notify !== false) {
      try {
        await api(`/screen-share/requests/${encodeURIComponent(item.id)}/call`, "POST",
          { clientId, action: "end" });
      } catch (error) {
        console.warn("A hanghívás bontása nem sikerült:", error.message);
      }
    }
    cleanupVoiceCallLocal(hasCall ? message : "");
  }
  async function startVoiceCall() {
    if (!session?.connected || voiceCall || incomingCall || callStarting) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      showToast("A hanghíváshoz mikrofon és HTTPS szükséges.");
      return;
    }
    const item = session;
    callStarting = true;
    syncCallControls();
    let stream = null;
    let pc = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (session !== item) {
        stream?.getTracks?.().forEach((track) => track.stop());
        return;
      }
      pc = await createCallPeer();
      if (session !== item) return;
      for (const track of stream.getTracks?.() || []) pc.addTrack(track, stream);
      await pc.setLocalDescription(await pc.createOffer());
      await gather(pc);
      if (session !== item) return;
      const result = await api(`/screen-share/requests/${encodeURIComponent(item.id)}/call`, "POST",
        { clientId, action: "start", offer: pc.localDescription.sdp });
      if (session !== item) return;
      voiceCall = {
        callId: result?.call?.id || null,
        role: "caller",
        pc,
        stream,
        muted: false,
        answered: false,
        status: "ringing"
      };
      updateCallBar("Hanghívás folyamatban…");
      if (item.side === "admin") setViewerCallStatus("Hanghívás folyamatban…");
      syncCallControls();
      scheduleCallPoll();
    } catch (error) {
      try { stream?.getTracks?.().forEach((track) => track.stop()); } catch (cleanupError) {
        console.warn("A mikrofon leállítása nem sikerült:", cleanupError.message);
      }
      try { pc?.close?.(); } catch (cleanupError) {
        console.warn("A hanghívás kapcsolatának lezárása nem sikerült:", cleanupError.message);
      }
      if (session === item) showToast(`A hanghívás nem indult el: ${error.message}`);
    } finally {
      callStarting = false;
      syncCallControls();
    }
  }
  async function acceptIncomingCall() {
    if (!incomingCall || !session || voiceCall || callStarting) return;
    const item = session;
    const incoming = incomingCall;
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      setText(callError, "A hanghíváshoz mikrofon és HTTPS szükséges.");
      return;
    }
    callStarting = true;
    if (callAccept) callAccept.disabled = true;
    if (callDecline) callDecline.disabled = true;
    setText(callError, "");
    syncCallControls();
    let stream = null;
    let pc = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (session !== item || incomingCall !== incoming) {
        stream?.getTracks?.().forEach((track) => track.stop());
        return;
      }
      pc = await createCallPeer();
      if (session !== item || incomingCall !== incoming) return;
      for (const track of stream.getTracks?.() || []) pc.addTrack(track, stream);
      await pc.setRemoteDescription({ type: "offer", sdp: incoming.offer });
      await pc.setLocalDescription(await pc.createAnswer());
      await gather(pc);
      if (session !== item || incomingCall !== incoming) return;
      const result = await api(`/screen-share/requests/${encodeURIComponent(item.id)}/call`, "POST",
        { clientId, action: "accept", answer: pc.localDescription.sdp });
      if (session !== item || incomingCall !== incoming) return;
      voiceCall = {
        callId: result?.call?.id || incoming.id,
        role: "callee",
        pc,
        stream,
        muted: false,
        answered: true,
        status: "active"
      };
      incomingCall = null;
      if (callDialog?.open) callDialog.close();
      updateCallBar("Hanghívás aktív");
      if (item.side === "admin") setViewerCallStatus("Hanghívás aktív.");
      syncCallControls();
      scheduleCallPoll();
    } catch (error) {
      try { stream?.getTracks?.().forEach((track) => track.stop()); } catch (cleanupError) {
        console.warn("A mikrofon leállítása nem sikerült:", cleanupError.message);
      }
      try { pc?.close?.(); } catch (cleanupError) {
        console.warn("A hanghívás kapcsolatának lezárása nem sikerült:", cleanupError.message);
      }
      if (session === item && incomingCall === incoming) {
        try {
          await api(`/screen-share/requests/${encodeURIComponent(item.id)}/call`, "POST",
            { clientId, action: "decline" });
        } catch (declineError) {
          console.warn("A hanghívás elutasítása nem sikerült:", declineError.message);
        }
        cleanupVoiceCallLocal(`A hanghívás fogadása nem sikerült: ${error.message}`);
      }
    } finally {
      callStarting = false;
      if (callAccept) callAccept.disabled = false;
      if (callDecline) callDecline.disabled = false;
      syncCallControls();
    }
  }
  async function declineIncomingCall() {
    const incoming = incomingCall;
    if (!incoming) return;
    const item = session;
    incomingCall = null;
    if (callDialog?.open) callDialog.close();
    updateCallBar("");
    syncCallControls();
    if (!item) return;
    try {
      await api(`/screen-share/requests/${encodeURIComponent(item.id)}/call`, "POST",
        { clientId, action: "decline" });
    } catch (error) {
      showToast(`A hanghívás elutasítása nem sikerült: ${error.message}`);
    }
  }
  async function handleCallState(call, item) {
    if (session !== item) return;
    if (!call) {
      if (voiceCall || incomingCall) cleanupVoiceCallLocal("A hanghívás véget ért.");
      return;
    }
    if (call.status === "ringing") {
      if (voiceCall?.role === "caller") return;
      if (!voiceCall && !incomingCall && call.caller !== item.side && call.offer) {
        incomingCall = { id: call.id, offer: call.offer };
        if (callText) callText.textContent = `${item.adminName || "A partnere"} hanghívást indít.`;
        if (callError) setText(callError, "");
        if (callAccept) callAccept.disabled = false;
        if (callDecline) callDecline.disabled = false;
        updateCallBar("Bejövő hanghívás…");
        if (callDialog && !callDialog.open) callDialog.showModal();
        syncCallControls();
      }
      return;
    }
    if (call.status === "active") {
      if (voiceCall?.role === "caller" && !voiceCall.answered && call.answer) {
        await finishOutgoingCall(call, item);
      } else if (voiceCall && voiceCall.status !== "active") {
        voiceCall.status = "active";
        voiceCall.answered = true;
        updateCallBar("Hanghívás aktív");
        if (item.side === "admin") setViewerCallStatus("Hanghívás aktív.");
        syncCallControls();
      }
      return;
    }
    if (call.status === "ended" || call.status === "declined") {
      if (voiceCall && (!voiceCall.callId || !call.id || voiceCall.callId === call.id)) {
        const message = call.reason === "declined" ? "A hanghívást elutasították."
          : call.reason === "cancelled" ? "A hanghívás megszakadt."
            : call.reason === "timeout" ? "A hanghívás nem ért el választ."
              : call.reason === "stopped" || call.reason === "disabled" || call.reason === "expired"
                ? "A hanghívás a megosztás végét követően bontva."
                : "A hanghívás véget ért.";
        cleanupVoiceCallLocal(message);
      } else if (incomingCall && (!call.id || incomingCall.id === call.id)) {
        const message = call.reason === "cancelled" ? "A hanghívás megszakadt."
          : call.reason === "declined" ? "A hanghívást elutasították."
            : "A hanghívás véget ért.";
        cleanupVoiceCallLocal(message);
      }
    }
  }
  function scheduleCallPoll() {
    if (callPollTimer !== null || !(voiceCall || incomingCall)) return;
    callPollTimer = setTimeout(() => {
      callPollTimer = null;
      if (user && (voiceCall || incomingCall)) void poll();
    }, 1000);
  }
  async function showPending() {
    if (!pending || session || invitation.open || document.hidden || exitingFullscreen) return;
    const requestId = pending.id;
    if (!preferenceLoaded && preferencePromise) {
      try { await preferencePromise; } catch (error) {
        console.warn("A beállítás betöltése nem sikerült:", error.message);
      }
    }
    if (!pending || pending.id !== requestId || session || invitation.open || document.hidden || exitingFullscreen) return;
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
    if (preferences.enabled && preferences.autoAccept && autoAttemptedId !== requestId) {
      autoAttemptedId = requestId;
      void beginShare({ automatic: true, request: pending });
      return;
    }
    inviteText.textContent = `${pending.adminName} szeretné megnézni a képernyődet.`;
    setText(inviteError, "");
    accept.disabled = false;
    invitation.showModal();
  }
  async function beginShare(options = {}) {
    const automatic = Boolean(options.automatic);
    const request = options.request || pending;
    if (!request || session) return false;
    if (!navigator.mediaDevices?.getDisplayMedia || !window.isSecureContext) {
      const message = "A képernyőmegosztáshoz HTTPS és támogatott böngésző szükséges.";
      if (automatic) {
        inviteText.textContent = `${request.adminName} szeretné megnézni a képernyődet.`;
        setText(inviteError, message);
        if (pending?.id === request.id && !document.hidden && !document.fullscreenElement && !invitation.open) {
          invitation.showModal();
        }
      } else {
        setText(inviteError, message);
      }
      return false;
    }
    const wantsAudio = Boolean(audioToggle?.checked);
    const item = {
      id: request.id, adminName: request.adminName, side: "target",
      pc: null, stream: null, audio: false, connected: false
    };
    const version = ++sequence;
    session = item;
    pending = null;
    accept.disabled = true;
    setText(inviteError, "");
    try {
      const stream = await captureDisplay(wantsAudio);
      if (session !== item || version !== sequence) {
        stream?.getTracks?.().forEach((track) => track.stop());
        return false;
      }
      item.stream = stream;
      const allTracks = typeof stream.getTracks === "function" ? stream.getTracks() : [];
      const videoTracks = typeof stream.getVideoTracks === "function"
        ? stream.getVideoTracks()
        : allTracks.filter((track) => track.kind !== "audio");
      const audioTracks = typeof stream.getAudioTracks === "function"
        ? stream.getAudioTracks()
        : allTracks.filter((track) => track.kind === "audio");
      const track = videoTracks[0];
      if (!track) throw new Error("Nem érkezett megosztható videó.");
      if (!wantsAudio) audioTracks.forEach((audioTrack) => audioTrack.stop());
      const sharedAudioTracks = wantsAudio ? audioTracks : [];
      item.audio = sharedAudioTracks.length > 0;
      track.addEventListener("ended", () => { if (session === item) void stopCurrent("A képernyőmegosztás leállt."); });
      if (invitation.open) invitation.close();
      showIndicator(item.adminName, stream, item.audio);
      syncCallControls();
      const pc = await makePeer(item);
      if (!pc) return false;
      pc.addTrack(track, stream);
      for (const audioTrack of sharedAudioTracks) pc.addTrack(audioTrack, stream);
      await pc.setLocalDescription(await pc.createOffer());
      await gather(pc);
      if (session !== item) return false;
      await api(`/screen-share/requests/${encodeURIComponent(item.id)}/accept`, "POST",
        { clientId, offer: pc.localDescription.sdp, audio: item.audio });
      if (session === item) {
        startConnectionTimeout(item);
        syncCallControls();
        void poll();
      }
      return true;
    } catch (error) {
      if (automatic && session === item) {
        session = null;
        sequence++;
        stopLocal(item);
        updateRequestButton();
        pending = preferences.enabled ? request : null;
        if (pending) {
          inviteText.textContent = `${request.adminName} szeretné megnézni a képernyődet.`;
          setText(inviteError, `Az automatikus elfogadás nem indult el: ${error.message}`);
          accept.disabled = false;
          if (!document.hidden && !document.fullscreenElement && !invitation.open) invitation.showModal();
        }
        if (error?.name !== "NotAllowedError" && error?.name !== "SecurityError") {
          showToast(`Az automatikus képernyőmegosztás nem indult el: ${error.message}`);
        }
        return false;
      }
      if (session === item) await stopCurrent(`A képernyőmegosztás nem indult el: ${error.message}`);
      if (invitation.open) invitation.close();
      return false;
    } finally {
      accept.disabled = false;
    }
  }
  function loadPreference() {
    if (!user) {
      preferenceLoaded = true;
      preferencePromise = Promise.resolve(preferences);
      return preferencePromise;
    }
    const id = user.id;
    const version = ++preferenceVersion;
    setPreferenceInputsDisabled(true);
    const request = requestApi("/screen-share/preference", { deduplicate: false });
    preferencePromise = (async () => {
      try {
        const result = await request;
        if (!user || user.id !== id || version !== preferenceVersion) return preferences;
        preferences = normalizePreferences(result);
        preferenceLoaded = true;
        applyPreferenceInputs();
        setPreferenceInputsDisabled(false);
        setText(prefError, "");
        syncIndicatorAutoHide();
        if (pending && !session && !invitation.open) void showPending();
        return preferences;
      } catch (error) {
        if (user && user.id === id && version === preferenceVersion) {
          preferenceLoaded = true;
          preferences = { ...normalizePreferences(preferences), autoAccept: false };
          setPreferenceInputsDisabled(false);
          setText(prefError, `A beállítás nem tölthető be: ${error.message}`);
        }
        return preferences;
      }
    })();
    return preferencePromise;
  }
  async function poll() {
    if (!user) return;
    if (polling) {
      pollQueued = true;
      return;
    }
    if (!session && document.hidden) return;
    const id = user.id;
    const version = sequence;
    const item = session;
    polling = true;
    try {
      if (!item) {
        const result = await requestApi("/screen-share/inbox", { deduplicate: false });
        if (!user || user.id !== id || version !== sequence || session) return;
        pending = result.request;
        if (!pending) {
          autoAttemptedId = null;
          if (invitation.open) invitation.close();
        } else if (autoAttemptedId && autoAttemptedId !== pending.id) {
          autoAttemptedId = null;
        }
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
      } else {
        if (item.side === "admin" && state.offer && !item.answering) {
          item.answering = true;
          item.audio = Boolean(state.audio);
          const pc = await makePeer(item);
          if (!pc) return;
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
        if (session === item && "call" in state) {
          await handleCallState(state.call || null, item);
        }
      }
    } catch (error) {
      if (item && session === item) await stopCurrent(`A megosztás megszakadt: ${error.message}`);
      else if (!item && user?.id === id) console.warn("A megosztási kérések ellenőrzése nem sikerült:", error.message);
    } finally {
      polling = false;
      if (pollQueued) {
        pollQueued = false;
        if (user) void poll();
      }
      if (user && (voiceCall || incomingCall)) scheduleCallPoll();
    }
  }
  function setUser(nextUser) {
    if (user?.id === nextUser?.id && user?.role === nextUser?.role) {
      user = nextUser;
      return;
    }
    if (session) void stopCurrent("A képernyőmegosztás a fiókváltás miatt leállt.");
    if (voiceCall || incomingCall) cleanupVoiceCallLocal();
    user = nextUser;
    sequence++;
    preferenceVersion++;
    preferenceLoaded = false;
    preferencePromise = null;
    preferences = { ...defaultPreferences };
    pollQueued = false;
    iceConfigPromise = null;
    pending = null;
    autoAttemptedId = null;
    if (invitation.open) invitation.close();
    if (viewer.open) viewer.close();
    if (callDialog?.open) callDialog.close();
    hideIndicator(false);
    if (indicatorRestore) indicatorRestore.hidden = true;
    setViewerContentOnly(false);
    clearInterval(timer);
    timer = null;
    clearCallPollTimer();
    setPreferenceInputsDisabled(true);
    updateRequestButton();
    syncViewerControls();
    syncCallControls();
    if (user) {
      void loadPreference();
      void poll();
      timer = setInterval(poll, 3000);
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
      viewerAutoFullscreenAttempted = false;
      viewerPlaybackBlocked = false;
      disarmViewerGestureUnlock();
      session = { id: result.id, side: "admin", pc: null, audio: false, connected: false };
      viewerStatus.textContent = "Várakozás a felhasználó jóváhagyására…";
      if (viewerStats) {
        viewerStats.textContent = "";
        viewerStats.hidden = true;
      }
      setViewerContentOnly(false);
      syncViewerControls();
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
  accept.addEventListener("click", () => beginShare({ automatic: false, request: pending }));
  document.querySelector("#screen-share-stop").addEventListener("click", () => void stopCurrent("A képernyőmegosztást leállítottad."));
  indicatorHide?.addEventListener("click", () => hideIndicator(true));
  indicatorRestore?.addEventListener("click", () => {
    if (session?.side !== "target" || !session.stream) return;
    showIndicator(session.adminName, session.stream, Boolean(session.audio), true);
  });
  document.querySelector("#screen-share-viewer-close").addEventListener("click", () => viewer.close());
  viewer.addEventListener("cancel", (event) => {
    if (viewerContentOnly) {
      event.preventDefault();
      setViewerContentOnly(false);
    }
  });
  viewerShowControls?.addEventListener("click", () => setViewerContentOnly(false));
  function toggleViewerMute() {
    if (!remoteVideo?.srcObject) return;
    remoteVideo.muted = !remoteVideo.muted;
    syncViewerControls();
  }
  async function toggleViewerFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (typeof remoteVideo?.requestFullscreen === "function") await remoteVideo.requestFullscreen();
      else showToast("A teljes képernyős nézet nem támogatott ebben a böngészőben.");
    } catch (error) {
      showToast(`A teljes képernyő nem nyitható meg: ${error.message}`);
    }
    syncViewerControls();
  }
  async function toggleViewerPip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture?.();
      else if (typeof remoteVideo?.requestPictureInPicture === "function") {
        await remoteVideo.requestPictureInPicture();
      } else {
        showToast("A kép a képben mód nem támogatott ebben a böngészőben.");
      }
    } catch (error) {
      showToast(`A kép a képben mód nem nyitható meg: ${error.message}`);
    }
    syncViewerControls();
  }
  viewerMute?.addEventListener("click", toggleViewerMute);
  viewerFullscreen?.addEventListener("click", () => void toggleViewerFullscreen());
  viewerPip?.addEventListener("click", () => void toggleViewerPip());
  document.addEventListener("keydown", (event) => {
    if (!viewer.open || session?.side !== "admin" || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
    const key = String(event.key || "").toLowerCase();
    if (key === "m" && remoteVideo?.srcObject) {
      event.preventDefault?.();
      toggleViewerMute();
    } else if (key === "f") {
      event.preventDefault?.();
      void toggleViewerFullscreen();
    } else if (key === "p") {
      event.preventDefault?.();
      void toggleViewerPip();
    }
  });
  viewerCall?.addEventListener("click", () => startVoiceCall());
  indicatorCall?.addEventListener("click", () => startVoiceCall());
  callAccept?.addEventListener("click", () => acceptIncomingCall());
  callDecline?.addEventListener("click", () => declineIncomingCall());
  callDialog?.addEventListener("cancel", (event) => {
    event.preventDefault();
    void declineIncomingCall();
  });
  callMute?.addEventListener("click", () => {
    if (!voiceCall) return;
    applyCallMute(!voiceCall.muted);
  });
  callHangup?.addEventListener("click", () => {
    if (!voiceCall) return;
    const message = voiceCall.role === "caller" && voiceCall.status === "ringing"
      ? "A hanghívás megszakítva."
      : "A hanghívás bontva.";
    void endVoiceCall(message, { notify: true });
  });
  viewer.addEventListener("close", () => {
    if (session?.side === "admin") void stopCurrent("A képernyőmegosztást bezártad.");
  });
  document.querySelector("#account-screen-share-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!user) return;
    const id = user.id;
    const enabled = Boolean(prefCheckbox?.checked);
    const autoAccept = Boolean(prefAutoAccept?.checked);
    const autoHideIndicator = Boolean(prefAutoHide?.checked);
    const autoContentOnly = Boolean(prefAutoContent?.checked);
    const autoFullscreen = prefAutoFullscreen ? Boolean(prefAutoFullscreen.checked) : true;
    const indicatorHideSeconds = Number(prefHideSeconds?.value);
    if (!Number.isInteger(indicatorHideSeconds) || indicatorHideSeconds < minHideSeconds ||
        indicatorHideSeconds > maxHideSeconds) {
      setText(prefError, `Az automatikus elrejtés ideje ${minHideSeconds} és ${maxHideSeconds} másodperc között legyen.`);
      return;
    }
    const submitted = {
      enabled, autoAccept, autoHideIndicator, indicatorHideSeconds, autoContentOnly, autoFullscreen
    };
    setPreferenceInputsDisabled(true);
    setText(prefError, "");
    if (!enabled && session?.side === "target") await stopCurrent("A képernyőmegosztást leállítottad.");
    try {
      const result = await api("/screen-share/preference", "PUT", submitted);
      if (!user || user.id !== id) return;
      preferences = normalizePreferences({
        ...submitted,
        ...(result && typeof result === "object" && !Array.isArray(result) ? result : {})
      });
      preferenceLoaded = true;
      applyPreferenceInputs();
      setPreferenceInputsDisabled(false);
      if (!enabled && invitation.open) invitation.close();
      if (!enabled) pending = null;
      if (!autoAccept) autoAttemptedId = null;
      syncIndicatorAutoHide();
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
    syncViewerControls();
    void showPending();
  });
  window.addEventListener("pagehide", () => {
    clearIndicatorHide();
    clearCallPollTimer();
    if (voiceCall || incomingCall) cleanupVoiceCallLocal();
    if (!session) return;
    const item = session;
    session = null;
    stopLocal(item);
    fetch(`${API_BASE}/screen-share/requests/${encodeURIComponent(item.id)}/close`, {
      method: "POST", credentials: "same-origin", keepalive: true,
      headers: {
        "Content-Type": "application/json",
        ...(typeof location !== "undefined" && /^\/tv\/?$/.test(location.pathname || "")
          ? { "X-MovieX-Client": "tv" }
          : {})
      },
      body: JSON.stringify({ clientId })
    }).catch((error) => console.warn("A megosztás lezárása nem sikerült:", error.message));
  });
  window.moviexScreenShare = { setUser, loadPreference, updateRequestButton };
  setUser(currentUser);
})();
