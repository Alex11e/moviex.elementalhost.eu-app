(function () {
  "use strict";

  const SETTINGS_KEY = "moviex-settings";
  const overlay = document.querySelector("#site-effect-overlay");
  const canvas = document.querySelector("#site-effect-canvas");
  const ambientCanvas = document.querySelector("#site-effect-ambient");
  if (!overlay || !canvas) return;

  let config = null;
  let animationFrame = 0;
  let ambientFrame = 0;
  let closeTimer = 0;
  let audioContext = null;
  let particles = [];
  let ambientParticles = [];
  let running = false;
  let ambientRunning = false;
  let previewing = false;
  let previewTimer = 0;
  let previewPreviousConfig = null;

  function readUserSettings() {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
    } catch {
      return {};
    }
  }

  function readUserPreference() {
    const stored = readUserSettings();
    return stored.seasonalEffects !== false;
  }

  function setUserPreference(enabled) {
    try {
      const stored = readUserSettings();
      stored.seasonalEffects = enabled;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(stored));
    } catch {
      // The effect remains usable even if browser storage is unavailable.
    }
  }

  function prefersReducedMotion() {
    try {
      return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    } catch {
      return false;
    }
  }

  function canShowEffects() {
    if (previewing) return true;
    if (!config?.enabled) return false;
    if (config.allowUserDisable && !readUserPreference()) return false;
    return true;
  }

  function resizeCanvasTarget(target, context) {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    target.width = Math.floor(window.innerWidth * ratio);
    target.height = Math.floor(window.innerHeight * ratio);
    target.style.width = `${window.innerWidth}px`;
    target.style.height = `${window.innerHeight}px`;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function resizeCanvas() {
    resizeCanvasTarget(canvas, canvas.getContext("2d"));
    if (ambientRunning && ambientCanvas) {
      resizeCanvasTarget(ambientCanvas, ambientCanvas.getContext("2d"));
    }
  }

  function createParticle(effect, ambient) {
    const colorSets = {
      christmas: ["#ffffff", "#d9ff7a", "#ff6767", "#ffd166"],
      halloween: ["#ff8c42", "#7d5cff", "#f4f1de"],
      "new-year": ["#ffd166", "#ff6b9a", "#62d8ff", "#c5f36b"],
      confetti: ["#ffd166", "#ff6b9a", "#62d8ff", "#c5f36b", "#b79aff"],
      snowfall: ["#ffffff", "#d9f4ff"]
    };
    const colors = colorSets[effect] || colorSets.christmas;
    const symbolSets = {
      christmas: ["❄", "★", "✦"],
      halloween: ["●", "▲", "✦"],
      "new-year": ["✦", "★", "●"],
      confetti: ["■", "●", "◆"],
      snowfall: ["❄", "•"]
    };
    const symbols = symbolSets[effect] || symbolSets.christmas;
    const size = ambient
      ? 6 + Math.random() * 10
      : 8 + Math.random() * (effect === "snowfall" ? 18 : 13);
    return {
      x: Math.random() * window.innerWidth,
      y: ambient ? Math.random() * window.innerHeight : -size - Math.random() * window.innerHeight * 0.25,
      vx: (Math.random() - 0.5) * (effect === "confetti" ? 2.8 : 1.2) * (ambient ? 0.55 : 1),
      vy: (1 + Math.random() * (effect === "snowfall" ? 2.2 : 3.2)) * (ambient ? 0.55 : 1),
      rotation: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.08,
      size,
      color: colors[Math.floor(Math.random() * colors.length)],
      symbol: symbols[Math.floor(Math.random() * symbols.length)]
    };
  }

  function paintParticles(target, context, list, effect, desiredCount) {
    context.clearRect(0, 0, window.innerWidth, window.innerHeight);
    while (list.length < desiredCount) list.push(createParticle(effect, target === ambientCanvas));
    for (const particle of list) {
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.rotation += particle.spin;
      if (particle.y > window.innerHeight + particle.size * 2 ||
          particle.x < -particle.size * 2 || particle.x > window.innerWidth + particle.size * 2) {
        Object.assign(particle, createParticle(effect, target === ambientCanvas));
      }
      context.save();
      context.translate(particle.x, particle.y);
      context.rotate(particle.rotation);
      context.fillStyle = particle.color;
      context.font = `700 ${particle.size}px sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(particle.symbol, 0, 0);
      context.restore();
    }
  }

  function drawParticles() {
    if (!running) return;
    const context = canvas.getContext("2d");
    const desiredCount = Math.min(180, Math.max(70, Math.round(window.innerWidth / 9)));
    paintParticles(canvas, context, particles, config.effect, desiredCount);
    animationFrame = window.requestAnimationFrame(drawParticles);
  }

  function drawAmbient() {
    if (!ambientRunning || !ambientCanvas) return;
    const context = ambientCanvas.getContext("2d");
    if (!document.hidden) {
      const desiredCount = Math.min(64, Math.max(22, Math.round(window.innerWidth / 26)));
      paintParticles(ambientCanvas, context, ambientParticles, config.effect, desiredCount);
    }
    ambientFrame = window.requestAnimationFrame(drawAmbient);
  }

  function startAmbient() {
    if (ambientRunning || !ambientCanvas || !canShowEffects() || config.ambient === false) return;
    if (prefersReducedMotion()) return;
    ambientRunning = true;
    ambientCanvas.hidden = false;
    ambientCanvas.dataset.effect = config.effect;
    resizeCanvasTarget(ambientCanvas, ambientCanvas.getContext("2d"));
    ambientParticles = [];
    drawAmbient();
  }

  function stopAmbient() {
    ambientRunning = false;
    window.cancelAnimationFrame(ambientFrame);
    ambientParticles = [];
    if (ambientCanvas) {
      ambientCanvas.hidden = true;
      const context = ambientCanvas.getContext("2d");
      if (context) context.clearRect(0, 0, ambientCanvas.width, ambientCanvas.height);
    }
  }

  function playTone(frequency, startOffset, duration) {
    if (!audioContext || !config?.sound) return;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const start = audioContext.currentTime + startOffset;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.08, start + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  function playJingle() {
    if (!config?.sound) return;
    if (!audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      audioContext = new AudioContextClass();
    }
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
    const notes = [261.63, 329.63, 392, 523.25, 392, 329.63, 293.66, 392, 523.25];
    notes.forEach((frequency, index) => playTone(frequency, index * 0.22, 0.18));
  }

  function enterFullscreen() {
    const target = document.documentElement;
    if (document.fullscreenElement || !target.requestFullscreen) return;
    target.requestFullscreen().catch(() => {});
  }

  function closeEffect() {
    running = false;
    window.cancelAnimationFrame(animationFrame);
    window.clearTimeout(closeTimer);
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("site-effect-active");
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  function syncSettingToggle(enabled) {
    const toggle = document.querySelector('input[data-setting="seasonalEffects"]');
    if (!toggle || toggle.checked === enabled) return;
    toggle.checked = enabled;
    toggle.dispatchEvent?.(new Event("change", { bubbles: true }));
  }

  function disableEffect() {
    setUserPreference(false);
    syncSettingToggle(false);
    closeEffect();
    stopAmbient();
  }

  function startEffect() {
    if (!canShowEffects()) return;
    startAmbient();
    if (running || !config.autoStart) return;
    running = true;
    overlay.hidden = false;
    overlay.setAttribute("aria-hidden", "false");
    document.body.classList.add("site-effect-active");
    overlay.dataset.effect = config.effect;
    const titles = {
      christmas: "Kellemes karácsonyi ünnepeket!",
      halloween: "Kellemes Halloween-t!",
      "new-year": "Boldog új évet!",
      confetti: "Ünnepeljünk együtt!",
      snowfall: "Kellemes téli napokat!"
    };
    const titleElement = document.querySelector("#site-effect-title");
    if (titleElement) titleElement.textContent = titles[config.effect] || titles.christmas;
    resizeCanvas();
    particles = [];
    drawParticles();
    playJingle();
    enterFullscreen();
    const unlockSound = () => {
      playJingle();
      document.removeEventListener("pointerdown", unlockSound);
      document.removeEventListener("keydown", unlockSound);
    };
    document.addEventListener("pointerdown", unlockSound, { once: true });
    document.addEventListener("keydown", unlockSound, { once: true });
    closeTimer = window.setTimeout(closeEffect, Math.max(5, config.durationSeconds) * 1000);
  }

  function previewEffect(override) {
    if (!override || typeof override !== "object") return;
    const allowedEffects = ["christmas", "halloween", "new-year", "confetti", "snowfall"];
    const settings = {
      enabled: true,
      autoStart: true,
      sound: override.sound !== false,
      allowUserDisable: override.allowUserDisable !== false,
      ambient: override.ambient !== false,
      effect: allowedEffects.includes(String(override.effect)) ? String(override.effect) : "christmas",
      durationSeconds: Math.min(12, Math.max(5, Number(override.durationSeconds) || 8))
    };
    if (!previewPreviousConfig) previewPreviousConfig = config ? { ...config } : null;
    window.clearTimeout(previewTimer);
    config = settings;
    previewing = true;
    closeEffect();
    stopAmbient();
    startEffect();
    previewTimer = window.setTimeout(() => {
      previewTimer = 0;
      previewing = false;
      config = previewPreviousConfig;
      previewPreviousConfig = null;
      closeEffect();
      stopAmbient();
      if (config?.enabled) startEffect();
    }, settings.durationSeconds * 1000 + 700);
  }

  async function initialize() {
    try {
      const response = await fetch("/api/public-config", { headers: { Accept: "application/json" } });
      if (!response.ok) return;
      const publicConfig = await response.json();
      config = publicConfig.siteEffects;
      if (config?.enabled) startEffect();
    } catch {
      // The normal application remains fully usable without seasonal effects.
    }
  }

  document.querySelector("#site-effect-close")?.addEventListener("click", closeEffect);
  document.querySelector("#site-effect-enter-fullscreen")?.addEventListener("click", enterFullscreen);
  document.querySelector("#site-effect-disable")?.addEventListener("click", disableEffect);
  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("moviex-effects-setting", (event) => {
    if (event.detail?.enabled === false) {
      closeEffect();
      stopAmbient();
    } else if (event.detail?.enabled === true) {
      startAmbient();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopAmbient();
    else startAmbient();
  });
  window.addEventListener("pageshow", () => {
    if (config) startEffect();
  });
  window.moviexSiteEffects = { preview: previewEffect };

  initialize();
})();
