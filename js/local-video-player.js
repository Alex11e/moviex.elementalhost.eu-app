(() => {
  const video = document.querySelector("#video");
  const status = document.querySelector("#status");
  const id = new URLSearchParams(location.search).get("v");
  let player;
  let failed = false;
  let startupController;
  let lastReportedPosition = -1;
  let lastReportAt = 0;

  function reportPosition(force = false) {
    if (!Number.isFinite(video.currentTime) || video.readyState < 1) return;
    const now = Date.now();
    const position = Math.max(0, Math.floor(video.currentTime));
    if (!force && position === lastReportedPosition && now - lastReportAt < 1000) return;
    lastReportedPosition = position;
    lastReportAt = now;
    window.parent.postMessage({
      type: "moviex-local-video-position",
      videoId: id,
      position
    }, location.origin);
  }

  function show(message) {
    status.textContent = message;
    status.hidden = false;
  }

  function fail(message) {
    failed = true;
    show(message);
  }

  async function start() {
    failed = false;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id || "")) {
      fail("Érvénytelen videóazonosító.");
      return;
    }
    const controller = new AbortController();
    startupController = controller;
    try {
      const readiness = await fetch(`/api/local-videos/${id}/transcode`, {
        credentials: "same-origin", cache: "no-store", signal: controller.signal
      });
      if (!readiness.ok) {
        const result = await readiness.json();
        if (controller.signal.aborted) return;
        fail(result.message || "Az MKV lejátszását nem sikerült előkészíteni.");
        return;
      }
      const metadata = await readiness.json();
      if (controller.signal.aborted) return;
      const source = `/local-video/${id}/hls/playlist.m3u8`;
      if (window.Hls?.isSupported()) {
        if (!MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"') ||
            (metadata.hasAudio && !MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'))) {
          fail("Ez a böngésző nem támogatja a szükséges H.264/AAC lejátszást. Próbálj másik böngészőt.");
          return;
        }
        const fragmentPolicy = window.Hls.DefaultConfig.fragLoadPolicy.default;
        player = new window.Hls({
          enableWorker: false,
          maxBufferLength: 20,
          maxMaxBufferLength: 30,
          backBufferLength: 30,
          fragLoadPolicy: { default: { ...fragmentPolicy, maxTimeToFirstByteMs: 125000, maxLoadTimeMs: 130000 } }
        });
        player.on(window.Hls.Events.ERROR, (event, data) => {
          if (data.fatal) {
            console.error("MKV-lejátszási hiba:", data.details, data.response?.code);
            fail(data.response?.code === 503
              ? "A szerver átalakítója foglalt vagy nem érhető el. Próbáld újra később."
              : "Az MKV lejátszása megszakadt. Ellenőrizd a szervernaplót, majd próbáld újra.");
            if (player) {
              player.destroy();
              player = null;
            }
          }
        });
        player.loadSource(source);
        player.attachMedia(video);
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = source;
      } else {
        fail("Ez a böngésző nem támogatja az élő MKV-lejátszást.");
        return;
      }
      show("Az MKV élő átalakítása indul; az első képkockára várni kellhet.");
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("MKV-lejátszás előkészítése sikertelen:", error);
      fail("Nem sikerült elérni az MKV-lejátszást. Ellenőrizd a kapcsolatot és a szervernaplót.");
    } finally {
      if (startupController === controller) startupController = null;
    }
  }

  video.addEventListener("playing", () => { if (!failed) status.hidden = true; });
  video.addEventListener("loadedmetadata", () => reportPosition(true));
  video.addEventListener("timeupdate", () => reportPosition());
  video.addEventListener("seeked", () => reportPosition(true));
  video.addEventListener("pause", () => reportPosition(true));
  video.addEventListener("waiting", () => { if (!failed) show("A videó átalakítása és betöltése folyamatban van…"); });
  video.addEventListener("error", () => { if (!failed) fail("A videó nem játszható le. Ellenőrizd az FFmpeg telepítését és a fájlt."); });
  window.addEventListener("pagehide", () => {
    if (startupController) startupController.abort();
    if (player) player.destroy();
    player = null;
    video.pause();
    video.removeAttribute("src");
    video.load();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void start();
  });
  void start();
})();
