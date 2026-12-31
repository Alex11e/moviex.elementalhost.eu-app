(() => {
  "use strict";

  function parseUrl(value) {
    try {
      return new URL(String(value || ""), "https://moviex.invalid");
    } catch {
      return null;
    }
  }

  function isLoopbackHost(host) {
    const normalized = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
    return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
  }

  function isAllowedMediaUrl(value) {
    const url = parseUrl(value);
    if (!url || url.username || url.password) return false;
    if (url.protocol === "https:") return Boolean(url.hostname);
    return url.protocol === "http:" && isLoopbackHost(url.hostname);
  }

  function parseYoutubeId(value) {
    const url = parseUrl(value);
    if (!url) return "";
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!["youtube.com", "m.youtube.com", "youtube-nocookie.com", "youtu.be"].includes(host)) {
      return "";
    }
    let id = "";
    if (host === "youtu.be") {
      id = url.pathname.split("/").filter(Boolean)[0] || "";
    } else if (url.pathname === "/watch") {
      id = url.searchParams.get("v") || "";
    } else {
      id = /^\/(?:embed|shorts|live)\/([^/]+)/.exec(url.pathname)?.[1] || "";
    }
    return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : "";
  }

  function youtubeEmbedUrl(id, autoplay = true) {
    const clean = /^[A-Za-z0-9_-]{6,20}$/.test(String(id || "")) ? id : "";
    if (!clean) return "";
    return `https://www.youtube-nocookie.com/embed/${clean}?autoplay=${autoplay ? 1 : 0}&rel=0&playsinline=1`;
  }

  function policyFor(value) {
    const url = parseUrl(value);
    if (!url) return { adBlock: "none", isVoe: false, label: "" };
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const isVidea = host === "videa.hu" || host.endsWith(".videa.hu");
    const isVoe = host === "voe.sx" || host.endsWith(".voe.sx");
    const parts = host.split(".");
    const domainName = parts.length >= 2 ? parts.at(-2) : parts[0];
    const genericLabel = domainName
      ? domainName.charAt(0).toUpperCase() + domainName.slice(1)
      : host;
    return {
      adBlock: isVidea ? "prefer" : "none",
      isVoe,
      label: isVidea ? "Videa" : isVoe ? "VOE" : genericLabel
    };
  }

  function iframeSandbox(value, mode = "auto") {
    const policy = policyFor(value);
    const normalizedMode = ["on", "off", "auto"].includes(mode) ? mode : "auto";
    const effectiveAdblock = !policy.isVoe &&
      (normalizedMode === "on" || (normalizedMode === "auto" && policy.adBlock === "prefer"));
    if (effectiveAdblock) {
      return {
        effectiveAdblock,
        policy,
        sandbox: "allow-scripts allow-same-origin allow-presentation allow-forms"
      };
    }
    if (policy.isVoe) {
      return {
        effectiveAdblock,
        policy,
        sandbox: "allow-scripts allow-same-origin allow-presentation allow-forms allow-popups allow-popups-to-escape-sandbox"
      };
    }
    return { effectiveAdblock, policy, sandbox: null };
  }

  function normalizePlayerType(value) {
    const type = String(value || "").toLowerCase();
    return ["youtube", "iframe", "video"].includes(type) ? type : "";
  }

  function videoExtension(value) {
    const url = parseUrl(value);
    if (!url) return "";
    const filename = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
    const dot = filename.lastIndexOf(".");
    return dot >= 0 ? filename.slice(dot).toLowerCase() : "";
  }

  function validatePlayableLink(link) {
    const rawType = typeof link === "string" ? "iframe" : link?.playerType || link?.player_type;
    const rawUrl = typeof link === "string" ? link : link?.url;
    const type = normalizePlayerType(rawType);
    if (!type) return { error: "Nem támogatott videóforrás-típus." };
    if (!isAllowedMediaUrl(rawUrl)) {
      return { error: "A lejátszáshoz biztonságos HTTPS-link szükséges." };
    }
    const url = parseUrl(rawUrl);
    if (type === "youtube") {
      const id = parseYoutubeId(url.href);
      if (!id) return { error: "Érvénytelen YouTube-videólink." };
      return { type, url: youtubeEmbedUrl(id), youtubeId: id };
    }
    if (type === "video" && ![".mp4", ".webm"].includes(videoExtension(url.href))) {
      return { error: "A közvetlen videólink csak MP4 vagy WebM fájlt támogat." };
    }
    return { type, url: url.href };
  }

  function formatDuration(totalSeconds) {
    const value = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    const seconds = value % 60;
    const pad = (part) => String(part).padStart(2, "0");
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
  }

  window.moviexNativePlayback = {
    formatDuration,
    iframeSandbox,
    isAllowedMediaUrl,
    isLoopbackHost,
    normalizePlayerType,
    parseYoutubeId,
    policyFor,
    validatePlayableLink,
    videoExtension,
    youtubeEmbedUrl
  };
})();
