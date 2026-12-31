const CACHE_NAME = "moviex-shell-v83";
const RUNTIME_CACHE = "moviex-runtime-v83";
const APP_SHELL = [
  "./", "./index.html", "./styles.css", "./app.js", "./icon.svg",
  "./js/passkey-utils.js", "./js/public-api.js", "./js/video-source-policy.js", "./js/video-source-policy.js?v=2", "./js/tv-platform.js", "./js/recap.js", "./js/catalog-filter.js", "./js/catalog-merge.js", "./js/recommendations.js", "./js/library.js",
  "./js/search-history.js", "./js/list-backup.js",
  "./js/maintenance.js", "./js/site-effects.js", "./js/site-announcements.js", "./js/direct-messages.js", "./js/screen-share.js",
  "./js/turnstile.js", "./js/support-chat-widget.js", "./js/support-chat.js", "./js/support-chat.css"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) =>
    cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: "reload" })))
  ));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key !== CACHE_NAME && key !== RUNTIME_CACHE).map((key) => caches.delete(key))
  )));
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) return;
  const requestedPath = new URL(event.request.url).pathname;
  if (requestedPath === "/player" || requestedPath.startsWith("/local-video/") ||
      requestedPath === "/js/local-video-player.js" || requestedPath === "/vendor/hls.min.js") return;
  const shellRequest = requestedPath === "/" || requestedPath === "/tv" || APP_SHELL.some((path) =>
    path !== "./" && requestedPath.endsWith(path.replace("./", ""))
  );
  if (shellRequest) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(event.request);
        if (cached) {
          fetch(event.request).then((response) => {
            if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put(event.request, response.clone()));
          }).catch(() => {});
          return cached;
        }
        try {
          const response = await fetch(event.request);
          if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put(event.request, response.clone()));
          return response;
        } catch {
          return caches.match("./index.html");
        }
      })()
    );
    return;
  }
  if (requestedPath.startsWith("/api/")) return;
  event.respondWith(caches.match(event.request).then((cached) => {
    const network = fetch(event.request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(RUNTIME_CACHE).then((cache) => cache.put(event.request, copy));
      }
      return response;
    }).catch(() => cached);
    if (cached) {
      fetch(event.request).then((response) => {
        if (response.ok) caches.open(RUNTIME_CACHE).then((cache) => cache.put(event.request, response.clone()));
      }).catch(() => {});
    }
    return cached || network;
  }));
});
