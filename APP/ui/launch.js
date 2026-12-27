(() => {
  const ua = navigator.userAgent || "";
  const androidTvPlatform = /Android/i.test(ua) && (
    /TV/i.test(ua) ||
    /AFT[A-Z0-9]*|BRAVIA|SHIELD|NVIDIA|LEANBACK/i.test(ua)
  );
  const smartTvPlatform = /(smart[- ]?tv|smarttv|tizen|web0s|webos|hbbtv|netcast|bravia|googletv|aft[a-z0-9]*|fire tv|roku|appletv|leanback)/i.test(ua);
  const streamingDevicePlatform = /(chromecast|google tv|android tv|mi box|mibox|xiaomi box|nvidia shield|shield tv|amazon fire stick|fire tv stick|firetv|mag 25[02]|formuler|buzz tv|tanix|h96|max pro|onn (4k|stream)|dynalink|ti[vg]o|motorola 4k|skyworth|dune hd)/i.test(ua);
  const tvDevice = androidTvPlatform || smartTvPlatform || streamingDevicePlatform;
  const route = tvDevice ? "/tv" : "/";
  const target = `https://moviex.elementalhost.eu${route}`;

  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.classList.add(tvDevice ? "android-tv" : (/Android/i.test(ua) ? "android-phone" : "desktop-app"));
  }

  if (tvDevice && typeof document !== "undefined") {
    const cursor = document.createElement("div");
    cursor.id = "app-tv-cursor";
    cursor.setAttribute("aria-hidden", "true");
    document.body.append(cursor);
    let x = Math.round(innerWidth / 2);
    let y = Math.round(innerHeight / 2);
    let target = null;
    const update = () => {
      cursor.style.left = `${x}px`;
      cursor.style.top = `${y}px`;
      target?.classList.remove("app-tv-target");
      target = document.elementFromPoint(x, y)?.closest("a,button,[role='button'],[tabindex]:not([tabindex='-1'])");
      target?.classList.add("app-tv-target");
    };
    window.addEventListener("keydown", (event) => {
      const direction = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
      if (direction) {
        event.preventDefault();
        x = Math.max(10, Math.min(innerWidth - 10, x + direction[0]));
        y = Math.max(10, Math.min(innerHeight - 10, y + direction[1]));
        update();
      } else if (event.key === "Enter" || event.key === "NumpadEnter") {
        if (target) {
          event.preventDefault();
          target.click();
        }
      }
    });
    update();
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
  retry?.addEventListener("click", () => {
    announceAppStatus("Újrapróbálás…");
    openTarget();
  });
  if (navigator.onLine === false) {
    if (progress) progress.hidden = true;
    if (status) status.textContent = "Nincs internetkapcsolat. Kapcsold vissza a hálózatot az alkalmazás indításához.";
    if (retry) retry.hidden = false;
    window.addEventListener?.("online", openTarget, { once: true });
    return;
  }

  if (/Android/i.test(ua) && !tvDevice && typeof fetch === "function") {
    const currentVersion = "1.0.2";
    const parts = (value) => (String(value).replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10)));
    const updateCheck = fetch("https://api.github.com/repos/Alex11e/moviex.elementalhost.eu-app/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(350)
    }).then((response) => response.ok ? response.json() : null)
      .then((release) => {
        if (!release?.tag_name) return false;
        const latest = parts(release.tag_name);
        const current = parts(currentVersion);
        if (latest.some(Number.isNaN) || current.some(Number.isNaN)) return false;
        if (latest[0] * 1000000 + latest[1] * 1000 + latest[2] <=
            current[0] * 1000000 + current[1] * 1000 + current[2]) return false;
        const apk = (release.assets || []).find((asset) =>
          /\.apk$/i.test(asset.name || "") || /apk/i.test(asset.name || "")
        );
        if (apk?.browser_download_url) {
          window.location.href = apk.browser_download_url;
          return true;
        }
        return false;
      }).catch(() => false);

    updateCheck.then((updating) => {
      if (!updating) openTarget();
    });
  } else if (tvDevice) {
    if (typeof window.setTimeout === "function") window.setTimeout(openTarget, 900);
    else openTarget();
  } else {
    if (typeof window.setTimeout === "function") window.setTimeout(openTarget, 50);
    else openTarget();
  }
})();
