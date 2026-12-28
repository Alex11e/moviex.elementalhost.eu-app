(function () {
  async function start() {
    if (location.pathname.includes("admin.html")) return;
    try {
      const data = window.moviexRequestJson
        ? await window.moviexRequestJson("/api/public-maintenance", { cacheTtlMs: 30 * 1000 })
        : await fetch("/api/public-maintenance", { headers: { Accept: "application/json" } }).then(async (response) => {
          if (!response.ok) return null;
          return response.json();
        });
      if (!data) return;
      if (!data.active) {
        const script = document.createElement("script");
        script.src = "/js/site-announcements.js";
        script.defer = true;
        document.body.appendChild(script);
        return;
      }

      const view = document.createElement("main");
      view.style.cssText = "position:fixed;inset:0;width:100%;height:100%;background:linear-gradient(135deg,#10002b,#240046,#7c3aed);color:white;display:grid;place-content:center;text-align:center;gap:16px;padding:24px;z-index:99999;font-family:system-ui,sans-serif";
      view.innerHTML = "<h1>🛠️ Karbantartás alatt</h1><p></p>";
      view.querySelector("p").textContent = data.message || "A weboldal karbantartás alatt áll.";
      document.body.replaceChildren(view);
    } catch (error) {
      console.warn("[maintenance] Ellenőrzési hiba:", error.message);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
