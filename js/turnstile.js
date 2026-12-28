(() => {
  let required = false;
  let siteKey = "";
  let configurationError = null;
  const tokens = new Map();
  const widgetIds = new Map();

  function renderContainers(containers) {
    for (const container of containers) {
      if (container.dataset.rendered) continue;
      container.dataset.rendered = "true";
      const action = container.dataset.turnstileAction;
      const widgetId = window.turnstile.render(container, {
        sitekey: siteKey,
        action,
        callback: (token) => {
          tokens.set(action, token);
          const status = container.parentElement?.querySelector("[data-turnstile-status]");
          if (status) status.textContent = "Az ellenőrzés sikerült.";
        },
        "expired-callback": () => {
          tokens.delete(action);
          const status = container.parentElement?.querySelector("[data-turnstile-status]");
          if (status) status.textContent = "Az ellenőrzés lejárt. Kérlek ellenőrizd újra.";
        }
      });
      widgetIds.set(action, widgetId);
    }
  }

  function loadScript() {
    if (window.turnstile) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = window.setTimeout(() => reject(new Error("A Cloudflare ellenőrzés nem töltődött be.")), 15000);
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = () => {
        window.clearTimeout(timeout);
        if (window.turnstile) resolve();
        else reject(new Error("A Cloudflare ellenőrzés nem töltődött be."));
      };
      script.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error("A Cloudflare ellenőrzés nem tölthető be."));
      };
      document.head.appendChild(script);
    });
  }

  async function initialize() {
    const data = window.moviexRequestJson
      ? await window.moviexRequestJson("/api/public-config", { cacheTtlMs: 5 * 60 * 1000 })
      : await fetch("/api/public-config", { headers: { Accept: "application/json" } }).then(async (response) => {
        if (!response.ok) throw new Error("A CAPTCHA beállításai nem tölthetők be.");
        return response.json();
      });
    const config = data.turnstile || {};
    required = Boolean(config.required);
    siteKey = typeof config.siteKey === "string" ? config.siteKey : "";
    if (!required) {
      document.querySelectorAll("[data-turnstile-wrapper]").forEach((wrapper) => { wrapper.hidden = true; });
      return;
    }
    if (!config.enabled || !siteKey) throw new Error("A Cloudflare ellenőrzés nincs megfelelően konfigurálva.");
    await loadScript();
    document.querySelectorAll("[data-turnstile-wrapper]").forEach((wrapper) => { wrapper.hidden = false; });
    renderContainers(document.querySelectorAll("[data-turnstile-action]"));
    const observer = new MutationObserver(() => renderContainers(document.querySelectorAll("[data-turnstile-action]")));
    observer.observe(document.body, { childList: true, subtree: true });
  }

  const ready = initialize().catch((error) => {
    configurationError = error;
    document.querySelectorAll("[data-turnstile-status]").forEach((status) => { status.textContent = error.message; });
  });

  window.getMovieXTurnstileToken = async (action) => {
    await ready;
    if (!required) return "";
    if (configurationError) throw configurationError;
    const token = tokens.get(action);
    if (!token) throw new Error("Előbb végezd el a Cloudflare ellenőrzést.");
    tokens.delete(action);
    const widgetId = widgetIds.get(action);
    if (widgetId !== undefined) window.turnstile.reset(widgetId);
    return token;
  };
})();
