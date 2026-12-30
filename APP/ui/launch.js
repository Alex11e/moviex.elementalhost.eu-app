(() => {
  const ua = navigator.userAgent || "";
  const androidTvPlatform = /Android/i.test(ua) && (
    /TV/i.test(ua) ||
    /AFT[A-Z0-9]*|BRAVIA|SHIELD|NVIDIA|LEANBACK/i.test(ua)
  );
  const smartTvPlatform = /(smart[- ]?tv|smarttv|tizen|web0s|webos|hbbtv|netcast|bravia|googletv|crkey|gcast|aft[a-z0-9]*|fire tv|roku|appletv|leanback)/i.test(ua);
  const streamingDevicePlatform = /(chromecast|google tv|android tv|mi box|mibox|xiaomi box|nvidia shield|shield tv|amazon fire stick|fire tv stick|firetv|mag 25[02]|formuler|buzz tv|tanix|h96|max pro|onn (4k|stream)|dynalink|ti[vg]o|motorola 4k|skyworth|dune hd)/i.test(ua);
  const tvDevice = androidTvPlatform || smartTvPlatform || streamingDevicePlatform;
  const route = tvDevice ? "/tv" : "/";
  const target = `https://moviex.elementalhost.eu${route}`;

  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.classList.add(tvDevice ? "android-tv" : (/Android/i.test(ua) ? "android-phone" : "desktop-app"));
  }

  if (typeof document !== "undefined") {
    const cursor = document.createElement("div");
    cursor.id = "app-tv-cursor";
    cursor.setAttribute("aria-hidden", "true");
    document.body.append(cursor);
    document.documentElement.classList.add("custom-cursor-enabled");
    let x = Math.round(innerWidth / 2);
    let y = Math.round(innerHeight / 2);
    let target = null;
    let cursorFrame = null;
    const update = () => {
      cursorFrame = null;
      cursor.style.left = `${x}px`;
      cursor.style.top = `${y}px`;
      target?.classList.remove("app-tv-target");
      target = document.elementFromPoint(x, y)?.closest("a,button,[role='button'],[tabindex]:not([tabindex='-1'])");
      target?.classList.add("app-tv-target");
      cursor.classList.toggle("is-active", Boolean(target));
    };
    const queueUpdate = () => {
      if (cursorFrame) return;
      cursorFrame = requestAnimationFrame(update);
    };
    if (tvDevice) window.addEventListener("keydown", (event) => {
      const direction = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
      if (direction) {
        event.preventDefault();
        x = Math.max(10, Math.min(innerWidth - 10, x + direction[0]));
        y = Math.max(10, Math.min(innerHeight - 10, y + direction[1]));
        queueUpdate();
      } else if (event.key === "Enter" || event.key === "NumpadEnter") {
        if (target) {
          event.preventDefault();
          target.click();
        }
      }
    });
    window.addEventListener("pointermove", (event) => {
      x = event.clientX;
      y = event.clientY;
      queueUpdate();
    }, { passive: true });
    queueUpdate();
  }

  const status = typeof document !== "undefined" ? document.querySelector("#launcher-status") : null;
  const retry = typeof document !== "undefined" ? document.querySelector("#launcher-retry") : null;
  const progress = typeof document !== "undefined" ? document.querySelector("#launcher-progress") : null;
  if (status) status.innerHTML = '<span class="app-launch-status-dot" aria-hidden="true"></span>Kapcsolódás a MovieXhez…';
  const announceAppStatus = (message) => {
    if (status) status.textContent = message;
  };
  window.moviexAppStatus = announceAppStatus;
  if (navigator.onLine !== false) {
    try { localStorage.setItem("moviex-last-launch-route", route); } catch {}
  }
  const openTarget = () => {
    if (progress) progress.hidden = true;
    window.location.replace(target);
  };
  const connectToSite = async () => {
    if (retry) retry.hidden = true;
    if (progress) progress.hidden = false;
    announceAppStatus("A MovieX-kapcsolat ellenőrzése…");
    try {
      const invoke = window.__TAURI__?.core?.invoke;
      if (typeof invoke === "function") await invoke("check_site_connection");
      openTarget();
    } catch (error) {
      if (progress) progress.hidden = true;
      announceAppStatus(`Nem sikerült csatlakozni: ${error.message || error}`);
      if (retry) retry.hidden = false;
    }
  };
  retry?.addEventListener("click", () => {
    announceAppStatus("Újrapróbálás…");
    void connectToSite();
  });
  if (navigator.onLine === false) {
    if (progress) progress.hidden = true;
    if (status) status.textContent = "Nincs internetkapcsolat. Kapcsold vissza a hálózatot az alkalmazás indításához.";
    if (retry) retry.hidden = false;
    window.addEventListener?.("online", () => void connectToSite(), { once: true });
    return;
  }

  void connectToSite();
})();
