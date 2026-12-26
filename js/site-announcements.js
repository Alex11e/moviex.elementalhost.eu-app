(function () {
  const dismissedKey = "moviex_dismissed_announcements_v1";
  async function load() {
    try {
      const response = await fetch("/api/public-announcements", { headers: { Accept: "application/json" } });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.announcements)) return;
      const dismissed = JSON.parse(localStorage.getItem(dismissedKey) || "{}");
      const pending = data.announcements.filter((item) => dismissed[String(item.id)] !== item.updatedAt);
      if (!pending.length) return;
      const container = document.createElement("section");
      container.style.cssText = "display:grid;gap:8px;padding:10px 16px;background:#100b25";
      for (const item of pending) {
        const card = document.createElement("article");
        card.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px;border:1px solid #8b5cf6;border-radius:12px;background:#21183b;color:#fff";
        const copy = document.createElement("div");
        const title = document.createElement("h2");
        title.textContent = item.title;
        title.style.cssText = "margin:0 0 4px;font-size:17px";
        const message = document.createElement("p");
        message.textContent = item.message;
        message.style.margin = "0";
        copy.append(title, message);
        const close = document.createElement("button");
        close.type = "button";
        close.textContent = "Bezárás";
        close.style.cssText = "border:1px solid #fff;border-radius:8px;background:transparent;color:#fff;padding:8px 11px";
        close.addEventListener("click", () => {
          dismissed[String(item.id)] = item.updatedAt;
          localStorage.setItem(dismissedKey, JSON.stringify(dismissed));
          card.remove();
          if (!container.children.length) container.remove();
        });
        card.append(copy, close);
        container.append(card);
      }
      document.body.prepend(container);
    } catch (error) {
      console.warn("[site-announcements] Közlemények betöltése sikertelen:", error.message);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load, { once: true });
  else load();
})();
