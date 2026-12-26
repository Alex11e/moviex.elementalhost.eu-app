(() => {
  if (document.getElementById("moviex-support-launcher")) return;
  document.body.insertAdjacentHTML("beforeend", `
    <button type="button" id="moviex-support-launcher" class="moviex-support-launcher" aria-controls="moviex-support-panel" aria-expanded="false">💬 Segítség</button>
    <section id="moviex-support-panel" class="moviex-support-panel" aria-label="MovieX ügyfélszolgálati segéd" hidden>
      <header class="moviex-support-header">
        <div><strong>MovieX segéd</strong><small>Fiók, párosítás és használat</small></div>
        <button type="button" id="moviex-support-close" aria-label="Chat bezárása">×</button>
      </header>
      <div id="moviex-support-messages" class="moviex-support-messages" role="log" aria-live="polite">
        <div class="moviex-support-message bot">Szia! Miben segíthetek? Kérdezz a belépésről, jelszó-visszaállításról vagy TV-párosításról.</div>
      </div>
      <form id="moviex-support-form" class="moviex-support-form">
        <input id="moviex-support-input" maxlength="500" autocomplete="off" placeholder="Írd ide a kérdésed…" required>
        <button type="submit">Küldés</button>
      </form>
      <div data-turnstile-wrapper hidden>
        <div data-turnstile-action="support-chat"></div>
        <small data-turnstile-status></small>
      </div>
    </section>
  `);
})();
