(function () {
  "use strict";

  const SETTINGS_KEY = "moviex-settings";
  const overlay = document.querySelector("#site-effect-overlay");
  const canvas = document.querySelector("#site-effect-canvas");
  if (!overlay || !canvas) return;

  let config = null;
  let animationFrame = 0;
  let closeTimer = 0;
  let audioContext = null;
  let soundTimer = 0;
  let particles = [];
  let running = false;

  function readUserPreference() {
    try {
      const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      return stored.seasonalEffects !== false;
    } catch {
      return true;
    }
  }

  function setUserPreference(enabled) {
    try {
      const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      stored.seasonalEffects = enabled;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(stored));
    } catch {
      // The effect remains usable even if browser storage is unavailable.
    }
  }

  function resizeCanvas() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * ratio);
    canvas.height = Math.floor(window.innerHeight * ratio);
    canvas.style.width = `${window.innerWidth}px`;
    canvas.style.height = `${window.innerHeight}px`;
    const context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function createParticle() {
    const effect = config.effect;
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
    const size = 8 + Math.random() * (effect === "snowfall" ? 18 : 13);
    return {
      x: Math.random() * window.innerWidth,
      y: -size - Math.random() * window.innerHeight * 0.25,
      vx: (Math.random() - 0.5) * (effect === "confetti" ? 2.8 : 1.2),
      vy: 1 + Math.random() * (effect === "snowfall" ? 2.2 : 3.2),
      rotation: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.08,
      size,
      color: colors[Math.floor(Math.random() * colors.length)],
      symbol: symbols[Math.floor(Math.random() * symbols.length)]
    };
  }

  function drawParticles() {
    if (!running) return;
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const desiredCount = Math.min(180, Math.max(70, Math.round(window.innerWidth / 9)));
    while (particles.length < desiredCount) particles.push(createParticle());
    for (const particle of particles) {
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.rotation += particle.spin;
      if (particle.y > window.innerHeight + particle.size * 2 ||
          particle.x < -particle.size * 2 || particle.x > window.innerWidth + particle.size * 2) {
        Object.assign(particle, createParticle());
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
    animationFrame = window.requestAnimationFrame(drawParticles);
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
    window.clearInterval(soundTimer);
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
    document.body.classList.remove("site-effect-active");
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  function disableEffect() {
    setUserPreference(false);
    closeEffect();
  }

  function startEffect() {
    if (running || !config?.enabled || !config?.autoStart) return;
    if (config.allowUserDisable && !readUserPreference()) return;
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
    document.querySelector("#site-effect-title").textContent = titles[config.effect] || titles.christmas;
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
    if (event.detail?.enabled === false) closeEffect();
  });
  window.addEventListener("pageshow", () => {
    if (config) startEffect();
  });

  initialize();
})();
