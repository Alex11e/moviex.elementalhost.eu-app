"use strict";

require("dotenv").config();

const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { promisify, isDeepStrictEqual } = require("node:util");
const express = require("express");
const compression = require("compression");
const { rateLimit } = require("express-rate-limit");
const nodemailer = require("nodemailer");
const {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  generateRegistrationOptions,
  verifyRegistrationResponse
} = require("@simplewebauthn/server");
const db = require("./db");
const createCatalogMergeTools = require("./js/catalog-merge");
const createLocalVideosRouter = require("./local-videos");
const createDirectMessagesRouter = require("./direct-messages");
const createActivityRouter = require("./activity");
const createScreenShareRouter = require("./screen-share");
const createRoomSignaling = require("./room-signaling");
const createMysqlBackupManager = require("./mysql-backup");

const app = express();
const ROOT = __dirname;
const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || "0.0.0.0";
const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS || 0);
function normalizePublicBaseUrl(value) {
  const configuredUrl = typeof value === "string" ? value.trim() : "";
  if (!configuredUrl) return "";
  let url;
  try {
    url = new URL(configuredUrl);
  } catch {
    throw new Error("PUBLIC_BASE_URL must be a valid HTTP or HTTPS origin.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("PUBLIC_BASE_URL must be a valid HTTP or HTTPS origin without a path.");
  }
  return url.origin;
}
const PUBLIC_BASE_URL = normalizePublicBaseUrl(process.env.PUBLIC_BASE_URL);
const TMDB_ACCESS_TOKEN = process.env.TMDB_ACCESS_TOKEN;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "kellacsati@gmail.com").trim().toLowerCase();
const TMDB_API_BASE = "https://api.themoviedb.org/3";
const WATCH_REGION = /^[A-Z]{2}$/.test(String(process.env.TMDB_WATCH_REGION || "").trim().toUpperCase())
  ? String(process.env.TMDB_WATCH_REGION).trim().toUpperCase()
  : "HU";
const SESSION_COOKIE = "moviex.sid";
const TV_SESSION_COOKIE = "moviex.tvsid";
const USER_SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_MAX_AGE = 365 * 24 * 60 * 60 * 1000;
const DEVICE_SESSION_MAX_AGE = 365 * 24 * 60 * 60 * 1000;
const scrypt = promisify(crypto.scrypt);
const SMTP_HOST = (process.env.SMTP_HOST || "").trim();
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_SECURE = /^(1|true|yes)$/i.test(process.env.SMTP_SECURE || "");
const SMTP_USER = (process.env.SMTP_USER || "").trim();
const SMTP_PASS = process.env.SMTP_PASS || "";
const SMTP_FROM = (process.env.SMTP_FROM || SMTP_USER).trim();
const SMTP_FROM_NAME = (process.env.SMTP_FROM_NAME || "MovieX").trim();
const TURNSTILE_SITE_KEY = (process.env.TURNSTILE_SITE_KEY || "").trim();
const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY || "";
const TURNSTILE_REQUIRED = /^(1|true|yes)$/i.test(process.env.TURNSTILE_REQUIRED || "");
const MAINTENANCE_ACTIVE = /^(1|true|yes)$/i.test(process.env.MAINTENANCE_ACTIVE || "");
const MAINTENANCE_MESSAGE = (process.env.MAINTENANCE_MESSAGE || "A weboldal karbantartás alatt áll.").trim();
const SITE_EFFECTS_CONFIG_PATH = path.resolve(process.env.SITE_EFFECTS_CONFIG || "data/site-effects.json");
const DEFAULT_SITE_EFFECTS = {
  enabled: true,
  effect: "christmas",
  sound: true,
  autoStart: true,
  ambient: true,
  allowUserDisable: true,
  durationSeconds: 12
};
let SITE_EFFECTS = { ...DEFAULT_SITE_EFFECTS };

function normalizeSiteEffects(value) {
  const source = value && typeof value === "object" ? value : {};
  const allowedEffects = new Set(["christmas", "halloween", "new-year", "confetti", "snowfall"]);
  const durationSeconds = Number(source.durationSeconds);
  return {
    enabled: source.enabled === true,
    effect: allowedEffects.has(String(source.effect)) ? String(source.effect) : DEFAULT_SITE_EFFECTS.effect,
    sound: source.sound !== false,
    autoStart: source.autoStart !== false,
    ambient: source.ambient !== false,
    allowUserDisable: source.allowUserDisable !== false,
    durationSeconds: Number.isFinite(durationSeconds)
      ? Math.min(60, Math.max(5, Math.round(durationSeconds)))
      : DEFAULT_SITE_EFFECTS.durationSeconds
  };
}

function loadSiteEffects() {
  try {
    if (!fs.existsSync(SITE_EFFECTS_CONFIG_PATH)) return { ...DEFAULT_SITE_EFFECTS };
    return normalizeSiteEffects(JSON.parse(fs.readFileSync(SITE_EFFECTS_CONFIG_PATH, "utf8")));
  } catch (error) {
    logServerEvent("warn", "site_effects_config_invalid", { error: safeLogErrorMessage(error) });
    return { ...DEFAULT_SITE_EFFECTS };
  }
}

function saveSiteEffects(value) {
  fs.mkdirSync(path.dirname(SITE_EFFECTS_CONFIG_PATH), { recursive: true });
  const temporaryPath = `${SITE_EFFECTS_CONFIG_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temporaryPath, SITE_EFFECTS_CONFIG_PATH);
}

SITE_EFFECTS = loadSiteEffects();
const mysqlBackup = createMysqlBackupManager({
  enabled: db.driver === "mysql",
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || "",
  password: process.env.MYSQL_PASSWORD || "",
  database: process.env.MYSQL_DATABASE || "",
  directory: path.resolve(process.env.MYSQL_BACKUP_DIRECTORY || "data/mysql-backups"),
  configPath: path.resolve(process.env.MYSQL_BACKUP_CONFIG || "data/mysql-backup-settings.json"),
  mysqldumpPath: process.env.MYSQLDUMP_PATH || "mysqldump",
  mysqlPath: process.env.MYSQL_PATH || "mysql",
  log: logServerEvent
});
let PUBLIC_ANNOUNCEMENTS = [];
try {
  PUBLIC_ANNOUNCEMENTS = JSON.parse(process.env.PUBLIC_ANNOUNCEMENTS || "[]");
  if (!Array.isArray(PUBLIC_ANNOUNCEMENTS)) PUBLIC_ANNOUNCEMENTS = [];
} catch {
  PUBLIC_ANNOUNCEMENTS = [];
  logServerEvent("warn", "public_announcements_invalid", { reason: "PUBLIC_ANNOUNCEMENTS is not valid JSON" });
}
const smtpTransport = SMTP_HOST && SMTP_USER && SMTP_PASS
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      auth: { user: SMTP_USER, pass: SMTP_PASS }
    })
  : null;
const artworkCache = new Map();
const tmdbCache = new Map();
const tmdbInflight = new Map();
const TMDB_CACHE_TTL_MS = 10 * 60 * 1000;
const TMDB_CACHE_MAX_ENTRIES = 500;
const STATIC_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/tv", "index.html"],
  ["/app.js", "app.js"],
  ["/styles.css", "styles.css"],
  ["/service-worker.js", "service-worker.js"],
  ["/icon.svg", "icon.svg"],
  ["/js/passkey-utils.js", "js/passkey-utils.js"],
  ["/js/public-api.js", "js/public-api.js"],
  ["/js/video-source-policy.js", "js/video-source-policy.js"],
  ["/js/local-video-player.js", "js/local-video-player.js"],
  ["/vendor/hls.min.js", "node_modules/hls.js/dist/hls.min.js"],
  ["/js/tv-platform.js", "js/tv-platform.js"],
  ["/js/recap.js", "js/recap.js"],
  ["/js/catalog-filter.js", "js/catalog-filter.js"],
  ["/js/catalog-merge.js", "js/catalog-merge.js"],
  ["/js/recommendations.js", "js/recommendations.js"],
  ["/js/library.js", "js/library.js"],
  ["/js/site-effects.js", "js/site-effects.js"],
  ["/js/search-history.js", "js/search-history.js"],
  ["/js/list-backup.js", "APP/ui/list-backup.js"],
  ["/js/maintenance.js", "js/maintenance.js"],
  ["/js/site-announcements.js", "js/site-announcements.js"],
  ["/js/turnstile.js", "js/turnstile.js"],
  ["/js/support-chat-widget.js", "js/support-chat-widget.js"],
  ["/js/support-chat.js", "js/support-chat.js"],
  ["/js/direct-messages.js", "js/direct-messages.js"],
  ["/js/screen-share.js", "js/screen-share.js"],
  ["/js/support-chat.css", "js/support-chat.css"]
]);
const GENRES = {
  12: "Kaland",
  14: "Fantasy",
  16: "Animáció",
  18: "Dráma",
  27: "Horror",
  28: "Akció",
  35: "Vígjáték",
  36: "Történelmi",
  37: "Western",
  53: "Thriller",
  80: "Bűnügyi",
  99: "Dokumentum",
  878: "Sci-fi",
  9648: "Rejtély",
  10402: "Zene",
  10749: "Romantikus",
  10751: "Családi",
  10752: "Háborús",
  10759: "Kaland",
  10762: "Gyerek",
  10763: "Hírek",
  10764: "Valóságshow",
  10765: "Sci-fi",
  10766: "Szappanopera",
  10767: "Talkshow",
  10768: "Háború és politika",
  10770: "TV-film"
};
const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { code: "rate_limited", message: "Túl sok próbálkozás. Várj 15 percet, majd próbáld újra." }
});
const pairingCreateRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { code: "pairing_rate_limited", message: "Túl sok TV-kapcsolási kódot kértél. Próbáld újra később." }
});
const videaImportRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { code: "videa_import_rate_limited", message: "Túl sok Videa-importot indítottál. Próbáld újra később." }
});
const pairingPollRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { code: "pairing_poll_rate_limited", message: "A TV-kapcsolat ellenőrzése túl gyakori. Próbáld újra később." }
});
const pairingClaimRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { code: "pairing_claim_rate_limited", message: "Túl sok párosítási próbálkozás. Próbáld újra később." }
});
const adminEmailRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { code: "email_rate_limited", message: "Túl sok e-mail-művelet. Próbáld újra egy óra múlva." }
});
const PLAYBACK_LIMIT = 3;
const PLAYBACK_LEASE_MS = 120 * 1000;
const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;

app.disable("x-powered-by");
if (!Number.isInteger(TRUST_PROXY_HOPS) || TRUST_PROXY_HOPS < 0) {
  throw new Error("TRUST_PROXY_HOPS must be a non-negative integer.");
}
app.set("trust proxy", TRUST_PROXY_HOPS);
const requestBodyTimers = new WeakMap();
function clearRequestBodyTimeout(request) {
  const timer = requestBodyTimers.get(request);
  if (timer) clearTimeout(timer);
  requestBodyTimers.delete(request);
}
app.use((request, response, next) => {
  const timer = setTimeout(() => {
    if (!request.complete) {
      logServerEvent("warn", "request_body_timeout", { method: request.method, path: request.path });
      request.destroy();
    }
  }, 5 * 60 * 1000);
  timer.unref();
  requestBodyTimers.set(request, timer);
  request.once("end", () => clearRequestBodyTimeout(request));
  response.once("close", () => clearRequestBodyTimeout(request));
  next();
});
app.use(express.json({ limit: "100kb" }));
app.use(compression({
  threshold: 1024,
  filter(request, response) {
    if (request.headers["x-no-compression"]) return false;
    return compression.filter(request, response);
  }
}));
app.use((request, response, next) => {
  response.set("X-Content-Type-Options", "nosniff");
  if (request.path.startsWith("/api/")) response.set("Cache-Control", "no-store");
  next();
});
app.use((request, response, next) => {
  if (!request.path.startsWith("/api/")) return next();
  const requestId = crypto.randomUUID();
  const startedAt = process.hrtime.bigint();
  response.locals.requestId = requestId;
  response.set("X-Request-Id", requestId);
  response.once("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const status = response.statusCode;
    if (status >= 400 || request.method !== "GET" || durationMs >= 1000) {
      logServerEvent(status >= 500 ? "error" : status >= 400 ? "warn" : "info", "api_request", {
        requestId,
        method: request.method,
        path: request.path,
        status,
        durationMs: Math.round(durationMs)
      });
    }
  });
  next();
});

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    displayName: typeof user.display_name === "string" ? user.display_name : "",
    emailNotifications: Number(user.email_notifications ?? 1) !== 0,
    createdAt: user.created_at
  };
}

function userDisplayName(user) {
  const displayName = typeof user?.display_name === "string" ? user.display_name.trim() : "";
  if (displayName) return displayName;
  return String(user?.email || "MovieX felhasználó").split("@")[0] || "MovieX felhasználó";
}

function normalizeDisplayName(value) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) return "";
  if (normalized.length < 2 || normalized.length > 40 || /[\u0000-\u001f\u007f]/.test(normalized)) return null;
  return normalized;
}

function publicReview(row, currentUserId = null) {
  return {
    author: userDisplayName({ email: row.email, display_name: row.display_name }),
    rating: Number(row.rating),
    comment: typeof row.comment === "string" ? row.comment : "",
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isMine: currentUserId !== null && Number(row.user_id) === Number(currentUserId)
  };
}

function logServerEvent(level, event, details = {}) {
  console[level](JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...details
  }));
}

function safeLogErrorMessage(error) {
  let message = typeof error?.message === "string" ? error.message : "Ismeretlen hiba.";
  const secrets = [
    TMDB_ACCESS_TOKEN,
    process.env.ADMIN_PASSWORD,
    process.env.ADMIN_PASSWORD_RESET_TOKEN,
    process.env.MYSQL_PASSWORD,
    SMTP_PASS
  ].filter(Boolean);
  for (const secret of secrets) message = message.split(secret).join("[redacted]");
  return message.slice(0, 500);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

function requestOrigin(request) {
  return PUBLIC_BASE_URL || `${request.protocol}://${request.get("host")}`;
}

function smtpConfigured() {
  return Boolean(smtpTransport);
}

function smtpSummary() {
  return {
    configured: smtpConfigured(),
    host: smtpConfigured() ? SMTP_HOST : "",
    port: smtpConfigured() ? SMTP_PORT : null,
    secure: smtpConfigured() ? SMTP_SECURE : false,
    from: smtpConfigured() ? SMTP_FROM : "",
    fromName: SMTP_FROM_NAME
  };
}

function formatSmtpFrom() {
  const name = SMTP_FROM_NAME.replace(/[\r\n"<>]/g, "").trim();
  return name ? `${name} <${SMTP_FROM}>` : SMTP_FROM;
}

function emailLayout({ title, intro, contentHtml = "", actionUrl = "", actionLabel = "", footer = "" }) {
  const actionMarkup = actionUrl && actionLabel
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:26px 0 6px;"><tr><td style="border-radius:10px;background:#c5f36b;"><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:13px 22px;color:#1b2010;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;text-decoration:none;">${escapeHtml(actionLabel)}</a></td></tr></table>`
    : "";
  const footerHtml = footer
    ? `<p style="margin:14px 0 0;color:#8f93a3;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;">${escapeHtml(footer)}</p>`
    : "";
  return `<!doctype html>
<html lang="hu">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
  <body style="margin:0;padding:0;background:#101116;">
    <div style="padding:32px 14px;background:#101116;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;border:1px solid #2b2d3a;border-radius:16px;background:#181a22;border-collapse:separate;overflow:hidden;">
        <tr><td style="padding:22px 28px;background:#1d2029;border-bottom:1px solid #2b2d3a;">
          <span style="display:inline-block;width:30px;height:30px;line-height:30px;text-align:center;border-radius:9px;background:#c5f36b;color:#1b2010;font-family:Arial,Helvetica,sans-serif;font-weight:800;font-size:18px;vertical-align:middle;">M</span>
          <span style="margin-left:10px;color:#f7f7fa;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:800;letter-spacing:2px;vertical-align:middle;">MOVIEX</span>
        </td></tr>
        <tr><td style="padding:28px;">
          <h1 style="margin:0 0 14px;color:#f7f7fa;font-family:Arial,Helvetica,sans-serif;font-size:23px;line-height:1.25;">${escapeHtml(title)}</h1>
          ${intro ? `<p style="margin:0 0 14px;color:#c9ccd7;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;">${escapeHtml(intro)}</p>` : ""}
          <div style="color:#c9ccd7;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7;">${contentHtml}</div>
          ${actionMarkup}
          ${footerHtml}
        </td></tr>
        <tr><td style="padding:16px 28px;border-top:1px solid #2b2d3a;color:#7f8394;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.6;">
          Ezt az üzenetet a MovieX küldte. Ha nem neked szól, kérjük hagyd figyelmen kívül.
        </td></tr>
      </table>
    </div>
  </body>
</html>`;
}

function buildPasswordResetEmail(resetUrl) {
  return {
    subject: "MovieX – jelszó-visszaállítás",
    text: [
      "Szia!",
      "",
      "Jelszó-visszaállítást kértél a MovieX-fiókodhoz. Az alábbi link 1 óráig érvényes:",
      resetUrl,
      "",
      "Ha nem te kérted, hagyd figyelmen kívül ezt az üzenetet; a jelszavad nem változik."
    ].join("\n"),
    html: emailLayout({
      title: "Jelszó visszaállítása",
      intro: "Jelszó-visszaállítást kértél a MovieX-fiókodhoz. Az alábbi link 1 óráig érvényes, és csak egyszer használható fel.",
      actionUrl: resetUrl,
      actionLabel: "Új jelszó beállítása",
      contentHtml: `<p style="margin:0;color:#8f93a3;font-size:12px;line-height:1.6;">Ha a gomb nem működik, másold be ezt a címet a böngésződbe:<br><span style="color:#c5f36b;word-break:break-all;">${escapeHtml(resetUrl)}</span></p>`,
      footer: "Ha nem te kérted a visszaállítást, hagyd figyelmen kívül ezt az e-mailt."
    })
  };
}

function buildWelcomeEmail({ displayName, origin }) {
  const name = displayName || "néző";
  return {
    subject: "Üdvözlünk a MovieX-en!",
    text: [
      `Szia ${name}!`,
      "",
      "Köszönjük, hogy csatlakoztál a MovieX-hez. Mostantól mentheted a filmjeidet és sorozataidat, folytathatod a lejátszást, értékelheted a címeket, és megoszthatod a saját listádat.",
      "",
      `Nyisd meg a MovieX-et: ${origin}/`
    ].join("\n"),
    html: emailLayout({
      title: `Üdvözlünk, ${name}!`,
      intro: "Köszönjük, hogy csatlakoztál a MovieX-hez. Egy helyen gyűjtheted kedvenc filmjeidet és sorozataidat.",
      contentHtml: [
        `<p style="margin:0 0 10px;">A fiókodban már elérhető:</p>`,
        `<ul style="margin:0 0 8px;padding-left:20px;color:#c9ccd7;">`,
        `<li style="margin:0 0 6px;">mentett filmek és sorozatok, folytatási pozíciókkal,</li>`,
        `<li style="margin:0 0 6px;">saját értékelések és közösségi ajánlások,</li>`,
        `<li style="margin:0;">megosztható nyilvános lista és TV-párosítás.</li>`,
        `</ul>`
      ].join(""),
      actionUrl: `${origin}/`,
      actionLabel: "MovieX megnyitása",
      footer: "Ha nem te hoztad létre ezt a fiókot, hagyd figyelmen kívül ezt az e-mailt."
    })
  };
}

function buildPasswordChangedEmail({ origin, viaReset = false }) {
  return {
    subject: "MovieX – biztonsági értesítés: jelszó módosítva",
    text: [
      "Szia!",
      "",
      viaReset
        ? "A MovieX-fiókod jelszava sikeresen vissza lett állítva, és a korábbi munkamenetek lezárultak."
        : "A MovieX-fiókod jelszava sikeresen megváltozott, és a többi munkamenet lezárult.",
      "",
      "Ha nem te módosítottad, azonnal állítsd vissza a jelszavadat az „Elfelejtett jelszó” lehetőséggel, és jelentkezz be újra.",
      "",
      `MovieX: ${origin}/`
    ].join("\n"),
    html: emailLayout({
      title: "A jelszavad megváltozott",
      intro: viaReset
        ? "A MovieX-fiókod jelszava sikeresen vissza lett állítva, és a korábbi munkamenetek lezárultak."
        : "A MovieX-fiókod jelszava sikeresen megváltozott, és a többi munkamenet lezárult.",
      contentHtml: `<p style="margin:0;">Ha nem te módosítottad, azonnal állítsd vissza a jelszavadat az „Elfelejtett jelszó” lehetőséggel, majd jelentkezz be újra.</p>`,
      actionUrl: `${origin}/`,
      actionLabel: "MovieX megnyitása",
      footer: "Ez egy automatikus biztonsági értesítés."
    })
  };
}

function buildAdminTestEmail({ origin, actorName }) {
  return {
    subject: "MovieX – SMTP teszt e-mail",
    text: [
      `Szia ${actorName}!`,
      "",
      "Ez egy teszt e-mail az admin panel E-mail központjából. Ha ezt látod, az SMTP-kapcsolat működik.",
      "",
      `MovieX: ${origin}/`
    ].join("\n"),
    html: emailLayout({
      title: "Az SMTP-kapcsolat működik",
      intro: `Szia ${actorName}! Ez egy teszt e-mail az admin panel E-mail központjából.`,
      contentHtml: `<p style="margin:0;color:#c9ccd7;">Ha ezt az üzenetet megkaptad, a MovieX sikeresen tud e-maileket küldeni a beállított SMTP-szerveren keresztül.</p>`,
      actionUrl: `${origin}/`,
      actionLabel: "MovieX megnyitása",
      footer: `Küldte: ${actorName} · MovieX admin`
    })
  };
}

function buildBroadcastEmail({ subject, message, recipientName, origin }) {
  const paragraphs = String(message)
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p style="margin:0 0 12px;">${escapeHtml(paragraph).replace(/\r?\n/g, "<br>")}</p>`)
    .join("");
  const plainParagraphs = String(message).trim();
  return {
    subject,
    text: [
      `Szia ${recipientName}!`,
      "",
      plainParagraphs,
      "",
      "──",
      `MovieX: ${origin}/`,
      "Ha nem szeretnél több ilyen levelet kapni, a fiókod Beállítások → Fiók menüjében kikapcsolhatod az e-mail értesítéseket."
    ].join("\n"),
    html: emailLayout({
      title: subject,
      intro: `Szia ${recipientName}!`,
      contentHtml: paragraphs,
      actionUrl: `${origin}/`,
      actionLabel: "MovieX megnyitása",
      footer: "Ha nem szeretnél több ilyen levelet kapni, a fiókod Beállítások → Fiók menüjében kikapcsolhatod az e-mail értesítéseket."
    })
  };
}

async function recordEmailLog({ userId = null, recipient, subject, kind, status, error = "" }) {
  try {
    await db.run(`
      INSERT INTO email_log (user_id, recipient, subject, kind, status, error, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [
      userId,
      String(recipient || "").slice(0, 254),
      String(subject || "").slice(0, 200),
      String(kind || "other").slice(0, 40),
      status,
      String(error || "").slice(0, 500),
      new Date().toISOString()
    ]);
  } catch (logError) {
    logServerEvent("warn", "email_log_write_failed", { error: safeLogErrorMessage(logError) });
  }
}

async function sendMoviexEmail({ to, subject, text, html, kind = "other", userId = null }) {
  if (!smtpTransport) {
    await recordEmailLog({ userId, recipient: to, subject, kind, status: "skipped", error: "SMTP nincs beállítva" });
    logServerEvent("warn", "email_skipped", { kind, userId, reason: "SMTP not configured" });
    return { sent: false, skipped: true, reason: "smtp_not_configured" };
  }
  try {
    const info = await smtpTransport.sendMail({
      from: formatSmtpFrom(),
      to,
      subject,
      text,
      html
    });
    await recordEmailLog({ userId, recipient: to, subject, kind, status: "sent" });
    logServerEvent("info", "email_sent", { kind, userId, messageId: info.messageId || "" });
    return { sent: true, messageId: info.messageId || "" };
  } catch (error) {
    const message = safeLogErrorMessage(error);
    await recordEmailLog({ userId, recipient: to, subject, kind, status: "failed", error: message });
    logServerEvent("warn", "email_failed", { kind, userId, error: message });
    return { sent: false, failed: true, error: message };
  }
}

async function issuePasswordReset(user, request) {
  await db.run("DELETE FROM password_resets WHERE user_id = ?", [user.id]);
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = Date.now() + 60 * 60 * 1000;
  await db.run(
    "INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [tokenHash, user.id, expiresAt, new Date().toISOString()]
  );
  const resetUrl = new URL("/", requestOrigin(request));
  resetUrl.searchParams.set("passwordReset", rawToken);
  return { tokenHash, resetUrl: resetUrl.href };
}

async function recordAdminAudit(actor, action, target = "", details = "") {
  if (!actor) return;
  try {
    await db.run(`
      INSERT INTO admin_audit_log (actor_id, actor_email, action, target, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [
      actor.id || null,
      String(actor.email || "").slice(0, 254),
      String(action || "admin.action").slice(0, 60),
      String(target || "").slice(0, 254),
      String(details || "").slice(0, 500),
      new Date().toISOString()
    ]);
  } catch (error) {
    logServerEvent("warn", "admin_audit_write_failed", { error: safeLogErrorMessage(error) });
  }
}

function normalizeTitle(item, fallbackType) {
  const mediaType = item.media_type || fallbackType;
  const tmdbId = Number(item.id);
  const title = item.title || item.name;
  const originalTitle = typeof (item.original_title || item.original_name) === "string"
    ? item.original_title || item.original_name : "";
  if (!["movie", "tv"].includes(mediaType) || !Number.isInteger(tmdbId) || !title || item.adult === true) return null;

  const date = item.release_date || item.first_air_date || "";
  const rating = Number(item.vote_average);
  return {
    key: `${mediaType}:${tmdbId}`,
    tmdbId,
    mediaType,
    type: mediaType === "movie" ? "Film" : "Sorozat",
    title,
    originalTitle,
    year: /^\d{4}/.test(date) ? date.slice(0, 4) : "",
    genres: (item.genre_ids || []).map((id) => GENRES[id]).filter(Boolean),
    rating: Number.isFinite(rating) && rating > 0 ? rating.toFixed(1).replace(".", ",") : "—",
    description: item.overview || "",
    posterPath: item.poster_path || "",
    backdropPath: item.backdrop_path || ""
  };
}

function normalizeResults(results, fallbackType) {
  return (results || []).map((item) => normalizeTitle(item, fallbackType)).filter(Boolean);
}

function normalizeProviderList(payload, region) {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  return results
    .filter((provider) => provider && Number.isSafeInteger(Number(provider.provider_id)) &&
      Number(provider.provider_id) > 0 && typeof provider.provider_name === "string" &&
      provider.provider_name.trim())
    .map((provider) => {
      const priority = Number(provider.display_priorities?.[region]) ||
        Number(provider.display_priority) || 999;
      return {
        id: Number(provider.provider_id),
        name: provider.provider_name.trim().slice(0, 80),
        logoPath: typeof provider.logo_path === "string" && /^\/[\w./-]{1,250}$/.test(provider.logo_path)
          ? provider.logo_path : "",
        priority: Number.isFinite(priority) && priority > 0 ? priority : 999
      };
    })
    .sort((left, right) => left.priority - right.priority || left.name.localeCompare(right.name, "hu"))
    .slice(0, 80);
}

function normalizeCatalogRecord(record, mediaType, tmdbId) {
  const validImage = (value) => {
    if (typeof value !== "string") return "";
    if (/^\/[\w./-]{1,250}$/.test(value)) return value;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password && value.length <= 2048
        ? url.href : "";
    } catch {
      return "";
    }
  };
  const seasons = mediaType === "tv" && Array.isArray(record.seasons)
    ? record.seasons.slice(0, 100).map((season) => {
      const seasonNumber = Number(season.seasonNumber);
      if (!Number.isSafeInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 1000) return null;
      const episodes = Array.isArray(season.episodes)
        ? season.episodes.slice(0, 2000).map((episode) => {
          const episodeNumber = Number(episode.episodeNumber);
          if (!Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10000) return null;
          return {
            episodeNumber,
            name: typeof episode.name === "string" ? episode.name.trim().slice(0, 200) : "",
            overview: typeof episode.overview === "string" ? episode.overview.slice(0, 1000) : "",
            airDate: typeof episode.airDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(episode.airDate)
              ? episode.airDate : "",
            runtime: Number.isSafeInteger(Number(episode.runtime)) && Number(episode.runtime) > 0
              ? Number(episode.runtime) : 0
          };
        }).filter(Boolean)
        : [];
      return {
        name: typeof season.name === "string" ? season.name.trim().slice(0, 200) : "",
        seasonNumber,
        episodeCount: episodes.length || Math.max(0, Math.min(10000, Number(season.episodeCount) || 0)),
        airDate: typeof season.airDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(season.airDate)
          ? season.airDate : "",
        posterPath: validImage(season.posterPath),
        episodes
      };
    }).filter(Boolean)
    : [];
  return {
    key: `${mediaType}:${tmdbId}`,
    tmdbId,
    mediaType,
    type: mediaType === "movie" ? "Film" : "Sorozat",
    isCustom: record.isCustom === true,
    title: record.title.trim(),
    year: typeof record.year === "string" && /^\d{4}$/.test(record.year) ? record.year : "",
    genres: Array.isArray(record.genres)
      ? record.genres.filter((item) => typeof item === "string").slice(0, 12).map((item) => item.slice(0, 60))
      : [],
    rating: typeof record.rating === "string" && record.rating.length <= 8 ? record.rating : "—",
    description: typeof record.description === "string" ? record.description.slice(0, 3000) : "",
    posterPath: validImage(record.posterPath),
    backdropPath: validImage(record.backdropPath),
    seasons
  };
}

function mergeCatalogRecordSeasons(primarySeasons, fallbackSeasons) {
  const seasons = new Map();
  for (const season of [...(primarySeasons || []), ...(fallbackSeasons || [])]) {
    if (!season || !Number.isSafeInteger(Number(season.seasonNumber))) continue;
    const seasonNumber = Number(season.seasonNumber);
    const merged = seasons.get(seasonNumber) || {
      name: "",
      seasonNumber,
      episodeCount: 0,
      airDate: "",
      posterPath: "",
      episodes: new Map()
    };
    merged.name = merged.name || season.name || "";
    merged.episodeCount = Math.max(merged.episodeCount, Number(season.episodeCount) || 0);
    merged.airDate = merged.airDate || season.airDate || "";
    merged.posterPath = merged.posterPath || season.posterPath || "";
    for (const episode of season.episodes || []) {
      const episodeNumber = Number(episode.episodeNumber);
      if (!Number.isSafeInteger(episodeNumber)) continue;
      const kept = merged.episodes.get(episodeNumber);
      merged.episodes.set(episodeNumber, {
        episodeNumber,
        name: kept?.name || episode.name || "",
        overview: kept?.overview || episode.overview || "",
        airDate: kept?.airDate || episode.airDate || "",
        runtime: Number(kept?.runtime) || Number(episode.runtime) || 0
      });
    }
    merged.episodeCount = Math.max(merged.episodeCount, merged.episodes.size);
    seasons.set(seasonNumber, merged);
  }
  return [...seasons.values()]
    .map((season) => ({
      ...season,
      episodes: [...season.episodes.values()].sort((left, right) =>
        left.episodeNumber - right.episodeNumber)
    }))
    .sort((left, right) => left.seasonNumber - right.seasonNumber);
}

function mergeCatalogRecords(primary, fallback, mediaType, tmdbId) {
  const seasons = mediaType === "tv"
    ? mergeCatalogRecordSeasons(primary.seasons, fallback.seasons)
    : [];
  const merged = normalizeCatalogRecord({
    ...primary,
    title: primary.title || fallback.title,
    year: primary.year || fallback.year,
    genres: [...new Set([...(primary.genres || []), ...(fallback.genres || [])])],
    rating: primary.rating && primary.rating !== "—" ? primary.rating : fallback.rating,
    description: primary.description || fallback.description,
    posterPath: primary.posterPath || fallback.posterPath,
    backdropPath: primary.backdropPath || fallback.backdropPath,
    seasons
  }, mediaType, tmdbId);
  return merged;
}

function mergedFavoriteStatus(primaryRecord, fallbackRecord) {
  const priority = { "want-to-watch": 0, watching: 1, watched: 2 };
  const primary = primaryRecord.listStatus || "want-to-watch";
  const fallback = fallbackRecord.listStatus || "want-to-watch";
  return (priority[fallback] || 0) > (priority[primary] || 0) ? fallback : primary;
}

function timestampIsLater(left, right) {
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
    return leftTime > rightTime;
  }
  return String(left || "") > String(right || "");
}

function laterTimestamp(left, right) {
  return timestampIsLater(right, left) ? right : left;
}

async function requestTmdb(endpoint, parameters = {}) {
  if (!TMDB_ACCESS_TOKEN) {
    const error = new Error("Állítsd be a TMDB_ACCESS_TOKEN értékét az .env fájlban.");
    error.status = 503;
    error.code = "missing_tmdb_token";
    throw error;
  }

  const url = new URL(`${TMDB_API_BASE}/${endpoint}`);
  for (const [key, value] of Object.entries({ language: "hu-HU", ...parameters })) {
    url.searchParams.set(key, String(value));
  }

  const cacheKey = url.toString();
  const cached = tmdbCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    tmdbCache.delete(cacheKey);
    tmdbCache.set(cacheKey, cached);
    return cached.value;
  }
  if (tmdbInflight.has(cacheKey)) return tmdbInflight.get(cacheKey);
  const staleValue = cached?.value;

  const inflight = (async () => {
    let response;
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${TMDB_ACCESS_TOKEN}`, Accept: "application/json" },
        signal: AbortSignal.timeout(12000)
      });
    } catch {
      if (staleValue) {
        logServerEvent("warn", "tmdb_stale_fallback", { reason: "network_error" });
        return staleValue;
      }
      const error = new Error("A TMDB API nem érhető el. Ellenőrizd az internetkapcsolatot, majd próbáld újra.");
      error.status = 502;
      error.code = "tmdb_unavailable";
      throw error;
    }

    if (!response.ok) {
      if (staleValue && response.status !== 401 && response.status !== 403) {
        logServerEvent("warn", "tmdb_stale_fallback", { reason: `http_${response.status}` });
        return staleValue;
      }
      const error = response.status === 401 || response.status === 403
        ? new Error("A TMDB elutasította az API tokent. Ellenőrizd a TMDB_ACCESS_TOKEN értékét.")
        : response.status === 429
          ? new Error("A TMDB kéréskorlátja elérve. Próbáld újra néhány perc múlva.")
          : new Error(`A TMDB API hibát jelzett (${response.status}). Próbáld újra később.`);
      error.status = 502;
      error.code = response.status === 401 || response.status === 403 ? "invalid_tmdb_token" : "tmdb_error";
      throw error;
    }

    const value = await response.json();
    if (!tmdbCache.has(cacheKey) && tmdbCache.size >= TMDB_CACHE_MAX_ENTRIES) {
      tmdbCache.delete(tmdbCache.keys().next().value);
    }
    tmdbCache.delete(cacheKey);
    tmdbCache.set(cacheKey, { value, expiresAt: Date.now() + TMDB_CACHE_TTL_MS });
    return value;
  })();
  tmdbInflight.set(cacheKey, inflight);
  try {
    return await inflight;
  } finally {
    tmdbInflight.delete(cacheKey);
  }
}

async function requestArtwork(mediaType, tmdbId) {
  const cacheKey = `${mediaType}:${tmdbId}`;
  if (artworkCache.has(cacheKey)) return artworkCache.get(cacheKey);

  const request = requestTmdb(`${mediaType}/${tmdbId}/images`, { include_image_language: "hu,en,null" })
    .then((data) => {
      const byLanguage = (images) => [...(images || [])].sort((left, right) => {
        const rank = (language) => language === "hu" ? 0 : language === "en" ? 1 : language === null ? 2 : 3;
        return rank(left.iso_639_1) - rank(right.iso_639_1);
      });
      return {
        posterPath: byLanguage(data.posters)[0]?.file_path || "",
        backdropPath: byLanguage(data.backdrops)[0]?.file_path || ""
      };
    })
    .catch((error) => {
      artworkCache.delete(cacheKey);
      throw error;
    });

  if (artworkCache.size >= 500) artworkCache.delete(artworkCache.keys().next().value);
  artworkCache.set(cacheKey, request);
  return request;
}

function hashSessionToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function readCookieValue(request, name) {
  const cookies = request.headers.cookie || "";
  for (const part of cookies.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return "";
}

function isTvClientRequest(request) {
  return request.headers?.["x-moviex-client"] === "tv" ||
    /^\/tv(?:\/|$)/.test(request.path || "");
}

function readSessionCookie(request) {
  const mainToken = readCookieValue(request, SESSION_COOKIE);
  const tvToken = readCookieValue(request, TV_SESSION_COOKIE);
  if (isTvClientRequest(request)) {
    if (tvToken) return { token: tvToken, cookieName: TV_SESSION_COOKIE };
    return { token: mainToken, cookieName: SESSION_COOKIE };
  }
  if (mainToken) return { token: mainToken, cookieName: SESSION_COOKIE };
  return { token: tvToken, cookieName: TV_SESSION_COOKIE };
}

function readSessionToken(request) {
  return readSessionCookie(request).token;
}

const MEDIA_TICKET_SECRET = (() => {
  const configured = typeof process.env.MEDIA_TICKET_SECRET === "string"
    ? process.env.MEDIA_TICKET_SECRET.trim() : "";
  return configured.length >= 32 ? Buffer.from(configured) : crypto.randomBytes(32);
})();
const MEDIA_TICKET_TTL_MS = 15 * 60 * 1000;
const MEDIA_TICKET_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function mediaTicketVideoIdForRequest(request) {
  const path = request.path || "";
  if (path === "/player") {
    const id = typeof request.query?.v === "string" ? request.query.v : "";
    return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ? id : "";
  }
  const match = /^\/(?:local-video|api\/local-videos)\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\/|$)/.exec(path);
  if (!match) return "";
  if (path.startsWith("/api/local-videos/") && path !== `/api/local-videos/${match[1]}/transcode`) return "";
  if (path.startsWith("/local-video/") && !/^\/local-video\/[0-9a-f-]{36}(?:\/hls\/(?:playlist\.m3u8|segment\/[0-9]+))?$/.test(path)) return "";
  return match[1];
}

function issueMediaTicket(userId, videoId) {
  const expiresAt = Date.now() + MEDIA_TICKET_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ v: videoId, u: userId, e: expiresAt })).toString("base64url");
  const signature = crypto.createHmac("sha256", MEDIA_TICKET_SECRET).update(payload).digest("base64url");
  return { ticket: `${payload}.${signature}`, expiresAt };
}

function verifyMediaTicket(ticket, videoId) {
  if (typeof ticket !== "string" || !MEDIA_TICKET_PATTERN.test(ticket)) return null;
  const separator = ticket.indexOf(".");
  const payload = ticket.slice(0, separator);
  const signature = ticket.slice(separator + 1);
  const expected = crypto.createHmac("sha256", MEDIA_TICKET_SECRET).update(payload).digest("base64url");
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed || parsed.v !== videoId || !Number.isSafeInteger(parsed.u) || parsed.u < 1 ||
        !Number.isFinite(parsed.e) || parsed.e <= Date.now() || parsed.e > Date.now() + MEDIA_TICKET_TTL_MS + 60_000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const mediaTicket = { issue: issueMediaTicket, verify: verifyMediaTicket };

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/"
  };
}

function sessionMaxAge(user) {
  return user.role === "admin" ? ADMIN_SESSION_MAX_AGE : USER_SESSION_MAX_AGE;
}

async function createSession(user, response, request = null) {
  const token = crypto.randomBytes(32).toString("base64url");
  const maxAge = sessionMaxAge(user);
  const expiresAt = Date.now() + maxAge;
  await db.run("DELETE FROM sessions WHERE expires_at <= ?", [Date.now()]);
  await db.run(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [hashSessionToken(token), user.id, expiresAt, new Date().toISOString()]
  );
  const cookieName = request && isTvClientRequest(request) ? TV_SESSION_COOKIE : SESSION_COOKIE;
  response.cookie(cookieName, token, { ...cookieOptions(), maxAge });
}

function webAuthnOrigin(request) {
  return (PUBLIC_BASE_URL || `${request.protocol}://${request.get("host")}`).replace(/\/$/, "");
}

function webAuthnRpId(request) {
  return new URL(webAuthnOrigin(request)).hostname;
}

async function createPasskeyChallenge(purpose, userId = null) {
  const challengeId = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  await db.run("DELETE FROM passkey_challenges WHERE expires_at < ?", [now]);
  await db.run(`
    INSERT INTO passkey_challenges (challenge_id, challenge, purpose, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `, [challengeId, challenge, purpose, userId, now + PASSKEY_CHALLENGE_TTL_MS, new Date().toISOString()]);
  return { challengeId, challenge };
}

async function consumePasskeyChallenge(challengeId, purpose, userId = null) {
  if (typeof challengeId !== "string" || !challengeId) return null;
  const row = await db.get(`
    SELECT challenge, purpose, user_id, expires_at
    FROM passkey_challenges
    WHERE challenge_id = ?
  `, [challengeId]);
  if (!row || row.purpose !== purpose || row.expires_at < Date.now() ||
      (userId === null ? row.user_id !== null : Number(row.user_id) !== userId)) {
    return null;
  }
  const deleted = await db.run("DELETE FROM passkey_challenges WHERE challenge_id = ?", [challengeId]);
  return deleted.changes === 1 ? row : null;
}

function parseAuthenticatorTransports(value) {
  try {
    const transports = JSON.parse(value || "[]");
    return Array.isArray(transports) ? transports : [];
  } catch {
    return [];
  }
}

app.use(async (request, response, next) => {
  const ticket = typeof request.query?.ticket === "string" ? request.query.ticket : "";
  if (ticket) {
    const videoId = mediaTicketVideoIdForRequest(request);
    const verified = videoId ? verifyMediaTicket(ticket, videoId) : null;
    if (verified) {
      try {
        const user = await db.get(
          "SELECT id, email, role, display_name, email_notifications, created_at FROM users WHERE id = ?",
          [verified.u]
        );
        if (user) request.user = publicUser(user);
      } catch (error) {
        return next(error);
      }
    }
  }
  next();
});

app.use(async (request, response, next) => {
  const { token, cookieName } = readSessionCookie(request);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return next();

  const tokenHash = hashSessionToken(token);
  try {
    const session = await db.get(`
    SELECT users.id, users.email, users.role, users.display_name, users.email_notifications, users.created_at, sessions.expires_at
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
    `, [tokenHash]);
    if (!session) return next();
    if (Number(session.expires_at) <= Date.now()) {
      await db.run("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
      return next();
    }

    request.user = publicUser(session);
    request.sessionTokenHash = tokenHash;
    request.sessionCookieName = cookieName;
    const remaining = Number(session.expires_at) - Date.now();
    const isPairedDeviceRequest = request.path === "/api/devices/current" ||
      /^\/api\/devices\/[a-f0-9]{64}\/poll$/.test(request.path);
    const isPairedDevice = isPairedDeviceRequest && await db.get(
      "SELECT device_id FROM paired_devices WHERE user_id = ? AND session_token_hash = ?",
      [session.id, tokenHash]
    );
    if (isPairedDevice && remaining < DEVICE_SESSION_MAX_AGE - 30 * 24 * 60 * 60 * 1000) {
      const maxAge = DEVICE_SESSION_MAX_AGE;
      const expiresAt = Date.now() + maxAge;
      await db.run("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", [expiresAt, tokenHash]);
      response.cookie(cookieName, token, { ...cookieOptions(), maxAge });
    } else if (session.role === "admin" && remaining < ADMIN_SESSION_MAX_AGE - 30 * 24 * 60 * 60 * 1000) {
      const maxAge = sessionMaxAge(session);
      const expiresAt = Date.now() + maxAge;
      await db.run("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", [expiresAt, tokenHash]);
      response.cookie(cookieName, token, { ...cookieOptions(), maxAge });
    }
    return next();
  } catch (error) {
    return next(error);
  }
});

function requireAuth(request, response, next) {
  if (!request.user) {
    return response.status(401).json({ code: "unauthorized", message: "Jelentkezz be a folytatáshoz." });
  }
  next();
}

function requireAdmin(request, response, next) {
  if (!request.user) {
    return response.status(401).json({ code: "unauthorized", message: "Jelentkezz be a folytatáshoz." });
  }
  if (request.user.role !== "admin") {
    return response.status(403).json({ code: "forbidden", message: "Ehhez az oldalhoz admin jogosultság szükséges." });
  }
  next();
}

const localVideosRouter = createLocalVideosRouter({
  db, requireAuth, requireAdmin, logServerEvent, safeLogErrorMessage, recordAdminAudit, clearRequestBodyTimeout,
  mediaTicket
});
app.use(localVideosRouter);
app.use(createDirectMessagesRouter({ db, requireAuth }));
app.use(createActivityRouter({ db, requireAuth, requireAdmin, playbackLeaseMs: PLAYBACK_LEASE_MS }));
const screenShareRouter = createScreenShareRouter({ db, requireAuth, requireAdmin });
app.use(screenShareRouter);
const roomSignalingRouter = createRoomSignaling({
  requireAuth,
  iceServers: screenShareRouter.getIceServers(),
  publicBaseUrl: PUBLIC_BASE_URL
});
app.use(roomSignalingRouter);

function validEmail(value) {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function parseVideoSource(value) {
  if (typeof value !== "string" || value.length > 2048) return null;

  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
  if (youtubeHosts.has(host)) {
    let videoId = "";
    if (host === "youtu.be") videoId = url.pathname.split("/").filter(Boolean)[0] || "";
    else if (url.pathname === "/watch") videoId = url.searchParams.get("v") || "";
    else videoId = url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1] || "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
    return { playerType: "youtube", url: `https://www.youtube-nocookie.com/embed/${videoId}` };
  }

  if (!host.includes(".") || host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal") || net.isIP(host.replace(/^\[|\]$/g, ""))) {
    return null;
  }
  url.hash = "";
  const playerType = [".mp4", ".webm"].includes(path.extname(url.pathname).toLowerCase())
    ? "video"
    : "iframe";
  return { playerType, url: url.toString() };
}

function inferVideoSourceLabel(value) {
  if (typeof value !== "string" || !value.trim()) return "Lejátszás";
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return "Lejátszás";
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const knownLabels = new Map([
    ["videa.hu", "Videa"],
    ["voe.sx", "VOE"],
    ["youtube.com", "YouTube"],
    ["youtube-nocookie.com", "YouTube"],
    ["youtu.be", "YouTube"]
  ]);
  for (const [domain, label] of knownLabels) {
    if (host === domain || host.endsWith(`.${domain}`)) return label;
  }
  const parts = host.split(".");
  const name = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : "Lejátszás";
}

function inferAdblockMode(value) {
  if (typeof value !== "string") return "auto";
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return "auto";
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (host === "videa.hu" || host.endsWith(".videa.hu")) return "on";
  if (host === "voe.sx" || host.endsWith(".voe.sx")) return "off";
  return "off";
}

function isVoeSource(value) {
  if (typeof value !== "string") return false;
  try {
    const host = new URL(value.trim()).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return host === "voe.sx" || host.endsWith(".voe.sx");
  } catch {
    return false;
  }
}

function normalizeAdblockMode(value, url) {
  if (isVoeSource(url)) return "off";
  return ["auto", "on", "off"].includes(value) ? value : inferAdblockMode(url);
}

function normalizeMediaLinkAdblock(link) {
  return {
    ...link,
    adblock_mode: normalizeAdblockMode(link.adblock_mode, link.url)
  };
}

const VIDEA_ORIGIN = "https://videa.hu";
const VIDEA_CHANNEL_MAX_PAGES = 20;
const VIDEA_CHANNEL_MAX_VIDEOS = 500;

function normalizeVideaChannelUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !["videa.hu", "www.videa.hu"].includes(url.hostname.toLowerCase()) ||
      url.username || url.password || !/^\/tagok\/[A-Za-z0-9-]+$/.test(url.pathname)) {
    return null;
  }
  return `${VIDEA_ORIGIN}${url.pathname}`;
}

function decodeHtmlEntities(value) {
  const namedEntities = {
    amp: "&",
    apos: "'",
    nbsp: " ",
    quot: "\"",
    lt: "<",
    gt: ">",
    aacute: "á",
    eacute: "é",
    iacute: "í",
    oacute: "ó",
    ouml: "ö",
    uacute: "ú",
    uuml: "ü",
    udblac: "ű",
    odblac: "ő",
    Aacute: "Á",
    Eacute: "É",
    Iacute: "Í",
    Oacute: "Ó",
    Ouml: "Ö",
    Uacute: "Ú",
    Uuml: "Ü",
    Udblac: "Ű",
    Odblac: "Ő"
  };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
    if (code[0] === "#") {
      const number = code[1].toLowerCase() === "x"
        ? Number.parseInt(code.slice(2), 16)
        : Number.parseInt(code.slice(1), 10);
      try {
        return Number.isSafeInteger(number) ? String.fromCodePoint(number) : entity;
      } catch {
        return entity;
      }
    }
    return namedEntities[code] || entity;
  });
}

function extractVideaChannelPage(html, channelUrl, currentPage) {
  const videosByUrl = new Map();
  const channelId = new URL(channelUrl).pathname.match(/-(\d+)$/)?.[1] || "";
  const channelNameMatch = html.match(
    /<h1\b[^>]*\bclass\s*=\s*(["'])[^"']*\buploader-name\b[^"']*\1[^>]*>([\s\S]*?)<\/h1>/i
  );
  const channelName = channelNameMatch
    ? decodeHtmlEntities(channelNameMatch[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).trim()
    : "";
  const anchorPattern = /<a\b[^>]*\bhref\s*=\s*(["'])(https?:\/\/(?:www\.)?videa\.hu\/videok\/[^"']+)\1[^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    let url;
    try {
      url = new URL(decodeHtmlEntities(match[2]));
    } catch {
      continue;
    }
    if (!["videa.hu", "www.videa.hu"].includes(url.hostname.toLowerCase()) ||
        !url.pathname.startsWith("/videok/")) continue;
    url.hash = "";
    url.search = "";
    const title = decodeHtmlEntities(match[3].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).trim();
    const videoId = url.pathname.match(/-([A-Za-z0-9]{16})$/)?.[1] || "";
    const itemMarker = videoId ? `data-item-id="${videoId}"` : "";
    const itemMarkerIndex = itemMarker ? html.lastIndexOf(itemMarker, match.index) : -1;
    const nextItemIndex = itemMarkerIndex >= 0
      ? html.indexOf("data-item-id=", itemMarkerIndex + itemMarker.length)
      : -1;
    const cardHtml = itemMarkerIndex >= 0
      ? html.slice(itemMarkerIndex, nextItemIndex >= 0 ? nextItemIndex : html.length)
      : "";
    const playerId = channelId
      ? (cardHtml.match(/\b\d{1,4}\.\d{1,12}\.\d{1,12}\b/g) || [])
        .find((candidate) => candidate.endsWith(`.${channelId}`))
      : null;
    const playerUrl = playerId
      ? `${VIDEA_ORIGIN}/player?f=${playerId}.0&enableJsApi=1&videoFinishedEvent=1&versionChangeCompleteEvent=1&enableExtensions=1&lang=hu&s=%7B%22loc%22%3A1%7D`
      : "";
    const existing = videosByUrl.get(url.href);
    if (title && (!existing || !existing.title)) {
      videosByUrl.set(url.href, { url: url.href, title, playerUrl });
    }
  }

  let nextPage = null;
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    if (!/\brel\s*=\s*(["'])next\1/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (!href) continue;
    try {
      const url = new URL(decodeHtmlEntities(href), channelUrl);
      const page = Number(url.searchParams.get("page"));
      if (url.origin === VIDEA_ORIGIN && url.pathname === new URL(channelUrl).pathname &&
          Number.isSafeInteger(page) && page > currentPage) {
        nextPage = page;
        break;
      }
    } catch {
      continue;
    }
  }
  return { videos: [...videosByUrl.values()], nextPage, channelName };
}

async function readVideaResponse(response, maxBytes = 2 * 1024 * 1024) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("A Videa csatornaoldala túl nagy az importhoz.");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

async function fetchVideaChannelPage(channelUrl, page) {
  const url = new URL(channelUrl);
  if (page > 1) url.searchParams.set("page", String(page));
  let currentUrl = url;
  for (let redirects = 0; redirects <= 2; redirects++) {
    let response;
    try {
      response = await fetch(currentUrl, {
        headers: { Accept: "text/html", "User-Agent": "MovieX channel importer" },
        signal: AbortSignal.timeout(8000),
        redirect: "manual"
      });
    } catch {
      const error = new Error("A Videa csatornaoldala nem érhető el. Próbáld újra később.");
      error.code = "videa_upstream";
      throw error;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirects === 2) {
        const error = new Error("A Videa csatornaoldala túl sok átirányítást küldött.");
        error.code = "videa_upstream";
        throw error;
      }
      const redirectUrl = new URL(location, currentUrl);
      if (redirectUrl.origin !== VIDEA_ORIGIN || redirectUrl.pathname !== url.pathname) {
        const error = new Error("A Videa átirányítása nem biztonságos.");
        error.code = "videa_upstream";
        throw error;
      }
      currentUrl = redirectUrl;
      continue;
    }
    if (response.status === 404 && page > 1) return null;
    if (!response.ok) {
      const error = new Error(`A Videa a csatornaoldal lekérésekor ${response.status} hibát adott.`);
      error.code = "videa_upstream";
      throw error;
    }
    try {
      return await readVideaResponse(response);
    } catch (readError) {
      if (readError.code === "videa_upstream") throw readError;
      const error = new Error(readError.message);
      error.code = "videa_upstream";
      throw error;
    }
  }
  return null;
}

function namesDifferByAtMostOneCharacter(left, right) {
  if (Math.abs(left.length - right.length) > 1) return false;
  let leftIndex = 0;
  let rightIndex = 0;
  let differences = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      leftIndex++;
      rightIndex++;
      continue;
    }
    if (++differences > 1) return false;
    if (left.length > right.length) leftIndex++;
    else if (right.length > left.length) rightIndex++;
    else {
      leftIndex++;
      rightIndex++;
    }
  }
  return differences + Number(leftIndex < left.length || rightIndex < right.length) <= 1;
}

function stripVideaChannelPrefix(title, channelName) {
  const prefix = title.match(/^(.{2,30}?)video/i);
  if (!prefix || !channelName) return title;
  const normalizedPrefix = normalizedCatalogTitle(prefix[1]);
  const normalizedChannel = normalizedCatalogTitle(channelName);
  if (!normalizedPrefix || !normalizedChannel ||
      !namesDifferByAtMostOneCharacter(normalizedPrefix, normalizedChannel)) return title;
  return title.slice(prefix[0].length).replace(/^[\s.,:;_-]+/, "").trim();
}

function parseSeasonNumber(value) {
  if (!value) return 1;
  if (/^\d+$/.test(value)) return Number(value);
  const roman = value.toUpperCase();
  if (!/^(?=.)M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(roman)) {
    return NaN;
  }
  const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let index = 0; index < roman.length; index++) {
    const current = values[roman[index]];
    const next = values[roman[index + 1]] || 0;
    total += current < next ? -current : current;
  }
  return total;
}

function parseVideaTitle(title, channelName = "") {
  title = title.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  title = stripVideaChannelPrefix(title, channelName);
  const labeledEpisode = title.match(
    /^(.*?)\s*(?:[-–—:]\s*)?(?:(\d{1,3}|[ivxlcdm]+)\s*\.?\s*(?:évad|evad|season)\s*)?(\d{1,4})\s*\.?\s*(?:rész|resz|epizód|epizod|episode)\b\s*$/i
  );
  const numberedSeasonEpisode = title.match(
    /^(.*?)\s*(?:[-–—:]\s*)?(\d{1,3}|[ivxlcdm]+)\s*\.?\s*(?:évad|evad|season)\s*(\d{1,4})\s*\.?\s*$/i
  );
  const seasonEpisode = labeledEpisode || numberedSeasonEpisode;
  const sxe = title.match(/^(.*?)\s*(?:[-–—:]\s*)?S(\d{1,3})\s*E(\d{1,4})\b/i);
  const xEpisode = title.match(/^(.*?)\s*(?:[-–—:]\s*)?(\d{1,3})x(\d{1,4})\b/i);
  const match = seasonEpisode || sxe || xEpisode;
  const titleName = (match ? match[1] : title).replace(/[\s.,:;_-]+$/u, "").trim();
  if (!titleName || titleName.length > 300) return null;
  if (!match) return { mediaType: "movie", title: titleName };
  const seasonNumber = seasonEpisode
    ? parseSeasonNumber(labeledEpisode ? labeledEpisode[2] || "" : numberedSeasonEpisode[2])
    : Number(match[2]);
  const episodeNumber = seasonEpisode
    ? Number(labeledEpisode ? labeledEpisode[3] : numberedSeasonEpisode[3])
    : Number(match[3]);
  if (!Number.isSafeInteger(seasonNumber) || seasonNumber > 1000 ||
      !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10000) return null;
  return {
    mediaType: "tv",
    title: titleName,
    seasonNumber,
    episodeNumber,
    episodeTitle: `${episodeNumber}. rész`
  };
}

function parseCatalogSeriesEpisodeTitle(title) {
  const normalized = String(title || "").replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  const parts = normalized.match(/^(.{2,100}?)\s+[\/|]\s+(.{2,250})$/u);
  if (!parts) return null;
  const seriesTitle = parts[1].trim();
  let episodeTitle = parts[2].trim();
  let seasonNumber = null;
  let episodeNumber = null;
  let hasExplicitCoordinates = false;
  const labeled = episodeTitle.match(
    /^(?:(\d{1,3}|[ivxlcdm]+)\s*\.?\s*(?:évad|evad|season)\s*)?(\d{1,4})\s*\.?\s*(?:rész|resz|epizód|epizod|episode)\s*[:–—-]?\s*(.*)$/iu
  );
  const standard = episodeTitle.match(/^S(\d{1,3})\s*E(\d{1,4})\s*[:–—-]?\s*(.*)$/iu);
  const compact = episodeTitle.match(/^(\d{1,3})x(\d{1,4})\s*[:–—-]?\s*(.*)$/iu);
  const chapter = episodeTitle.match(
    /^(\d{1,4})\s*\.?\s*(?:fejezet|chapter)\s*[:–—-]?\s*(.*)$/iu
  );
  if (labeled || standard || compact) {
    const match = labeled || standard || compact;
    seasonNumber = labeled
      ? parseSeasonNumber(labeled[1] || "")
      : Number(standard ? standard[1] : compact[1]);
    episodeNumber = Number(labeled
      ? labeled[2] : standard ? standard[2] : compact[2]);
    episodeTitle = match[3].trim();
    hasExplicitCoordinates = true;
  } else if (chapter) {
    seasonNumber = 1;
    episodeNumber = Number(chapter[1]);
    episodeTitle = chapter[2].trim();
    hasExplicitCoordinates = true;
  }
  if (!seriesTitle || !episodeTitle || episodeTitle.length > 250 ||
      (hasExplicitCoordinates &&
        (!Number.isSafeInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 1000 ||
         !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10000))) {
    return null;
  }
  return { seriesTitle, episodeTitle, seasonNumber, episodeNumber, hasExplicitCoordinates };
}

function normalizedCatalogTitle(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("hu-HU").replace(/[^a-z0-9]/g, "");
}

function isCatalogSeriesTitlePrefix(sourceTitle, targetTitle) {
  const normalizeWords = (value) => value.normalize("NFD")
    .replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("hu")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/^(?:a|az|the|an)\s+/u, "");
  const source = normalizeWords(sourceTitle);
  const target = normalizeWords(targetTitle);
  if (source && source === target) return true;
  return target.split(" ").length >= 2 && source.startsWith(`${target} `);
}

function mergeCatalogSeasons(existingSeasons, importedEpisodes) {
  const seasons = new Map();
  for (const season of existingSeasons || []) {
    seasons.set(Number(season.seasonNumber), {
      ...season,
      episodes: new Map((season.episodes || []).map((episode) => [
        Number(episode.episodeNumber), { ...episode }
      ]))
    });
  }
  for (const episode of importedEpisodes) {
    if (!seasons.has(episode.seasonNumber)) {
      seasons.set(episode.seasonNumber, {
        name: episode.seasonNumber === 0 ? "Különkiadások" : `${episode.seasonNumber}. évad`,
        seasonNumber: episode.seasonNumber,
        episodeCount: 0,
        airDate: "",
        posterPath: "",
        episodes: new Map()
      });
    }
    const season = seasons.get(episode.seasonNumber);
    if (!season.episodes.has(episode.episodeNumber)) {
      season.episodes.set(episode.episodeNumber, {
        episodeNumber: episode.episodeNumber,
        name: episode.episodeTitle
      });
    }
    season.episodeCount = Math.max(Number(season.episodeCount) || 0, season.episodes.size);
  }
  return [...seasons.values()]
    .sort((left, right) => left.seasonNumber - right.seasonNumber)
    .map((season) => ({
      ...season,
      episodes: [...season.episodes.values()].sort((left, right) => left.episodeNumber - right.episodeNumber)
    }));
}

async function saveVideaCatalogTitle(group, matchingRows, adminId) {
  if (matchingRows.length > 1) {
    const error = new Error(`A(z) „${group.title}” cím több adatlaphoz is illeszkedik; előbb rendezd az admin katalógusban.`);
    error.code = "ambiguous_videa_title";
    throw error;
  }
  const importedEpisodes = group.videos
    .filter((video) => video.seasonNumber !== undefined)
    .map((video) => video);
  if (matchingRows.length === 1) {
    const row = matchingRows[0];
    const record = JSON.parse(row.record_json);
    if (group.mediaType === "tv") {
      record.seasons = mergeCatalogSeasons(record.seasons, importedEpisodes);
      const normalized = normalizeCatalogRecord(record, group.mediaType, Number(row.tmdb_id));
      await db.run(
        "UPDATE catalog_titles SET record_json = ? WHERE media_type = ? AND tmdb_id = ?",
        [JSON.stringify(normalized), group.mediaType, Number(row.tmdb_id)]
      );
      return normalized;
    }
    return record;
  }

  const record = normalizeCatalogRecord({
    title: group.title,
    isCustom: true,
    genres: [],
    rating: "—",
    seasons: group.mediaType === "tv" ? mergeCatalogSeasons([], importedEpisodes) : []
  }, group.mediaType, 8_000_000_000_000_000 + crypto.randomBytes(6).readUIntBE(0, 6));
  for (let attempt = 0; attempt < 5; attempt++) {
    const tmdbId = attempt === 0
      ? record.tmdbId
      : 8_000_000_000_000_000 + crypto.randomBytes(6).readUIntBE(0, 6);
    if (attempt > 0) {
      record.tmdbId = tmdbId;
      record.key = `${group.mediaType}:${tmdbId}`;
    }
    try {
      await db.run(`
        INSERT INTO catalog_titles (media_type, tmdb_id, title, record_json, added_at, added_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [group.mediaType, tmdbId, record.title, JSON.stringify(record), new Date().toISOString(), adminId]);
      return record;
    } catch (error) {
      if (error.code !== "SQLITE_CONSTRAINT_PRIMARYKEY" &&
          error.code !== "SQLITE_CONSTRAINT_UNIQUE" &&
          error.code !== "ER_DUP_ENTRY") throw error;
    }
  }
  const error = new Error(`A(z) „${group.title}” saját adatlapját nem sikerült létrehozni.`);
  error.code = "custom_catalog_id_unavailable";
  throw error;
}

async function importVideaChannel(channelUrl, adminId, startPage, requestId) {
  const videos = new Map();
  let page = startPage;
  let pagesRead = 0;
  let hasNextPage = true;
  let truncated = false;
  let channelName = "";
  while (hasNextPage && pagesRead < VIDEA_CHANNEL_MAX_PAGES && videos.size < VIDEA_CHANNEL_MAX_VIDEOS) {
    const currentPage = page;
    const html = await fetchVideaChannelPage(channelUrl, currentPage);
    if (!html) break;
    const parsed = extractVideaChannelPage(html, channelUrl, currentPage);
    channelName = channelName || parsed.channelName;
    pagesRead++;
    for (const video of parsed.videos) {
      if (!videos.has(video.url)) videos.set(video.url, video);
      if (videos.size >= VIDEA_CHANNEL_MAX_VIDEOS) break;
    }
    hasNextPage = parsed.nextPage !== null;
    page = parsed.nextPage || page + 1;
    logServerEvent("info", "videa_import_page", {
      requestId,
      channel: new URL(channelUrl).pathname,
      page: currentPage,
      videosOnPage: parsed.videos.length,
      videosCollected: videos.size,
      nextPage: parsed.nextPage
    });
  }
  if (hasNextPage && (pagesRead >= VIDEA_CHANNEL_MAX_PAGES || videos.size >= VIDEA_CHANNEL_MAX_VIDEOS)) {
    truncated = true;
  }
  if (!pagesRead || !videos.size) {
    const error = new Error("A megadott nyilvános Videa-csatornán nem található importálható videó.");
    error.code = "videa_upstream";
    throw error;
  }

  const groups = new Map();
  const errors = [];
  let failed = 0;
  for (const video of videos.values()) {
    const parsedTitle = parseVideaTitle(video.title, channelName);
    if (!parsedTitle) {
      failed++;
      if (errors.length < 30) errors.push(`Nem sikerült felismerni a címet vagy az epizódszámot: ${video.title || video.url}`);
      continue;
    }
    if (!video.playerUrl) {
      failed++;
      if (errors.length < 30) errors.push(`Nem található beágyazható Videa-lejátszó: ${video.url}`);
      continue;
    }
    const groupKey = `${parsedTitle.mediaType}:${normalizedCatalogTitle(parsedTitle.title)}`;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, { ...parsedTitle, videos: [] });
    }
    groups.get(groupKey).videos.push({
      ...parsedTitle,
      url: video.playerUrl,
      videoPageUrl: video.url
    });
  }

  const catalogRows = await db.all(
    "SELECT media_type, tmdb_id, title, record_json FROM catalog_titles"
  );
  const catalogByTitle = new Map();
  for (const row of catalogRows) {
    const key = `${row.media_type}:${normalizedCatalogTitle(row.title)}`;
    if (!catalogByTitle.has(key)) catalogByTitle.set(key, []);
    catalogByTitle.get(key).push(row);
  }

  let imported = 0;
  let duplicates = 0;
  let titlesCreated = 0;
  for (const [key, group] of groups) {
    const matchingRows = catalogByTitle.get(key) || [];
    let title;
    try {
      title = await saveVideaCatalogTitle(group, matchingRows, adminId);
    } catch (error) {
      if (!["ambiguous_videa_title", "custom_catalog_id_unavailable"].includes(error.code)) throw error;
      failed += group.videos.length;
      if (errors.length < 30) errors.push(error.message);
      continue;
    }
    if (!matchingRows.length) {
      titlesCreated++;
      catalogByTitle.set(key, [{
        media_type: group.mediaType,
        tmdb_id: title.tmdbId,
        title: title.title,
        record_json: JSON.stringify(title)
      }]);
    } else if (group.mediaType === "tv") {
      matchingRows[0].record_json = JSON.stringify(title);
    }

    for (const video of group.videos) {
      const seasonNumber = group.mediaType === "tv" ? video.seasonNumber : null;
      const episodeNumber = group.mediaType === "tv" ? video.episodeNumber : null;
      const source = parseVideoSource(video.url);
      if (!source || source.playerType !== "iframe") {
        failed++;
        if (errors.length < 30) errors.push(`Érvénytelen Videa-lejátszólink: ${video.videoPageUrl}`);
        continue;
      }
      const urlHash = crypto.createHash("sha256")
        .update(group.mediaType === "tv"
          ? `${source.url}\0${seasonNumber}\0${episodeNumber}`
          : source.url)
        .digest("hex");
      try {
        await db.run(`
          INSERT INTO media_links
            (media_type, tmdb_id, season_number, episode_number, title, label, url, player_type, adblock_mode, url_hash, created_at, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
          group.mediaType, title.tmdbId, seasonNumber, episodeNumber, title.title, "Videa",
          source.url, source.playerType, "on", urlHash, new Date().toISOString(), adminId
        ]);
        imported++;
      } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "ER_DUP_ENTRY") {
          duplicates++;
          continue;
        }
        throw error;
      }
    }
  }

  return {
    videosFound: videos.size,
    pagesRead,
    titlesCreated,
    imported,
    duplicates,
    failed,
    truncated,
    nextPage: truncated ? page : null,
    errors
  };
}

function isSameOriginSource(request, sourceUrl) {
  const sourceOrigin = new URL(sourceUrl).origin;
  const originHeader = request.get("Origin");
  if (originHeader && originHeader !== "null") {
    return URL.canParse(originHeader) && new URL(originHeader).origin === sourceOrigin;
  }
  return request.protocol === "https:" && sourceOrigin === `https://${request.get("host")}`;
}

async function passwordHash(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = await scrypt(password, salt, 64);
  return { salt, hash: hash.toString("hex") };
}

async function verifyPassword(password, salt, expectedHash) {
  const expected = Buffer.from(expectedHash, "hex");
  const actual = await scrypt(password, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

app.get("/api/home", async (request, response, next) => {
  try {
    const [trendingData, movieData, seriesData] = await Promise.all([
      requestTmdb("trending/all/week"),
      requestTmdb("discover/movie", { sort_by: "popularity.desc", include_adult: "false" }),
      requestTmdb("discover/tv", { sort_by: "popularity.desc", include_adult: "false" })
    ]);
    response.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    response.json({
      trending: normalizeResults(trendingData.results),
      movies: normalizeResults(movieData.results, "movie"),
      series: normalizeResults(seriesData.results, "tv"),
      moviePage: movieData.page,
      movieTotalPages: Math.min(movieData.total_pages || 1, 500),
      movieTotalResults: movieData.total_results || 0,
      seriesPage: seriesData.page,
      seriesTotalPages: Math.min(seriesData.total_pages || 1, 500),
      seriesTotalResults: seriesData.total_results || 0
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/catalog/added", async (request, response, next) => {
  try {
    const rows = await db.all("SELECT record_json FROM catalog_titles ORDER BY added_at DESC");
    response.json({ titles: rows.map((row) => JSON.parse(row.record_json)) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/catalog", async (request, response, next) => {
  const type = request.query.type;
  const page = request.query.page === undefined ? 1 : Number(request.query.page);
  if (!["movie", "tv"].includes(type) || !Number.isInteger(page) || page < 1 || page > 500) {
    return response.status(400).json({
      code: "invalid_catalog_page",
      message: "Érvénytelen katalógus vagy oldalszám."
    });
  }

  try {
    const data = await requestTmdb(type === "movie" ? "discover/movie" : "discover/tv", {
      sort_by: "popularity.desc",
      include_adult: "false",
      page
    });
    response.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    response.json({
      results: normalizeResults(data.results, type),
      page: data.page,
      totalPages: Math.min(data.total_pages || 1, 500),
      totalResults: data.total_results || 0
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/providers", async (request, response, next) => {
  const requestedType = request.query.type;
  const types = requestedType === "movie" || requestedType === "tv"
    ? [requestedType] : ["movie", "tv"];
  try {
    const payloads = await Promise.all(types.map((type) =>
      requestTmdb(`watch/providers/${type}`, { watch_region: WATCH_REGION })));
    const merged = new Map();
    payloads.forEach((payload) => {
      for (const provider of normalizeProviderList(payload, WATCH_REGION)) {
        const existing = merged.get(provider.id);
        if (existing) {
          existing.priority = Math.min(existing.priority, provider.priority);
          if (!existing.logoPath) existing.logoPath = provider.logoPath;
        } else {
          merged.set(provider.id, provider);
        }
      }
    });
    const providers = [...merged.values()]
      .sort((left, right) => left.priority - right.priority || left.name.localeCompare(right.name, "hu"))
      .slice(0, 60);
    response.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
    response.json({ region: WATCH_REGION, providers });
  } catch (error) {
    next(error);
  }
});

app.get("/api/providers/:providerId/titles", async (request, response, next) => {
  const providerId = Number(request.params.providerId);
  const page = request.query.page === undefined ? 1 : Number(request.query.page);
  const requestedType = request.query.type;
  const type = requestedType === "movie" || requestedType === "tv" ? requestedType : "all";
  if (!Number.isSafeInteger(providerId) || providerId < 1 || providerId > 1_000_000 ||
      !Number.isInteger(page) || page < 1 || page > 500) {
    return response.status(400).json({
      code: "invalid_provider_query",
      message: "Érvénytelen szolgáltató vagy oldalszám."
    });
  }

  try {
    const parameters = {
      with_watch_providers: String(providerId),
      watch_region: WATCH_REGION,
      sort_by: "popularity.desc",
      include_adult: "false",
      page
    };
    const types = type === "all" ? ["movie", "tv"] : [type];
    const payloads = await Promise.all(types.map((itemType) =>
      requestTmdb(itemType === "movie" ? "discover/movie" : "discover/tv", parameters)));
    let results = [];
    if (type === "all") {
      const movieResults = normalizeResults(payloads[0]?.results, "movie");
      const tvResults = normalizeResults(payloads[1]?.results, "tv");
      const seen = new Set();
      const maxLength = Math.max(movieResults.length, tvResults.length);
      for (let index = 0; index < maxLength; index++) {
        for (const item of [movieResults[index], tvResults[index]]) {
          if (!item || seen.has(item.key)) continue;
          seen.add(item.key);
          results.push(item);
        }
      }
    } else {
      results = normalizeResults(payloads[0]?.results, type);
    }
    const totalPages = Math.min(
      Math.max(...payloads.map((payload) => Number(payload?.total_pages) || 1), 1), 500);
    const totalResults = payloads.reduce((sum, payload) => sum + (Number(payload?.total_results) || 0), 0);
    response.set("Cache-Control", "public, max-age=300, stale-while-revalidate=1800");
    response.json({
      providerId,
      region: WATCH_REGION,
      type,
      results,
      page,
      totalPages,
      totalResults
    });
  } catch (error) {
    next(error);
  }
});

async function searchCatalog(request, response, next) {
  const query = typeof request.query.query === "string" ? request.query.query.trim() : "";
  const page = request.query.page === undefined ? 1 : Number(request.query.page);
  if (!query || query.length > 80 || !Number.isInteger(page) || page < 1 || page > 500) {
    return response.status(400).json({
      code: "invalid_query",
      message: "Adj meg egy legfeljebb 80 karakteres keresőkifejezést és érvényes oldalszámot."
    });
  }

  try {
    const searchData = await requestTmdb("search/multi", { query, include_adult: "false", page });
    response.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    response.json({
      results: normalizeResults(searchData.results),
      page: searchData.page,
      totalPages: Math.min(searchData.total_pages || 1, 500),
      totalResults: searchData.total_results || 0
    });
  } catch (error) {
    next(error);
  }
}

app.get("/api/search", searchCatalog);

function normalizeWatchProviders(providersPayload) {
  const results = providersPayload?.["watch/providers"]?.results ?? providersPayload?.results;
  if (!results || typeof results !== "object") return null;
  const region = results[WATCH_REGION] ? WATCH_REGION
    : results.HU ? "HU"
      : results.US ? "US"
        : Object.keys(results).find((code) => results[code] && typeof results[code] === "object");
  const entry = region ? results[region] : null;
  if (!entry || typeof entry !== "object") return null;
  const cleanList = (list) => (Array.isArray(list) ? list : [])
    .filter((provider) => provider && typeof provider.provider_name === "string" && provider.provider_name.trim())
    .slice(0, 8)
    .map((provider) => ({
      id: Number.isSafeInteger(Number(provider.provider_id)) ? Number(provider.provider_id) : null,
      name: provider.provider_name.trim(),
      logoPath: typeof provider.logo_path === "string" ? provider.logo_path : ""
    }));
  const groups = {
    flatrate: cleanList(entry.flatrate),
    free: cleanList(entry.free),
    ads: cleanList(entry.ads),
    rent: cleanList(entry.rent),
    buy: cleanList(entry.buy)
  };
  if (!Object.values(groups).some((list) => list.length)) return null;
  let link = "";
  if (typeof entry.link === "string") {
    try {
      const url = new URL(entry.link);
      if (url.protocol === "https:" && !url.username && !url.password &&
          (url.hostname === "themoviedb.org" || url.hostname.endsWith(".themoviedb.org"))) {
        link = url.href;
      }
    } catch {
      link = "";
    }
  }
  return { region, link, ...groups };
}

async function getTitleDetails(request, response, next) {
  const { mediaType } = request.params;
  const tmdbId = Number(request.params.tmdbId);
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({
      code: "invalid_title",
      message: "Érvénytelen film- vagy sorozatazonosító."
    });
  }

  try {
    const catalogTitle = await db.get(
      "SELECT record_json FROM catalog_titles WHERE media_type = ? AND tmdb_id = ?",
      [mediaType, tmdbId]
    );
    let catalogRecord = null;
    if (catalogTitle) {
      catalogRecord = JSON.parse(catalogTitle.record_json);
      if (catalogRecord.isCustom) {
        response.json({
          title: catalogRecord.title,
          backdropPath: catalogRecord.backdropPath || "",
          posterPath: catalogRecord.posterPath || "",
          overview: catalogRecord.description || "",
          rating: catalogRecord.rating || "—",
          releaseDate: catalogRecord.year ? `${catalogRecord.year}-01-01` : "",
          genres: catalogRecord.genres || [],
          runtime: 0,
          numberOfSeasons: catalogRecord.seasons?.length || 0,
          numberOfEpisodes: (catalogRecord.seasons || []).reduce((count, season) => count + season.episodeCount, 0),
          seasons: catalogRecord.seasons || [],
          officialTrailer: null,
          cast: [],
          crew: [],
          watchProviders: null,
          isCustom: true
        });
        return;
      }
    }
    const [details, videoData] = await Promise.all([
      requestTmdb(`${mediaType}/${tmdbId}`, { append_to_response: "credits,watch/providers" }),
      requestTmdb(`${mediaType}/${tmdbId}/videos`)
    ]);
    const creditSource = details.credits || {};
    const cast = (creditSource.cast || [])
      .filter((person) => typeof person?.name === "string" && person.name.trim())
      .slice(0, 12)
      .map((person) => ({
        name: person.name.trim(),
        character: typeof person.character === "string" ? person.character.trim() : "",
        profilePath: person.profile_path || ""
      }));
    const crewRoleLabels = {
      Director: "Rendező",
      Writer: "Író",
      Screenplay: "Forgatókönyv",
      Creator: "Alkotó",
      Showrunner: "Showrunner"
    };
    const crewMap = new Map();
    for (const person of creditSource.crew || []) {
      if (!person?.name || !crewRoleLabels[person.job]) continue;
      const key = `${person.name}|${person.job}`;
      if (!crewMap.has(key)) {
        crewMap.set(key, {
          name: person.name.trim(),
          role: crewRoleLabels[person.job],
          profilePath: person.profile_path || ""
        });
      }
    }
    for (const creator of details.created_by || []) {
      if (!creator?.name) continue;
      const key = `${creator.name}|Creator`;
      if (!crewMap.has(key)) {
        crewMap.set(key, {
          name: creator.name.trim(),
          role: crewRoleLabels.Creator,
          profilePath: creator.profile_path || ""
        });
      }
    }
    const crew = [...crewMap.values()].slice(0, 8);
    const trailer = (videoData.results || []).find((video) =>
      video.site === "YouTube" &&
      video.type === "Trailer" &&
      video.official === true &&
      typeof video.key === "string" &&
      /^[A-Za-z0-9_-]{6,20}$/.test(video.key)
    );
    let artwork = { posterPath: "", backdropPath: "" };
    if (!details.poster_path && !details.backdrop_path) {
      try {
        artwork = await requestArtwork(mediaType, tmdbId);
      } catch (error) {
        console.error("TMDB artwork lookup failed:", error.message);
      }
    }
    const tmdbSeasons = (details.seasons || []).map((season) => ({
      name: season.name || "",
      seasonNumber: season.season_number,
      episodeCount: season.episode_count || 0,
      airDate: season.air_date || "",
      posterPath: season.poster_path || "",
      episodes: []
    }));
    const catalogEpisodes = (catalogRecord?.seasons || []).flatMap((season) =>
      (season.episodes || []).map((episode) => ({
        ...episode,
        seasonNumber: season.seasonNumber
      })));
    const seasons = mergeCatalogSeasons(tmdbSeasons, catalogEpisodes);
    response.json({
      title: details.name || details.title || "",
      backdropPath: details.backdrop_path || artwork.backdropPath,
      posterPath: details.poster_path || artwork.posterPath,
      overview: details.overview || "",
      rating: Number.isFinite(Number(details.vote_average)) && Number(details.vote_average) > 0
        ? Number(details.vote_average).toFixed(1).replace(".", ",") : "—",
      releaseDate: details.release_date || details.first_air_date || "",
      genres: (details.genres || []).map((item) => item.name).filter(Boolean),
      runtime: details.runtime || details.episode_run_time?.[0] || 0,
      numberOfSeasons: Math.max(details.number_of_seasons || 0, seasons.filter((season) => season.seasonNumber > 0).length),
      numberOfEpisodes: Math.max(
        details.number_of_episodes || 0,
        seasons.reduce((count, season) => count + Math.max(season.episodeCount, season.episodes.length), 0)
      ),
      seasons,
      officialTrailer: trailer ? { key: trailer.key, name: trailer.name || "Hivatalos előzetes" } : null,
      cast,
      crew,
      watchProviders: normalizeWatchProviders(details["watch/providers"]),
      isCustom: false
    });
  } catch (error) {
    next(error);
  }
}

app.get("/api/details/:mediaType/:tmdbId", getTitleDetails);

async function getSeasonDetails(request, response, next) {
  const tmdbId = Number(request.params.tmdbId);
  const seasonNumber = Number(request.params.seasonNumber);
  if (!Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 1000) {
    return response.status(400).json({ code: "invalid_season", message: "Érvénytelen sorozat- vagy évadazonosító." });
  }

  try {
    const catalogTitle = await db.get(
      "SELECT record_json FROM catalog_titles WHERE media_type = 'tv' AND tmdb_id = ?",
      [tmdbId]
    );
    let catalogRecord = null;
    if (catalogTitle) {
      catalogRecord = JSON.parse(catalogTitle.record_json);
      if (catalogRecord.isCustom) {
        const customSeason = (catalogRecord.seasons || []).find((item) => item.seasonNumber === seasonNumber);
        if (!customSeason) {
          return response.status(404).json({
            code: "custom_season_not_found",
            message: "Ehhez a saját sorozatadatlaphoz még nincs megadva ez az évad."
          });
        }
        response.json({
          name: customSeason.name || `${seasonNumber}. évad`,
          seasonNumber,
          episodes: customSeason.episodes || []
        });
        return;
      }
    }
    const season = await requestTmdb(`tv/${tmdbId}/season/${seasonNumber}`);
    const importedSeason = (catalogRecord?.seasons || []).find((item) => item.seasonNumber === seasonNumber);
    const mergedSeason = mergeCatalogSeasons([{
      name: season.name || "",
      seasonNumber: season.season_number ?? seasonNumber,
      episodeCount: season.episodes?.length || 0,
      episodes: (season.episodes || []).map((episode) => ({
        episodeNumber: episode.episode_number,
        name: episode.name || "",
        overview: episode.overview || "",
        airDate: episode.air_date || "",
        runtime: episode.runtime || 0,
        stillPath: episode.still_path || ""
      }))
    }], (importedSeason?.episodes || []).map((episode) => ({
      ...episode,
      seasonNumber
    })))[0];
    const originalNames = new Map((season.episodes || []).map((episode) => [
      Number(episode.episode_number),
      typeof episode.original_name === "string" ? episode.original_name : ""
    ]));
    response.json({
      name: season.name || "",
      seasonNumber: season.season_number ?? seasonNumber,
      episodes: mergedSeason.episodes.map((episode) => ({
        ...episode,
        originalName: originalNames.get(Number(episode.episodeNumber)) || ""
      }))
    });
  } catch (error) {
    next(error);
  }
}

app.get("/api/details/tv/:tmdbId/seasons/:seasonNumber", getSeasonDetails);
app.get("/api/artwork/:mediaType/:tmdbId", async (request, response, next) => {
  const { mediaType } = request.params;
  const tmdbId = Number(request.params.tmdbId);
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({ code: "invalid_title", message: "Érvénytelen film- vagy sorozatazonosító." });
  }
  try {
    const artwork = await requestArtwork(mediaType, tmdbId);
    response.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
    response.json(artwork);
  } catch (error) {
    next(error);
  }
});

app.get("/api/video-links/:mediaType/:tmdbId", (request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
}, requireAuth, async (request, response) => {
  const { mediaType } = request.params;
  const tmdbId = Number(request.params.tmdbId);
  const hasSeason = request.query.seasonNumber !== undefined;
  const hasEpisode = request.query.episodeNumber !== undefined;
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({ code: "invalid_title", message: "Érvénytelen film- vagy sorozatazonosító." });
  }
  if (hasSeason !== hasEpisode) {
    return response.status(400).json({ code: "invalid_episode", message: "Az évad és epizódszám együtt szükséges." });
  }
  let links;
  if (hasSeason) {
    const seasonNumber = Number(request.query.seasonNumber);
    const episodeNumber = Number(request.query.episodeNumber);
    if (mediaType !== "tv" || !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 ||
        !Number.isSafeInteger(episodeNumber) || episodeNumber < 1) {
      return response.status(400).json({ code: "invalid_episode", message: "Érvénytelen évad- vagy epizódszám." });
    }
    links = await db.all(`
      SELECT id, label, player_type, url, adblock_mode, season_number, episode_number
      FROM media_links
      WHERE media_type = ? AND tmdb_id = ? AND season_number = ? AND episode_number = ?
      ORDER BY id
    `, [mediaType, tmdbId, seasonNumber, episodeNumber]);
  } else if (request.query.scope === "title") {
    links = await db.all(`
      SELECT id, label, player_type, url, adblock_mode, season_number, episode_number
      FROM media_links
      WHERE media_type = ? AND tmdb_id = ? AND season_number IS NULL
      ORDER BY id
    `, [mediaType, tmdbId]);
  } else {
    links = await db.all(`
      SELECT id, label, player_type, url, adblock_mode, season_number, episode_number
      FROM media_links
      WHERE media_type = ? AND tmdb_id = ?
      ORDER BY id
    `, [mediaType, tmdbId]);
  }
  response.json({ links: links.map(normalizeMediaLinkAdblock) });
});

app.get("/api/auth/me", (request, response) => {
  response.json({ user: request.user || null });
});

app.post("/api/auth/refresh", requireAuth, async (request, response) => {
  const token = readSessionToken(request);
  const maxAge = sessionMaxAge(request.user);
  const expiresAt = Date.now() + maxAge;
  await db.run(
    "UPDATE sessions SET expires_at = ? WHERE token_hash = ?",
    [expiresAt, request.sessionTokenHash]
  );
  response.cookie(request.sessionCookieName || SESSION_COOKIE, token, { ...cookieOptions(), maxAge });
  response.json({ user: request.user, expiresAt });
});

app.patch("/api/auth/me", requireAuth, async (request, response) => {
  const body = request.body || {};
  let displayName = typeof request.user.displayName === "string" ? request.user.displayName : "";
  let emailNotifications = request.user.emailNotifications !== false;
  if (Object.prototype.hasOwnProperty.call(body, "displayName")) {
    displayName = normalizeDisplayName(body.displayName);
    if (displayName === null) {
      return response.status(400).json({
        code: "invalid_display_name",
        message: "A megjelenített név 2–40 karakter legyen, vezérlőkarakterek nélkül."
      });
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "emailNotifications")) {
    if (typeof body.emailNotifications !== "boolean") {
      return response.status(400).json({
        code: "invalid_email_notifications",
        message: "Az e-mail értesítés beállítása igaz vagy hamis érték legyen."
      });
    }
    emailNotifications = body.emailNotifications;
  }
  await db.run(
    "UPDATE users SET display_name = ?, email_notifications = ? WHERE id = ?",
    [displayName, emailNotifications ? 1 : 0, request.user.id]
  );
  const updatedUser = { ...request.user, displayName, emailNotifications };
  request.user = updatedUser;
  response.json({ user: updatedUser });
});

app.post("/api/auth/change-password", requireAuth, authRateLimit, async (request, response, next) => {
  const currentPassword = typeof request.body?.currentPassword === "string" ? request.body.currentPassword : "";
  const newPassword = typeof request.body?.newPassword === "string" ? request.body.newPassword : "";
  if (!currentPassword) {
    return response.status(400).json({ code: "invalid_current_password", message: "Add meg a jelenlegi jelszavadat." });
  }
  if (newPassword.length < 12 || newPassword.length > 128) {
    return response.status(400).json({ code: "invalid_password", message: "Az új jelszó 12–128 karakter hosszú legyen." });
  }
  try {
    const user = await db.get(
      "SELECT email, display_name, password_salt, password_hash FROM users WHERE id = ?",
      [request.user.id]
    );
    if (!user || !(await verifyPassword(currentPassword, user.password_salt, user.password_hash))) {
      return response.status(401).json({ code: "invalid_current_password", message: "A jelenlegi jelszó nem megfelelő." });
    }
    if (await verifyPassword(newPassword, user.password_salt, user.password_hash)) {
      return response.status(400).json({ code: "password_unchanged", message: "Az új jelszó ne egyezzen meg a jelenlegivel." });
    }
    const { salt, hash } = await passwordHash(newPassword);
    await db.transaction(async (transaction) => {
      await transaction.run(
        "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
        [salt, hash, request.user.id]
      );
      await transaction.run(
        "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
        [request.user.id, request.sessionTokenHash]
      );
      await transaction.run("DELETE FROM password_resets WHERE user_id = ?", [request.user.id]);
    });
    const notice = buildPasswordChangedEmail({ origin: requestOrigin(request) });
    void sendMoviexEmail({ to: user.email, ...notice, kind: "password_changed", userId: request.user.id });
    response.json({ ok: true, message: "A jelszavad frissült, a többi munkamenet lezárult." });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/sessions", requireAuth, async (request, response) => {
  const row = await db.get(
    "SELECT COUNT(*) AS count FROM sessions WHERE user_id = ? AND expires_at > ?",
    [request.user.id, Date.now()]
  );
  response.json({ activeSessions: Number(row?.count || 0) });
});

app.delete("/api/auth/sessions", requireAuth, async (request, response) => {
  const result = await db.run(
    "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
    [request.user.id, request.sessionTokenHash]
  );
  response.json({ ok: true, revoked: Number(result.changes) || 0 });
});

app.get("/api/public-config", (request, response) => {
  response.json({
    publicBaseUrl: PUBLIC_BASE_URL,
    siteEffects: SITE_EFFECTS,
    turnstile: {
      required: TURNSTILE_REQUIRED,
      enabled: Boolean(TURNSTILE_SITE_KEY && TURNSTILE_SECRET_KEY),
      siteKey: TURNSTILE_SITE_KEY
    }
  });
});

app.get("/api/admin/site-effects", requireAdmin, (request, response) => {
  response.json({ siteEffects: SITE_EFFECTS });
});

app.put("/api/admin/site-effects", requireAdmin, async (request, response, next) => {
  try {
    const siteEffects = normalizeSiteEffects(request.body);
    saveSiteEffects(siteEffects);
    SITE_EFFECTS = siteEffects;
    await recordAdminAudit(request.user, "site_effects.update", "", `${siteEffects.effect}, ${siteEffects.enabled ? "bekapcsolva" : "kikapcsolva"}`);
    response.json({ ok: true, siteEffects });
  } catch (error) {
    next(error);
  }
});

app.get("/api/health", (request, response) => {
  response.set("Cache-Control", "no-store");
  response.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    tmdbConfigured: Boolean(TMDB_ACCESS_TOKEN),
    database: (process.env.DB_DRIVER || "sqlite").toLowerCase() === "mysql" ? "mysql" : "sqlite"
  });
});

app.get("/api/admin/overview", requireAdmin, async (request, response, next) => {
  try {
    const [catalog, links, requests, pendingRequests, reviews, sharedLists] = await Promise.all([
      db.get("SELECT COUNT(*) AS count FROM catalog_titles"),
      db.get("SELECT COUNT(*) AS count FROM media_links"),
      db.get("SELECT COUNT(*) AS count FROM media_requests"),
      db.get("SELECT COUNT(*) AS count FROM media_requests WHERE status = 'pending'"),
      db.get("SELECT COUNT(*) AS count FROM reviews"),
      db.get("SELECT COUNT(*) AS count FROM shared_lists")
    ]);
    response.set("Cache-Control", "no-store");
    response.json({
      catalogTitles: Number(catalog.count || 0),
      mediaLinks: Number(links.count || 0),
      requests: Number(requests.count || 0),
      pendingRequests: Number(pendingRequests.count || 0),
      reviews: Number(reviews.count || 0),
      sharedLists: Number(sharedLists.count || 0)
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/diagnostics", requireAdmin, async (request, response, next) => {
  try {
    const [catalog, links, uploadedVideos, folderVideos, disabledPreferences] = await Promise.all([
      db.get("SELECT COUNT(*) AS count FROM catalog_titles"),
      db.get("SELECT COUNT(*) AS count FROM media_links"),
      db.get("SELECT COUNT(*) AS count FROM uploaded_videos"),
      db.get("SELECT COUNT(*) AS count FROM folder_videos"),
      db.get("SELECT COUNT(*) AS count FROM screen_share_preferences WHERE enabled = 0")
    ]);
    const shareStats = typeof screenShareRouter.getStats === "function"
      ? screenShareRouter.getStats() : { active: 0, pending: 0, connected: 0, calls: 0 };
    const backupStatus = mysqlBackup.getStatus();
    const backupCount = db.driver === "mysql"
      ? await mysqlBackup.listBackups().then((items) => items.length).catch(() => null)
      : 0;
    const memory = process.memoryUsage();
    response.set("Cache-Control", "no-store");
    response.json({
      tmdbConfigured: Boolean(TMDB_ACCESS_TOKEN),
      watchRegion: WATCH_REGION,
      database: db.driver,
      catalogTitles: Number(catalog.count || 0),
      mediaLinks: Number(links.count || 0),
      uploadedVideos: Number(uploadedVideos.count || 0),
      folderVideos: Number(folderVideos.count || 0),
      screenShare: {
        active: Number(shareStats.active || 0),
        pending: Number(shareStats.pending || 0),
        connected: Number(shareStats.connected || 0),
        calls: Number(shareStats.calls || 0),
        disabledUsers: Number(disabledPreferences.count || 0)
      },
      mysqlBackup: {
        available: db.driver === "mysql",
        enabled: backupStatus.enabled,
        running: backupStatus.running,
        restoring: backupStatus.restoring,
        backupCount,
        lastBackupAt: backupStatus.lastBackup?.createdAt || null,
        lastBackupName: backupStatus.lastBackup?.name || null,
        lastBackupSizeBytes: backupStatus.lastBackup?.sizeBytes || null,
        lastError: backupStatus.lastError || "",
        nextRunAt: backupStatus.nextRunAt || null
      },
      server: {
        nodeVersion: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed
      },
      generatedAt: new Date().toISOString()
    });
  } catch (error) {
    next(error);
  }
});

function mysqlBackupRequired(response) {
  return response.status(409).json({
    code: "mysql_required",
    message: "A mentés csak MySQL adatbázis használatakor érhető el."
  });
}

app.get("/api/admin/mysql-backups", requireAdmin, async (request, response, next) => {
  try {
    if (db.driver !== "mysql") return mysqlBackupRequired(response);
    const [backups, status] = await Promise.all([mysqlBackup.listBackups(), Promise.resolve(mysqlBackup.getStatus())]);
    const summary = {
      count: backups.length,
      totalBytes: backups.reduce((sum, backup) => sum + backup.sizeBytes, 0),
      newestAt: backups[0]?.createdAt || null,
      oldestAt: backups.length ? backups[backups.length - 1].createdAt : null
    };
    response.set("Cache-Control", "no-store");
    response.json({ backups, status, summary });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/admin/mysql-backups/settings", requireAdmin, async (request, response, next) => {
  try {
    if (db.driver !== "mysql") return mysqlBackupRequired(response);
    const intervalSeconds = Number(request.body?.intervalSeconds);
    const retention = Number(request.body?.retention);
    const enabled = request.body?.enabled;
    if (typeof enabled !== "boolean" || !Number.isInteger(intervalSeconds) ||
        intervalSeconds < 60 || intervalSeconds > 86400 ||
        !Number.isInteger(retention) || retention < 1 || retention > 100) {
      return response.status(400).json({ code: "invalid_backup_settings", message: "Érvénytelen mentési beállítás." });
    }
    const status = await mysqlBackup.updateSettings({
      enabled,
      intervalMs: intervalSeconds * 1000,
      retention
    });
    await recordAdminAudit(request.user, "mysql_backup.settings", "", `Mentés: ${enabled ? "be" : "ki"}, ${intervalSeconds} mp, ${retention} példány`);
    response.json({ status });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/mysql-backups", requireAdmin, async (request, response, next) => {
  try {
    if (db.driver !== "mysql") return mysqlBackupRequired(response);
    if (mysqlBackup.isRunning()) {
      return response.status(409).json({
        code: "backup_in_progress",
        message: "Már fut egy mentés, kérlek várj a befejezéséig."
      });
    }
    const backup = await mysqlBackup.createBackup();
    await recordAdminAudit(request.user, "mysql_backup.create", backup.name, `${backup.sizeBytes} bájt`);
    response.status(201).json({ backup });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/mysql-backups/restore", requireAdmin, async (request, response, next) => {
  try {
    if (db.driver !== "mysql") return mysqlBackupRequired(response);
    const name = String(request.body?.name || "");
    if (request.body?.confirm !== "VISSZAÁLLÍTÁS") {
      return response.status(400).json({ code: "restore_confirmation_required", message: "A visszaállítást külön kell megerősíteni." });
    }
    await mysqlBackup.restoreBackup(name);
    await recordAdminAudit(request.user, "mysql_backup.restore", name, "MySQL adatbázis visszaállítva");
    response.json({ ok: true, name });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/mysql-backups/verify", requireAdmin, async (request, response, next) => {
  try {
    if (db.driver !== "mysql") return mysqlBackupRequired(response);
    const name = String(request.body?.name || "");
    const result = await mysqlBackup.verifyBackup(name);
    await recordAdminAudit(
      request.user,
      "mysql_backup.verify",
      result.name,
      result.valid ? "Ellenőrzés sikeres" : "Ellenőrzés hibát talált"
    );
    response.json({ result });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/admin/mysql-backups/:name", requireAdmin, async (request, response, next) => {
  try {
    if (db.driver !== "mysql") return mysqlBackupRequired(response);
    const name = String(request.params.name || "");
    await mysqlBackup.deleteBackup(name);
    await recordAdminAudit(request.user, "mysql_backup.delete", name, "Mentési fájl törölve");
    response.json({ ok: true, name });
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/mysql-backups/:name/download", requireAdmin, async (request, response, next) => {
  try {
    if (db.driver !== "mysql") return mysqlBackupRequired(response);
    const name = String(request.params.name || "");
    const backup = await mysqlBackup.getBackup(name);
    await recordAdminAudit(request.user, "mysql_backup.download", backup.name, `${backup.sizeBytes} bájt letöltve`);
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    response.set("Content-Type", "application/sql; charset=utf-8");
    response.set("Content-Length", String(backup.sizeBytes));
    response.set("Content-Disposition", `attachment; filename="${backup.name}"`);
    const stream = fs.createReadStream(backup.path);
    stream.on("error", (error) => {
      if (!response.headersSent) next(error);
      else response.destroy(error);
    });
    stream.pipe(response);
  } catch (error) {
    next(error);
  }
});

app.get("/api/public-maintenance", (request, response) => {
  response.json({ active: MAINTENANCE_ACTIVE, message: MAINTENANCE_MESSAGE });
});

app.get("/api/public-announcements", (request, response) => {
  const announcements = PUBLIC_ANNOUNCEMENTS
    .filter((item) => item && Number.isSafeInteger(Number(item.id)) && typeof item.title === "string" && typeof item.message === "string")
    .map((item) => ({
      id: Number(item.id),
      title: item.title,
      message: item.message,
      kind: ["info", "success", "warning", "critical"].includes(item.kind) ? item.kind : "info",
      linkUrl: typeof item.linkUrl === "string" ? item.linkUrl : "",
      linkLabel: typeof item.linkLabel === "string" ? item.linkLabel : "",
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : String(item.id)
    }));
  response.json({ announcements });
});

async function verifyTurnstile(token, request) {
  if (!TURNSTILE_REQUIRED) return;
  if (!TURNSTILE_SECRET_KEY) throw Object.assign(new Error("A CAPTCHA ellenőrzés nincs konfigurálva."), { status: 503 });
  if (typeof token !== "string" || !token) throw Object.assign(new Error("Végezd el a biztonsági ellenőrzést."), { status: 400 });
  const params = new URLSearchParams({
    secret: TURNSTILE_SECRET_KEY,
    response: token
  });
  const ip = request.ip;
  if (ip) params.set("remoteip", ip);
  const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params
  });
  const data = await result.json();
  if (!result.ok || data.success !== true) {
    throw Object.assign(new Error("A biztonsági ellenőrzés nem sikerült."), { status: 400 });
  }
}

app.post("/api/support/chat", authRateLimit, async (request, response, next) => {
  const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
  if (!message) return response.status(400).json({ code: "invalid_message", message: "Írj be egy kérdést." });
  try {
    await verifyTurnstile(request.body?.turnstileToken, request);
  } catch (error) {
    return response.status(error.status || 400).json({ code: "turnstile_failed", message: error.message });
  }
  const normalized = message.toLowerCase();
  let answer;
  if (/jelsz|elfelejt/.test(normalized)) {
    answer = "A belépőablakban válaszd az „Elfelejtett jelszó” lehetőséget. Add meg az e-mailcímedet, majd a visszaállító linket az e-mailedben találod.";
  } else if (/tv|páros|pair/.test(normalized)) {
    answer = "TV-n nyisd meg a /tv oldalt, a megjelenő kódot pedig egy bejelentkezett MovieX-fiók TV összekapcsolása menüpontjában add meg.";
  } else if (/belép|bejelentkez|regisztr/.test(normalized)) {
    answer = "A profilmenüben a Belépés / regisztráció lehetőséggel használhatod a fiókot. A regisztrációhoz legalább 12 karakteres jelszó szükséges.";
  } else if (/android|apk|telefon|tv/.test(normalized)) {
    answer = "Az Android APK a GitHub Release oldaláról telepíthető. Android TV-n a /tv párosítási útvonal indulhat.";
  } else {
    answer = "Ezt a kérdést a helyi segéd nem tudta biztosan megválaszolni. Ellenőrizd a fiók-, párosítási vagy jelszóbeállításokat, vagy írd meg részletesebben a problémát.";
  }
  response.json({ answer });
});

app.post("/api/devices/pairing", pairingCreateRateLimit, async (request, response) => {
  const now = Date.now();
  const code = crypto.randomBytes(5).toString("hex").toUpperCase();
  const pollToken = crypto.randomBytes(32).toString("base64url");
  const deviceId = crypto.randomBytes(32).toString("hex");
  const expiresAt = now + 5 * 60 * 1000;
  await db.run("DELETE FROM device_pairings WHERE expires_at <= ?", [now]);
  await db.run(`
    INSERT INTO device_pairings (poll_token_hash, code_hash, created_at, expires_at, device_id, claimed_by)
    VALUES (?, ?, ?, ?, ?, NULL)
  `, [hashSessionToken(pollToken), hashSessionToken(code), now, expiresAt, deviceId]);
  response.status(201).json({ code, pollToken, deviceId, expiresAt });
});

app.get("/api/devices/pairing/status/:pollToken", pairingPollRateLimit, async (request, response) => {
  const pollToken = request.params.pollToken;
  if (!/^[A-Za-z0-9_-]{43}$/.test(pollToken)) {
    return response.status(400).json({ code: "invalid_pairing_token", message: "Érvénytelen TV-kapcsolati azonosító." });
  }
  const pollTokenHash = hashSessionToken(pollToken);
  const pairing = await db.get(
    "SELECT claimed_by, expires_at, device_id FROM device_pairings WHERE poll_token_hash = ?",
    [pollTokenHash]
  );
  if (!pairing || Number(pairing.expires_at) <= Date.now()) {
    if (pairing) await db.run("DELETE FROM device_pairings WHERE poll_token_hash = ?", [pollTokenHash]);
    return response.status(410).json({ code: "pairing_expired", message: "A TV-kapcsolási kód lejárt. Kérj új kódot a TV-n." });
  }
  if (!pairing.claimed_by) return response.json({ status: "pending" });

  const user = await db.get("SELECT id, email, role, display_name, created_at FROM users WHERE id = ?", [pairing.claimed_by]);
  if (!user) {
    await db.run("DELETE FROM device_pairings WHERE poll_token_hash = ?", [pollTokenHash]);
    return response.status(410).json({ code: "pairing_expired", message: "A fiók már nem érhető el. Kérj új kódot a TV-n." });
  }

  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(token);
  const deviceId = pairing.device_id || crypto.randomBytes(32).toString("hex");
  const maxAge = DEVICE_SESSION_MAX_AGE;
  const sessionExpiresAt = Date.now() + maxAge;
  const consumed = await db.transaction(async (transaction) => {
    const deleted = await transaction.run(
      "DELETE FROM device_pairings WHERE poll_token_hash = ? AND claimed_by = ? AND expires_at > ?",
      [pollTokenHash, user.id, Date.now()]
    );
    if (!deleted.changes) return false;
    await transaction.run("DELETE FROM sessions WHERE expires_at <= ?", [Date.now()]);
    await transaction.run(
      "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      [tokenHash, user.id, sessionExpiresAt, new Date().toISOString()]
    );
    await transaction.run(`
      INSERT INTO paired_devices (device_id, user_id, device_name, session_token_hash, last_seen, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [deviceId, user.id, "MovieX TV", tokenHash, Date.now(), new Date().toISOString()]);
    return true;
  });
  if (!consumed) {
    return response.status(410).json({ code: "pairing_expired", message: "A TV-kapcsolási kód már fel lett használva." });
  }
  response.cookie(TV_SESSION_COOKIE, token, { ...cookieOptions(), maxAge });
  response.json({ status: "paired", user: publicUser(user), deviceId });
});

app.post("/api/devices/pairing/claim", pairingClaimRateLimit, requireAuth, async (request, response) => {
  const code = typeof request.body?.code === "string"
    ? request.body.code.replace(/\s+/g, "").toUpperCase()
    : "";
  if (!/^[A-F0-9]{10}$/.test(code)) {
    return response.status(400).json({ code: "invalid_pairing_code", message: "Írd be a TV-n látható 10 karakteres kódot." });
  }
  const codeHash = hashSessionToken(code);
  const pairing = await db.get(
    "SELECT poll_token_hash, claimed_by, expires_at FROM device_pairings WHERE code_hash = ?",
    [codeHash]
  );
  if (!pairing || Number(pairing.expires_at) <= Date.now()) {
    if (pairing) await db.run("DELETE FROM device_pairings WHERE poll_token_hash = ?", [pairing.poll_token_hash]);
    return response.status(410).json({ code: "pairing_expired", message: "A TV-kapcsolási kód lejárt vagy érvénytelen. Kérj új kódot a TV-n." });
  }
  if (pairing.claimed_by) {
    return response.status(409).json({ code: "pairing_already_claimed", message: "Ezt a TV-kapcsolási kódot már felhasználták." });
  }
  const result = await db.run(
    "UPDATE device_pairings SET claimed_by = ? WHERE poll_token_hash = ? AND claimed_by IS NULL AND expires_at > ?",
    [request.user.id, pairing.poll_token_hash, Date.now()]
  );
  if (!result.changes) {
    return response.status(409).json({ code: "pairing_already_claimed", message: "Ezt a TV-kapcsolási kódot már felhasználták." });
  }
  response.json({ ok: true });
});

app.get("/api/devices", requireAuth, async (request, response) => {
  const devices = await db.all(`
    SELECT device_id AS id, device_name AS name, last_seen AS lastSeen, created_at AS createdAt
    FROM paired_devices WHERE user_id = ? ORDER BY created_at DESC
  `, [request.user.id]);
  response.json({
    devices: devices.map((device) => ({
      ...device,
      isOnline: Date.now() - Number(device.lastSeen) <= 30000
    }))
  });
});

app.get("/api/devices/current", requireAuth, async (request, response) => {
  const device = await db.get(`
    SELECT device_id AS id, device_name AS name
    FROM paired_devices
    WHERE user_id = ? AND session_token_hash = ?
  `, [request.user.id, request.sessionTokenHash]);
  if (!device) {
    return response.status(404).json({ code: "device_not_paired", message: "Ez az eszköz még nincs TV-ként összekapcsolva." });
  }
  await db.run("UPDATE paired_devices SET last_seen = ? WHERE device_id = ?", [Date.now(), device.id]);
  response.json({ device });
});

app.post("/api/devices/:id/poll", requireAuth, async (request, response) => {
  const deviceId = request.params.id;
  if (!/^[a-f0-9]{64}$/.test(deviceId)) {
    return response.status(400).json({ code: "invalid_device", message: "Érvénytelen eszközazonosító." });
  }
  const result = await db.transaction(async (transaction) => {
    const lock = db.driver === "mysql" ? " FOR UPDATE" : "";
    const device = await transaction.get(`
      SELECT device_id FROM paired_devices
      WHERE device_id = ? AND user_id = ? AND session_token_hash = ?${lock}
    `, [deviceId, request.user.id, request.sessionTokenHash]);
    if (!device) return { error: "device_session_mismatch" };
    const now = Date.now();
    await transaction.run("UPDATE paired_devices SET last_seen = ? WHERE device_id = ?", [now, deviceId]);
    await transaction.run("DELETE FROM device_commands WHERE device_id = ? AND expires_at <= ?", [deviceId, now]);
    const commands = await transaction.all(`
      SELECT id, command_json FROM device_commands
      WHERE device_id = ? AND expires_at > ?
      ORDER BY id LIMIT 50
    `, [deviceId, now]);
    if (commands.length) {
      const ids = commands.map((command) => Number(command.id));
      await transaction.run(
        `DELETE FROM device_commands WHERE device_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
        [deviceId, ...ids]
      );
    }
    return { commands: commands.map((command) => JSON.parse(command.command_json)) };
  });
  if (result.error) {
    return response.status(403).json({ code: result.error, message: "Ez az eszköz nincs ehhez a TV-munkamenethez kapcsolva." });
  }
  response.json({ commands: result.commands });
});

app.post("/api/devices/:id/commands", requireAuth, async (request, response) => {
  const deviceId = request.params.id;
  const command = request.body?.command;
  if (!/^[a-f0-9]{64}$/.test(deviceId) || !command || typeof command !== "object" || Array.isArray(command)) {
    return response.status(400).json({ code: "invalid_device_command", message: "Érvénytelen TV-parancs." });
  }
  let normalizedCommand;
  if (command.type === "open-title" || command.type === "play-episode") {
    const mediaType = command.mediaType;
    const tmdbId = Number(command.tmdbId);
    const positionSeconds = command.positionSeconds === undefined ? 0 : Number(command.positionSeconds);
    if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
        !Number.isSafeInteger(positionSeconds) || positionSeconds < 0 || positionSeconds > 86400 ||
        (command.type === "play-episode" && (mediaType !== "tv" ||
          !Number.isSafeInteger(Number(command.seasonNumber)) || Number(command.seasonNumber) < 0 ||
          !Number.isSafeInteger(Number(command.episodeNumber)) || Number(command.episodeNumber) < 1))) {
      return response.status(400).json({ code: "invalid_device_command", message: "A címhez vagy epizódhoz tartozó TV-parancs hibás." });
    }
    normalizedCommand = {
      type: command.type,
      mediaType,
      tmdbId,
      positionSeconds,
      ...(command.type === "play-episode"
        ? { seasonNumber: Number(command.seasonNumber), episodeNumber: Number(command.episodeNumber) }
        : {})
    };
  } else if ([
    "previous-episode", "next-episode", "toggle-playback",
    "seek-back", "seek-forward", "toggle-mute", "close-player"
  ].includes(command.type)) {
    normalizedCommand = { type: command.type };
  } else {
    return response.status(400).json({ code: "invalid_device_command", message: "Nem támogatott TV-parancs." });
  }

  const result = await db.transaction(async (transaction) => {
    const device = await transaction.get(
      "SELECT last_seen FROM paired_devices WHERE device_id = ? AND user_id = ?",
      [deviceId, request.user.id]
    );
    if (!device) return { error: "device_not_found" };
    if (Date.now() - Number(device.last_seen) > 30000) return { error: "device_offline" };
    const now = Date.now();
    await transaction.run("DELETE FROM device_commands WHERE device_id = ? AND expires_at <= ?", [deviceId, now]);
    await transaction.run(
      "INSERT INTO device_commands (device_id, command_json, created_at, expires_at) VALUES (?, ?, ?, ?)",
      [deviceId, JSON.stringify(normalizedCommand), now, now + 60000]
    );
    return {};
  });
  if (result.error === "device_not_found") {
    return response.status(404).json({ code: result.error, message: "A TV már nincs összekapcsolva." });
  }
  if (result.error === "device_offline") {
    return response.status(409).json({ code: result.error, message: "A TV jelenleg nem érhető el. Ellenőrizd, hogy be van-e kapcsolva." });
  }
  response.status(202).json({ ok: true });
});

app.delete("/api/devices/:id", requireAuth, async (request, response) => {
  const deviceId = request.params.id;
  if (!/^[a-f0-9]{64}$/.test(deviceId)) {
    return response.status(400).json({ code: "invalid_device", message: "Érvénytelen eszközazonosító." });
  }
  const result = await db.transaction(async (transaction) => {
    const device = await transaction.get(
      "SELECT session_token_hash FROM paired_devices WHERE device_id = ? AND user_id = ?",
      [deviceId, request.user.id]
    );
    if (!device) return false;
    await transaction.run("DELETE FROM sessions WHERE token_hash = ?", [device.session_token_hash]);
    await transaction.run("DELETE FROM paired_devices WHERE device_id = ?", [deviceId]);
    return true;
  });
  if (!result) return response.status(404).json({ code: "device_not_found", message: "A csatlakoztatott TV nem található." });
  response.json({ ok: true });
});

app.get("/api/watch-state", requireAuth, async (request, response) => {
  const [progressRows, watchedRows] = await Promise.all([
    db.all(`
      SELECT media_type, tmdb_id, title, season_number, episode_number,
        position_seconds, record_json, updated_at
      FROM watch_progress WHERE user_id = ? ORDER BY updated_at DESC
    `, [request.user.id]),
    db.all(`
      SELECT tmdb_id, season_number, episode_number
      FROM watched_episodes WHERE user_id = ? ORDER BY watched_at DESC
    `, [request.user.id])
  ]);
  response.json({
    progress: progressRows.map((row) => ({
      mediaType: row.media_type,
      tmdbId: Number(row.tmdb_id),
      title: row.title,
      seasonNumber: row.season_number === null ? null : Number(row.season_number),
      episodeNumber: row.episode_number === null ? null : Number(row.episode_number),
      positionSeconds: Number(row.position_seconds),
      record: JSON.parse(row.record_json),
      updatedAt: row.updated_at
    })),
    watchedEpisodes: watchedRows.map((row) => ({
      tmdbId: Number(row.tmdb_id),
      seasonNumber: Number(row.season_number),
      episodeNumber: Number(row.episode_number)
    }))
  });
});

app.post("/api/watch-progress", requireAuth, async (request, response) => {
  const body = request.body || {};
  const mediaType = body.mediaType;
  const tmdbId = Number(body.tmdbId);
  const seasonNumber = body.seasonNumber === null || body.seasonNumber === undefined
    ? null : Number(body.seasonNumber);
  const episodeNumber = body.episodeNumber === null || body.episodeNumber === undefined
    ? null : Number(body.episodeNumber);
  const positionSeconds = Number(body.positionSeconds);
  const record = body.record;
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      !Number.isSafeInteger(positionSeconds) || positionSeconds < 0 || positionSeconds > 604800 ||
      !record || typeof record.title !== "string" || !record.title.trim() || record.title.length > 300 ||
      (mediaType === "tv" && (!Number.isSafeInteger(seasonNumber) || seasonNumber < 0 ||
        !Number.isSafeInteger(episodeNumber) || episodeNumber < 1)) ||
      (mediaType === "movie" && (seasonNumber !== null || episodeNumber !== null))) {
    return response.status(400).json({ code: "invalid_watch_progress", message: "Érvénytelen megtekintési állapot." });
  }

  const normalizedRecord = normalizeCatalogRecord(record, mediaType, tmdbId);
  const updatedAt = new Date().toISOString();
  const upsert = db.driver === "mysql"
    ? `INSERT INTO watch_progress
         (user_id, media_type, tmdb_id, title, season_number, episode_number, position_seconds, record_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), season_number = VALUES(season_number),
         episode_number = VALUES(episode_number), position_seconds = VALUES(position_seconds),
         record_json = VALUES(record_json), updated_at = VALUES(updated_at)`
    : `INSERT INTO watch_progress
         (user_id, media_type, tmdb_id, title, season_number, episode_number, position_seconds, record_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, media_type, tmdb_id) DO UPDATE SET title = excluded.title,
         season_number = excluded.season_number, episode_number = excluded.episode_number,
         position_seconds = excluded.position_seconds, record_json = excluded.record_json,
         updated_at = excluded.updated_at`;
  await db.run(upsert, [
    request.user.id, mediaType, tmdbId, normalizedRecord.title, seasonNumber, episodeNumber,
    positionSeconds, JSON.stringify(normalizedRecord), updatedAt
  ]);
  response.json({ ok: true, updatedAt });
});

app.delete("/api/watch-progress", requireAuth, async (request, response) => {
  const result = await db.run("DELETE FROM watch_progress WHERE user_id = ?", [request.user.id]);
  response.json({ ok: true, removed: Number(result.changes) || 0 });
});

app.delete("/api/watch-progress/:mediaType/:tmdbId", requireAuth, async (request, response) => {
  const tmdbId = Number(request.params.tmdbId);
  if (!["movie", "tv"].includes(request.params.mediaType) ||
      !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({
      code: "invalid_watch_progress",
      message: "Érvénytelen megtekintési állapot."
    });
  }
  await db.run(
    "DELETE FROM watch_progress WHERE user_id = ? AND media_type = ? AND tmdb_id = ?",
    [request.user.id, request.params.mediaType, tmdbId]
  );
  response.json({ ok: true });
});

app.put("/api/watched-episodes/season", requireAuth, async (request, response) => {
  const body = request.body || {};
  const tmdbId = Number(body.tmdbId);
  const seasonNumber = Number(body.seasonNumber);
  const watched = body.watched;
  const episodes = [...new Set((Array.isArray(body.episodes) ? body.episodes : []).map(Number))];
  if (!Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 ||
      typeof watched !== "boolean" ||
      (watched && (!episodes.length || episodes.length > 500 ||
        episodes.some((episodeNumber) => !Number.isSafeInteger(episodeNumber) || episodeNumber < 1)))) {
    return response.status(400).json({
      code: "invalid_watched_season",
      message: "Érvénytelen évadjelölés."
    });
  }
  if (watched) {
    const watchedAt = new Date().toISOString();
    const upsert = db.driver === "mysql"
      ? `INSERT INTO watched_episodes (user_id, media_type, tmdb_id, season_number, episode_number, watched_at)
         VALUES (?, 'tv', ?, ?, ?, ?) ON DUPLICATE KEY UPDATE watched_at = VALUES(watched_at)`
      : `INSERT INTO watched_episodes (user_id, media_type, tmdb_id, season_number, episode_number, watched_at)
         VALUES (?, 'tv', ?, ?, ?, ?)
         ON CONFLICT(user_id, media_type, tmdb_id, season_number, episode_number)
         DO UPDATE SET watched_at = excluded.watched_at`;
    await db.transaction(async (transaction) => {
      for (const episodeNumber of episodes) {
        await transaction.run(upsert, [
          request.user.id, tmdbId, seasonNumber, episodeNumber, watchedAt
        ]);
      }
    });
  } else {
    await db.run(`
      DELETE FROM watched_episodes
      WHERE user_id = ? AND media_type = 'tv' AND tmdb_id = ? AND season_number = ?
    `, [request.user.id, tmdbId, seasonNumber]);
  }
  response.json({ watched, seasonNumber, episodeNumbers: watched ? episodes : [] });
});

app.put("/api/watched-episodes", requireAuth, async (request, response) => {
  const body = request.body || {};
  const tmdbId = Number(body.tmdbId);
  const seasonNumber = Number(body.seasonNumber);
  const episodeNumber = Number(body.episodeNumber);
  if (!Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 ||
      !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 ||
      typeof body.watched !== "boolean") {
    return response.status(400).json({ code: "invalid_watched_episode", message: "Érvénytelen epizódmegjelölés." });
  }
  if (body.watched) {
    const upsert = db.driver === "mysql"
      ? `INSERT INTO watched_episodes (user_id, media_type, tmdb_id, season_number, episode_number, watched_at)
         VALUES (?, 'tv', ?, ?, ?, ?) ON DUPLICATE KEY UPDATE watched_at = VALUES(watched_at)`
      : `INSERT INTO watched_episodes (user_id, media_type, tmdb_id, season_number, episode_number, watched_at)
         VALUES (?, 'tv', ?, ?, ?, ?)
         ON CONFLICT(user_id, media_type, tmdb_id, season_number, episode_number)
         DO UPDATE SET watched_at = excluded.watched_at`;
    await db.run(upsert, [
      request.user.id, tmdbId, seasonNumber, episodeNumber, new Date().toISOString()
    ]);
  } else {
    await db.run(`
      DELETE FROM watched_episodes
      WHERE user_id = ? AND media_type = 'tv' AND tmdb_id = ? AND season_number = ? AND episode_number = ?
    `, [request.user.id, tmdbId, seasonNumber, episodeNumber]);
  }
  response.json({ watched: body.watched });
});

app.post("/api/playbacks", requireAuth, async (request, response) => {
  const body = request.body || {};
  const mediaType = body.mediaType;
  const tmdbId = Number(body.tmdbId);
  const seasonNumber = body.seasonNumber === null || body.seasonNumber === undefined
    ? null : Number(body.seasonNumber);
  const episodeNumber = body.episodeNumber === null || body.episodeNumber === undefined
    ? null : Number(body.episodeNumber);
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      ((seasonNumber === null) !== (episodeNumber === null)) ||
      (seasonNumber !== null && (!Number.isSafeInteger(seasonNumber) || seasonNumber < 0 ||
        !Number.isSafeInteger(episodeNumber) || episodeNumber < 1)) ||
      (mediaType === "movie" && seasonNumber !== null)) {
    return response.status(400).json({ code: "invalid_playback", message: "Érvénytelen lejátszási adat." });
  }
  const playbackId = crypto.randomUUID();
  const now = Date.now();
  const started = await db.transaction(async (transaction) => {
    if (db.driver === "mysql") {
      await transaction.get("SELECT id FROM users WHERE id = ? FOR UPDATE", [request.user.id]);
    }
    await transaction.run("DELETE FROM active_playbacks WHERE last_seen <= ?", [now - PLAYBACK_LEASE_MS]);
    const { count } = await transaction.get(
      "SELECT COUNT(*) AS count FROM active_playbacks WHERE user_id = ?",
      [request.user.id]
    );
    if (Number(count) >= PLAYBACK_LIMIT) return false;
    await transaction.run(`
      INSERT INTO active_playbacks (playback_id, user_id, media_type, tmdb_id, last_seen)
      VALUES (?, ?, ?, ?, ?)
    `, [playbackId, request.user.id, mediaType, tmdbId, now]);
    return true;
  });
  if (!started) {
    return response.status(409).json({
      code: "playback_limit_reached",
      message: "A fiókban már három lejátszás aktív. Állíts le egy másik eszközön futó lejátszást, majd próbáld újra."
    });
  }
  response.status(201).json({ playbackId, limit: PLAYBACK_LIMIT });
});

app.patch("/api/playbacks/:playbackId", requireAuth, async (request, response) => {
  const playbackId = request.params.playbackId;
  if (!/^[0-9a-f-]{36}$/i.test(playbackId)) {
    return response.status(400).json({ code: "invalid_playback", message: "Érvénytelen lejátszási azonosító." });
  }
  const result = await db.run(
    "UPDATE active_playbacks SET last_seen = ? WHERE playback_id = ? AND user_id = ?",
    [Date.now(), playbackId, request.user.id]
  );
  if (!result.changes) {
    return response.status(404).json({ code: "playback_not_found", message: "A lejátszás lejárt. Indítsd újra." });
  }
  response.json({ ok: true });
});

app.delete("/api/playbacks/:playbackId", requireAuth, async (request, response) => {
  const playbackId = request.params.playbackId;
  if (!/^[0-9a-f-]{36}$/i.test(playbackId)) {
    return response.status(400).json({ code: "invalid_playback", message: "Érvénytelen lejátszási azonosító." });
  }
  await db.run(
    "DELETE FROM active_playbacks WHERE playback_id = ? AND user_id = ?",
    [playbackId, request.user.id]
  );
  response.json({ ok: true });
});

app.post("/api/auth/register", authRateLimit, async (request, response, next) => {
  const body = request.body || {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!validEmail(email)) {
    return response.status(400).json({ code: "invalid_email", message: "Adj meg egy érvényes e-mail-címet." });
  }
  if (password.length < 12 || password.length > 128) {
    return response.status(400).json({ code: "invalid_password", message: "A jelszó 12–128 karakter hosszú legyen." });
  }
  if (email === ADMIN_EMAIL) {
    return response.status(409).json({ code: "reserved_email", message: "Ez az e-mail-cím az adminfiók számára van fenntartva." });
  }

  try {
    await verifyTurnstile(body.turnstileToken, request);
    const { salt, hash } = await passwordHash(password);
    await db.run(`
      INSERT INTO users (email, password_salt, password_hash, role, created_at)
      VALUES (?, ?, ?, 'user', ?)
    `, [email, salt, hash, new Date().toISOString()]);
    const user = await db.get(
      "SELECT id, email, role, display_name, email_notifications, created_at FROM users WHERE email = ?",
      [email]
    );
    await createSession(user, response, request);
    const welcome = buildWelcomeEmail({
      displayName: userDisplayName(user),
      origin: requestOrigin(request)
    });
    void sendMoviexEmail({ to: user.email, ...welcome, kind: "welcome", userId: user.id });
    response.status(201).json({ user: publicUser(user) });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "ER_DUP_ENTRY") {
      return response.status(409).json({ code: "email_in_use", message: "Ezzel az e-mail-címmel már létezik fiók." });
    }
    next(error);
  }
});

app.post("/api/auth/login", authRateLimit, async (request, response, next) => {
  const body = request.body || {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  try {
    await verifyTurnstile(body.turnstileToken, request);
    const user = await db.get("SELECT * FROM users WHERE email = ?", [email]);
    if (!user || !password || !(await verifyPassword(password, user.password_salt, user.password_hash))) {
      return response.status(401).json({ code: "invalid_credentials", message: "Hibás e-mail-cím vagy jelszó." });
    }
    await createSession(user, response, request);
    response.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/logout", async (request, response, next) => {
  try {
    if (request.sessionTokenHash) {
      await db.run("DELETE FROM sessions WHERE token_hash = ?", [request.sessionTokenHash]);
    }
    response.clearCookie(request.sessionCookieName || SESSION_COOKIE, cookieOptions());
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/passkey/login-options", authRateLimit, async (request, response, next) => {
  try {
    const { challengeId, challenge } = await createPasskeyChallenge("login");
    const options = await generateAuthenticationOptions({
      rpID: webAuthnRpId(request),
      challenge,
      userVerification: "preferred"
    });
    response.json({ challengeId, options });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/passkey/login", authRateLimit, async (request, response, next) => {
  const body = request.body || {};
  const challengeId = typeof body.challengeId === "string" ? body.challengeId : "";
  const credential = body.credential;
  if (!challengeId || !credential || typeof credential.id !== "string") {
    return response.status(400).json({
      code: "invalid_passkey",
      message: "Érvénytelen passkey válasz."
    });
  }
  try {
    const challenge = await consumePasskeyChallenge(challengeId, "login");
    if (!challenge) {
      return response.status(400).json({
        code: "passkey_challenge_expired",
        message: "A passkey művelet lejárt. Indítsd újra a bejelentkezést."
      });
    }
    const stored = await db.get(`
      SELECT credential_id, user_id, public_key, counter, transports
      FROM passkey_credentials
      WHERE credential_id = ?
    `, [credential.id]);
    if (!stored) {
      return response.status(401).json({
        code: "passkey_not_found",
        message: "Ez a passkey nincs hozzárendelve egy MovieX-fiókhoz."
      });
    }
    const verification = await verifyAuthenticationResponse({
      response: credential,
      expectedChallenge: challenge.challenge,
      expectedOrigin: webAuthnOrigin(request),
      expectedRPID: webAuthnRpId(request),
      credential: {
        id: stored.credential_id,
        publicKey: Buffer.from(stored.public_key, "base64url"),
        counter: Number(stored.counter),
        transports: parseAuthenticatorTransports(stored.transports)
      }
    });
    if (!verification.verified) {
      return response.status(401).json({
        code: "passkey_verification_failed",
        message: "A passkey ellenőrzése sikertelen."
      });
    }
    await db.run(`
      UPDATE passkey_credentials
      SET counter = ?, device_type = ?, backed_up = ?, updated_at = ?
      WHERE credential_id = ?
    `, [
      verification.authenticationInfo.newCounter,
      verification.authenticationInfo.credentialDeviceType,
      verification.authenticationInfo.credentialBackedUp ? 1 : 0,
      new Date().toISOString(),
      stored.credential_id
    ]);
    const user = await db.get(
      "SELECT id, email, role, display_name, email_notifications, created_at FROM users WHERE id = ?",
      [stored.user_id]
    );
    if (!user) {
      return response.status(401).json({
        code: "passkey_user_missing",
        message: "A passkeyhez tartozó fiók nem található."
      });
    }
    await createSession(user, response, request);
    response.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/passkey/register-options", requireAuth, authRateLimit, async (request, response, next) => {
  try {
    const credentials = await db.all(`
      SELECT credential_id, transports
      FROM passkey_credentials
      WHERE user_id = ?
    `, [request.user.id]);
    const { challengeId, challenge } = await createPasskeyChallenge("register", request.user.id);
    const options = await generateRegistrationOptions({
      rpName: "MovieX",
      rpID: webAuthnRpId(request),
      userName: request.user.email,
      userDisplayName: request.user.email,
      userID: Buffer.from(String(request.user.id)),
      challenge,
      attestationType: "none",
      excludeCredentials: credentials.map((credential) => ({
        id: credential.credential_id,
        transports: parseAuthenticatorTransports(credential.transports)
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "preferred"
      }
    });
    response.json({ challengeId, options });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/passkey/register", requireAuth, authRateLimit, async (request, response, next) => {
  const body = request.body || {};
  const challengeId = typeof body.challengeId === "string" ? body.challengeId : "";
  const credential = body.credential;
  if (!challengeId || !credential || typeof credential.id !== "string") {
    return response.status(400).json({
      code: "invalid_passkey",
      message: "Érvénytelen passkey regisztráció."
    });
  }
  try {
    const challenge = await consumePasskeyChallenge(challengeId, "register", request.user.id);
    if (!challenge) {
      return response.status(400).json({
        code: "passkey_challenge_expired",
        message: "A passkey művelet lejárt. Indítsd újra a hozzáadást."
      });
    }
    const verification = await verifyRegistrationResponse({
      response: credential,
      expectedChallenge: challenge.challenge,
      expectedOrigin: webAuthnOrigin(request),
      expectedRPID: webAuthnRpId(request),
      requireUserVerification: false
    });
    if (!verification.verified) {
      return response.status(400).json({
        code: "passkey_verification_failed",
        message: "A passkey regisztráció ellenőrzése sikertelen."
      });
    }
    const registered = verification.registrationInfo.credential;
    await db.run(`
      INSERT INTO passkey_credentials (
        credential_id, user_id, public_key, counter, transports,
        device_type, backed_up, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      registered.id,
      request.user.id,
      Buffer.from(registered.publicKey).toString("base64url"),
      registered.counter,
      JSON.stringify(registered.transports || []),
      verification.registrationInfo.credentialDeviceType,
      verification.registrationInfo.credentialBackedUp ? 1 : 0,
      new Date().toISOString(),
      new Date().toISOString()
    ]);
    response.status(201).json({ ok: true });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "ER_DUP_ENTRY") {
      return response.status(409).json({
        code: "passkey_already_registered",
        message: "Ez a passkey már hozzá van rendelve egy fiókhoz."
      });
    }
    next(error);
  }
});

app.post("/api/auth/password-reset/request", authRateLimit, async (request, response, next) => {
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const genericMessage = "Ha létezik ilyen fiók, küldtünk rá jelszó-visszaállító e-mailt.";

  try {
    await verifyTurnstile(request.body?.turnstileToken, request);
    if (validEmail(email)) {
      const user = await db.get("SELECT id, email, display_name FROM users WHERE email = ?", [email]);
      if (user) {
        const { tokenHash, resetUrl } = await issuePasswordReset(user, request);
        const mail = buildPasswordResetEmail(resetUrl);
        const result = await sendMoviexEmail({
          to: user.email,
          ...mail,
          kind: "password_reset",
          userId: user.id
        });
        if (!result.sent) {
          await db.run("DELETE FROM password_resets WHERE token_hash = ?", [tokenHash]);
        }
      }
    }
    response.json({ ok: true, message: genericMessage });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/password-reset/confirm", authRateLimit, async (request, response, next) => {
  const token = typeof request.body?.token === "string" ? request.body.token : "";
  const password = typeof request.body?.password === "string" ? request.body.password : "";
  if (!/^[0-9a-f]{64}$/i.test(token)) {
    return response.status(400).json({ code: "invalid_reset_token", message: "Érvénytelen vagy lejárt visszaállító link." });
  }
  if (password.length < 12 || password.length > 128) {
    return response.status(400).json({ code: "invalid_password", message: "A jelszó 12–128 karakter hosszú legyen." });
  }

  try {
    await verifyTurnstile(request.body?.turnstileToken, request);
    const tokenHash = hashSessionToken(token);
    const reset = await db.get(`
      SELECT password_resets.user_id, password_resets.expires_at, users.email, users.display_name
      FROM password_resets
      JOIN users ON users.id = password_resets.user_id
      WHERE password_resets.token_hash = ?
    `, [tokenHash]);
    if (!reset || Number(reset.expires_at) <= Date.now()) {
      if (reset) await db.run("DELETE FROM password_resets WHERE token_hash = ?", [tokenHash]);
      return response.status(410).json({ code: "reset_expired", message: "A visszaállító link lejárt vagy már felhasználták." });
    }

    const { salt, hash } = await passwordHash(password);
    await db.transaction(async (transaction) => {
      await transaction.run(
        "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
        [salt, hash, reset.user_id]
      );
      await transaction.run("DELETE FROM password_resets WHERE user_id = ?", [reset.user_id]);
      await transaction.run("DELETE FROM sessions WHERE user_id = ?", [reset.user_id]);
    });
    const notice = buildPasswordChangedEmail({ origin: requestOrigin(request), viaReset: true });
    void sendMoviexEmail({ to: reset.email, ...notice, kind: "password_changed", userId: reset.user_id });
    response.json({ ok: true, message: "A jelszó sikeresen megváltozott. Most már be tudsz lépni az új jelszóval." });
  } catch (error) {
    next(error);
  }
});

app.get("/api/reviews/mine", requireAuth, async (request, response) => {
  const rows = await db.all(`
    SELECT media_type, tmdb_id, title, rating, comment, record_json, created_at, updated_at
    FROM reviews
    WHERE user_id = ?
    ORDER BY updated_at DESC
    LIMIT 100
  `, [request.user.id]);
  response.json({
    reviews: rows.map((row) => ({
      mediaType: row.media_type,
      tmdbId: Number(row.tmdb_id),
      title: row.title,
      rating: Number(row.rating),
      comment: row.comment,
      record: JSON.parse(row.record_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
  });
});

app.get("/api/reviews/:mediaType/:tmdbId", async (request, response) => {
  const { mediaType } = request.params;
  const tmdbId = Number(request.params.tmdbId);
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({ code: "invalid_title", message: "Érvénytelen film- vagy sorozatazonosító." });
  }
  const [summary, rows] = await Promise.all([
    db.get(
      "SELECT COUNT(*) AS count, AVG(rating) AS average FROM reviews WHERE media_type = ? AND tmdb_id = ?",
      [mediaType, tmdbId]
    ),
    db.all(`
      SELECT reviews.user_id, reviews.rating, reviews.comment, reviews.title,
        reviews.created_at, reviews.updated_at, users.email, users.display_name
      FROM reviews
      JOIN users ON users.id = reviews.user_id
      WHERE reviews.media_type = ? AND reviews.tmdb_id = ?
      ORDER BY reviews.updated_at DESC
      LIMIT 50
    `, [mediaType, tmdbId])
  ]);
  let ownReview = null;
  if (request.user) {
    const ownRow = await db.get(`
      SELECT reviews.user_id, reviews.rating, reviews.comment, reviews.title,
        reviews.created_at, reviews.updated_at, users.email, users.display_name
      FROM reviews
      JOIN users ON users.id = reviews.user_id
      WHERE reviews.user_id = ? AND reviews.media_type = ? AND reviews.tmdb_id = ?
    `, [request.user.id, mediaType, tmdbId]);
    if (ownRow) ownReview = publicReview(ownRow, request.user.id);
  }
  const reviewCount = Number(summary?.count || 0);
  response.json({
    mediaType,
    tmdbId,
    reviewCount,
    averageRating: reviewCount ? Math.round(Number(summary.average) * 10) / 10 : 0,
    reviews: rows.map((row) => publicReview(row, request.user?.id)),
    ownReview
  });
});

app.put("/api/reviews/:mediaType/:tmdbId", requireAuth, async (request, response) => {
  const { mediaType } = request.params;
  const tmdbId = Number(request.params.tmdbId);
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({ code: "invalid_title", message: "Érvénytelen film- vagy sorozatazonosító." });
  }
  const rating = Number(request.body?.rating);
  const rawTitle = typeof request.body?.title === "string" ? request.body.title.trim() : "";
  const comment = typeof request.body?.comment === "string" ? request.body.comment.trim() : "";
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
    return response.status(400).json({ code: "invalid_review_rating", message: "Válassz 1 és 10 közötti egész pontszámot." });
  }
  if (!rawTitle || rawTitle.length > 300 || /[\u0000-\u001f\u007f]/.test(rawTitle)) {
    return response.status(400).json({ code: "invalid_title", message: "Érvénytelen film- vagy sorozatcím." });
  }
  if (comment.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(comment)) {
    return response.status(400).json({
      code: "invalid_review_comment",
      message: "A hozzászólás legfeljebb 1000 karakter lehet, érvénytelen vezérlőkarakterek nélkül."
    });
  }
  const rawRecord = request.body?.record && typeof request.body.record === "object" ? request.body.record : { title: rawTitle };
  const normalizedRecord = normalizeCatalogRecord({ ...rawRecord, title: rawTitle }, mediaType, tmdbId);
  const now = new Date().toISOString();
  const upsert = db.driver === "mysql"
    ? `INSERT INTO reviews (user_id, media_type, tmdb_id, title, rating, comment, record_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), rating = VALUES(rating), comment = VALUES(comment),
         record_json = VALUES(record_json), updated_at = VALUES(updated_at)`
    : `INSERT INTO reviews (user_id, media_type, tmdb_id, title, rating, comment, record_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, media_type, tmdb_id) DO UPDATE SET title = excluded.title, rating = excluded.rating,
         comment = excluded.comment, record_json = excluded.record_json, updated_at = excluded.updated_at`;
  await db.run(upsert, [
    request.user.id, mediaType, tmdbId, normalizedRecord.title, rating, comment,
    JSON.stringify(normalizedRecord), now, now
  ]);
  response.json({
    ok: true,
    review: {
      author: userDisplayName({ email: request.user.email, display_name: request.user.displayName }),
      rating,
      comment,
      title: normalizedRecord.title,
      updatedAt: now
    }
  });
});

app.delete("/api/reviews/:mediaType/:tmdbId", requireAuth, async (request, response) => {
  const { mediaType } = request.params;
  const tmdbId = Number(request.params.tmdbId);
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({ code: "invalid_title", message: "Érvénytelen film- vagy sorozatazonosító." });
  }
  const result = await db.run(
    "DELETE FROM reviews WHERE user_id = ? AND media_type = ? AND tmdb_id = ?",
    [request.user.id, mediaType, tmdbId]
  );
  response.json({ ok: true, removed: Number(result.changes) || 0 });
});

app.get("/api/community/top", async (request, response) => {
  const rows = await db.all(`
    SELECT media_type, tmdb_id, MAX(title) AS title, MAX(record_json) AS record_json,
      AVG(rating) AS average_rating, COUNT(*) AS review_count, MAX(updated_at) AS latest_review
    FROM reviews
    GROUP BY media_type, tmdb_id
    ORDER BY review_count DESC, average_rating DESC, latest_review DESC
    LIMIT 12
  `);
  response.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  response.json({
    titles: rows.map((row) => {
      const mediaType = row.media_type;
      const tmdbId = Number(row.tmdb_id);
      let record;
      try {
        record = JSON.parse(row.record_json);
      } catch {
        record = null;
      }
      if (!record || typeof record !== "object") {
        record = normalizeCatalogRecord({ title: row.title || "Cím" }, mediaType, tmdbId);
      }
      return {
        ...record,
        key: `${mediaType}:${tmdbId}`,
        mediaType,
        tmdbId,
        type: mediaType === "movie" ? "Film" : "Sorozat",
        title: typeof record.title === "string" && record.title.trim() ? record.title : (row.title || "Cím"),
        genres: Array.isArray(record.genres) ? record.genres : [],
        rating: typeof record.rating === "string" ? record.rating : "—",
        communityRating: Math.round(Number(row.average_rating) * 10) / 10,
        communityReviewCount: Number(row.review_count)
      };
    })
  });
});

app.get("/api/shared-list", requireAuth, async (request, response) => {
  const row = await db.get(
    "SELECT token, created_at FROM shared_lists WHERE user_id = ?",
    [request.user.id]
  );
  response.json({ token: row?.token || null, createdAt: row?.created_at || null });
});

app.post("/api/shared-list", requireAuth, async (request, response) => {
  const token = crypto.randomBytes(16).toString("hex");
  const createdAt = new Date().toISOString();
  const upsert = db.driver === "mysql"
    ? `INSERT INTO shared_lists (user_id, token, created_at) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE token = VALUES(token), created_at = VALUES(created_at)`
    : `INSERT INTO shared_lists (user_id, token, created_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET token = excluded.token, created_at = excluded.created_at`;
  await db.run(upsert, [request.user.id, token, createdAt]);
  response.json({ token, createdAt });
});

app.delete("/api/shared-list", requireAuth, async (request, response) => {
  await db.run("DELETE FROM shared_lists WHERE user_id = ?", [request.user.id]);
  response.json({ ok: true });
});

app.get("/api/shared-list/:token", async (request, response) => {
  const token = typeof request.params.token === "string" ? request.params.token : "";
  if (!/^[a-f0-9]{32}$/.test(token)) {
    return response.status(404).json({
      code: "shared_list_not_found",
      message: "A megosztott lista nem található vagy már megszűnt."
    });
  }
  const shared = await db.get(`
    SELECT shared_lists.user_id, shared_lists.created_at AS shared_at, users.email, users.display_name
    FROM shared_lists
    JOIN users ON users.id = shared_lists.user_id
    WHERE shared_lists.token = ?
  `, [token]);
  if (!shared) {
    return response.status(404).json({
      code: "shared_list_not_found",
      message: "A megosztott lista nem található vagy már megszűnt."
    });
  }
  const rows = await db.all(
    "SELECT record_json FROM favorites WHERE user_id = ? ORDER BY saved_at DESC LIMIT 500",
    [shared.user_id]
  );
  const items = [];
  for (const row of rows) {
    try {
      const item = JSON.parse(row.record_json);
      if (item && typeof item === "object" && typeof item.key === "string" && typeof item.title === "string") {
        items.push(item);
      }
    } catch {
      // Skip malformed legacy favorites instead of failing the whole shared list.
    }
  }
  response.json({
    owner: { displayName: userDisplayName(shared) },
    sharedAt: shared.shared_at,
    items
  });
});

app.get("/api/favorites", requireAuth, async (request, response) => {
  const rows = await db.all("SELECT record_json FROM favorites WHERE user_id = ? ORDER BY saved_at DESC", [request.user.id]);
  response.json({ favorites: rows.map((row) => JSON.parse(row.record_json)) });
});

app.post("/api/favorites", requireAuth, async (request, response) => {
  const body = request.body || {};
  const { tmdbId, mediaType } = body;
  const record = body.record;
  if (!Number.isSafeInteger(tmdbId) || tmdbId < 1 || !["movie", "tv"].includes(mediaType) ||
      !record || typeof record.title !== "string" || !record.title.trim() || record.title.length > 300) {
    return response.status(400).json({ code: "invalid_favorite", message: "Érvénytelen film- vagy sorozatadat." });
  }
  const listStatus = record.listStatus === undefined ? "want-to-watch" : record.listStatus;
  if (!["want-to-watch", "watching", "watched"].includes(listStatus)) {
    return response.status(400).json({ code: "invalid_favorite_status", message: "Érvénytelen sajátlista-állapot." });
  }

  const genres = Array.isArray(record.genres)
    ? record.genres.filter((item) => typeof item === "string").slice(0, 12).map((item) => item.slice(0, 60))
    : [];
  const validImagePath = (value) => typeof value === "string" && /^\/[\w./-]{1,250}$/.test(value) ? value : "";
  const normalized = {
    key: `${mediaType}:${tmdbId}`,
    tmdbId,
    mediaType,
    type: mediaType === "movie" ? "Film" : "Sorozat",
    title: record.title.trim(),
    listStatus,
    year: typeof record.year === "string" && /^\d{4}$/.test(record.year) ? record.year : "",
    genres,
    rating: typeof record.rating === "string" && record.rating.length <= 8 ? record.rating : "—",
    description: typeof record.description === "string" ? record.description.slice(0, 3000) : "",
    posterPath: validImagePath(record.posterPath),
    backdropPath: validImagePath(record.backdropPath)
  };
  const upsert = db.driver === "mysql"
    ? `INSERT INTO favorites (user_id, media_type, tmdb_id, record_json, saved_at)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE record_json = VALUES(record_json)`
    : `INSERT INTO favorites (user_id, media_type, tmdb_id, record_json, saved_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, media_type, tmdb_id) DO UPDATE SET
         record_json = excluded.record_json`;
  await db.run(upsert, [
    request.user.id, mediaType, tmdbId, JSON.stringify(normalized), new Date().toISOString()
  ]);
  response.status(201).json({ favorite: normalized });
});

app.delete("/api/favorites/:mediaType/:tmdbId", requireAuth, async (request, response) => {
  const tmdbId = Number(request.params.tmdbId);
  if (!["movie", "tv"].includes(request.params.mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({ code: "invalid_favorite", message: "Érvénytelen film- vagy sorozatazonosító." });
  }
  await db.run("DELETE FROM favorites WHERE user_id = ? AND media_type = ? AND tmdb_id = ?",
    [request.user.id, request.params.mediaType, tmdbId]);
  response.json({ ok: true });
});

app.get("/api/requests", requireAuth, async (request, response) => {
  const requests = await db.all(`
    SELECT id, title, media_type AS mediaType, note, status,
      created_at AS createdAt, updated_at AS updatedAt
    FROM media_requests
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 100
  `, [request.user.id]);
  response.json({ requests });
});

app.post("/api/requests", requireAuth, authRateLimit, async (request, response) => {
  const body = request.body || {};
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const mediaType = body.mediaType;
  const invalidNote = body.note !== undefined && typeof body.note !== "string";
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (title.length < 2 || title.length > 120 || /[\u0000-\u001f\u007f]/.test(title) ||
      !["movie", "tv"].includes(mediaType) || invalidNote || note.length > 500) {
    return response.status(400).json({
      code: "invalid_media_request",
      message: "Adj meg egy 2–120 karakteres címet, válassz film vagy sorozat típust, és legfeljebb 500 karakteres megjegyzést írj."
    });
  }

  const { count } = await db.get(
    "SELECT COUNT(*) AS count FROM media_requests WHERE user_id = ? AND status = 'pending'",
    [request.user.id]
  );
  if (Number(count) >= 20) {
    return response.status(429).json({
      code: "too_many_pending_requests",
      message: "Legfeljebb 20 függő kérésed lehet. Várd meg, amíg az admin feldolgozza valamelyiket."
    });
  }

  const duplicate = await db.get(`
    SELECT id FROM media_requests
    WHERE user_id = ? AND media_type = ? AND LOWER(title) = LOWER(?) AND status = 'pending'
  `, [request.user.id, mediaType, title]);
  if (duplicate) {
    return response.status(409).json({
      code: "duplicate_media_request",
      message: "Ezt a címet már kérted, és a kérés még feldolgozás alatt van."
    });
  }

  const now = new Date().toISOString();
  const result = await db.run(`
    INSERT INTO media_requests (user_id, title, media_type, note, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'pending', ?, ?)
  `, [request.user.id, title, mediaType, note, now, now]);
  response.status(201).json({
    request: {
      id: result.insertId,
      title,
      mediaType,
      note,
      status: "pending",
      createdAt: now,
      updatedAt: now
    }
  });
});

app.get("/api/admin/requests", requireAdmin, async (request, response) => {
  const requests = await db.all(`
    SELECT media_requests.id, media_requests.title,
      media_requests.media_type AS mediaType, media_requests.note,
      media_requests.status, media_requests.created_at AS createdAt,
      media_requests.updated_at AS updatedAt, users.email AS requesterEmail
    FROM media_requests
    JOIN users ON users.id = media_requests.user_id
    ORDER BY CASE media_requests.status WHEN 'pending' THEN 0 ELSE 1 END,
      media_requests.created_at DESC, media_requests.id DESC
    LIMIT 200
  `);
  response.json({ requests });
});

app.patch("/api/admin/requests/:id/status", requireAdmin, async (request, response) => {
  const id = Number(request.params.id);
  const status = request.body?.status;
  if (!Number.isSafeInteger(id) || id < 1 ||
      !["pending", "approved", "rejected", "available"].includes(status)) {
    return response.status(400).json({
      code: "invalid_media_request_status",
      message: "Érvénytelen kérésazonosító vagy állapot."
    });
  }

  const updatedAt = new Date().toISOString();
  const result = await db.run(
    "UPDATE media_requests SET status = ?, updated_at = ? WHERE id = ?",
    [status, updatedAt, id]
  );
  if (!result.changes) {
    return response.status(404).json({ code: "media_request_not_found", message: "A kérés nem található." });
  }
  response.json({ request: { id, status, updatedAt } });
});

app.get("/api/admin/stats", requireAdmin, async (request, response) => {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const stats = await db.get(`
    SELECT
      COUNT(*) AS totalUsers,
      SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS totalAdmins,
      SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS newUsers
    FROM users
  `, [sevenDaysAgo]);
  const [reviewStats, sessionStats, emailStats] = await Promise.all([
    db.get("SELECT COUNT(*) AS totalReviews FROM reviews"),
    db.get("SELECT COUNT(*) AS activeSessions FROM sessions WHERE expires_at > ?", [Date.now()]),
    db.get(`
      SELECT
        COUNT(*) AS totalEmails,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failedEmails
      FROM email_log
    `)
  ]);
  response.json({
    ...stats,
    totalUsers: Number(stats.totalUsers || 0),
    totalAdmins: Number(stats.totalAdmins || 0),
    newUsers: Number(stats.newUsers || 0),
    totalReviews: Number(reviewStats?.totalReviews || 0),
    activeSessions: Number(sessionStats?.activeSessions || 0),
    totalEmails: Number(emailStats?.totalEmails || 0),
    failedEmails: Number(emailStats?.failedEmails || 0)
  });
});

app.get("/api/admin/users", requireAdmin, async (request, response) => {
  const users = await db.all(`
    SELECT users.id, users.email, users.role, users.display_name, users.email_notifications, users.created_at,
      (SELECT COUNT(*) FROM favorites WHERE favorites.user_id = users.id) AS favorites_count,
      (SELECT COUNT(*) FROM watch_progress WHERE watch_progress.user_id = users.id) AS progress_count,
      (SELECT COUNT(*) FROM reviews WHERE reviews.user_id = users.id) AS reviews_count,
      (SELECT COUNT(*) FROM paired_devices WHERE paired_devices.user_id = users.id) AS devices_count,
      (SELECT COUNT(*) FROM sessions WHERE sessions.user_id = users.id AND sessions.expires_at > ?) AS sessions_count
    FROM users
    ORDER BY users.id DESC
  `, [Date.now()]);
  response.json({
    users: users.map((user) => ({
      ...publicUser(user),
      favoritesCount: Number(user.favorites_count || 0),
      progressCount: Number(user.progress_count || 0),
      reviewsCount: Number(user.reviews_count || 0),
      devicesCount: Number(user.devices_count || 0),
      activeSessions: Number(user.sessions_count || 0)
    }))
  });
});

app.get("/api/admin/reviews", requireAdmin, async (request, response) => {
  const rows = await db.all(`
    SELECT reviews.user_id, reviews.media_type, reviews.tmdb_id, reviews.title,
      reviews.rating, reviews.comment, reviews.created_at, reviews.updated_at,
      users.email, users.display_name
    FROM reviews
    JOIN users ON users.id = reviews.user_id
    ORDER BY reviews.updated_at DESC
    LIMIT 200
  `);
  response.json({
    reviews: rows.map((row) => ({
      userId: Number(row.user_id),
      author: userDisplayName(row),
      email: row.email,
      mediaType: row.media_type,
      tmdbId: Number(row.tmdb_id),
      title: row.title,
      rating: Number(row.rating),
      comment: row.comment,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
  });
});

app.delete("/api/admin/reviews/:userId/:mediaType/:tmdbId", requireAdmin, async (request, response) => {
  const userId = Number(request.params.userId);
  const tmdbId = Number(request.params.tmdbId);
  const mediaType = request.params.mediaType;
  if (!Number.isSafeInteger(userId) || userId < 1 ||
      !Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      !["movie", "tv"].includes(mediaType)) {
    return response.status(400).json({ code: "invalid_review", message: "Érvénytelen értékelésazonosító." });
  }
  const review = await db.get(`
    SELECT reviews.title, users.email
    FROM reviews
    JOIN users ON users.id = reviews.user_id
    WHERE reviews.user_id = ? AND reviews.media_type = ? AND reviews.tmdb_id = ?
  `, [userId, mediaType, tmdbId]);
  if (!review) {
    return response.status(404).json({ code: "review_not_found", message: "Az értékelés nem található." });
  }
  await db.run(
    "DELETE FROM reviews WHERE user_id = ? AND media_type = ? AND tmdb_id = ?",
    [userId, mediaType, tmdbId]
  );
  await recordAdminAudit(
    request.user,
    "review.delete",
    `${mediaType}:${tmdbId}`,
    `${review.email} · ${review.title}`
  );
  response.json({ ok: true });
});

app.post("/api/admin/users/:id/logout", requireAdmin, async (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return response.status(400).json({ code: "invalid_user", message: "Érvénytelen felhasználó." });
  }
  const target = await db.get("SELECT id, email FROM users WHERE id = ?", [id]);
  if (!target) {
    return response.status(404).json({ code: "user_not_found", message: "A felhasználó nem található." });
  }
  const result = await db.run("DELETE FROM sessions WHERE user_id = ?", [id]);
  const revoked = Number(result.changes) || 0;
  await recordAdminAudit(request.user, "user.logout", target.email, `${revoked} munkamenet lezárva`);
  response.json({ ok: true, revoked });
});

app.delete("/api/admin/users/:id", requireAdmin, async (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return response.status(400).json({ code: "invalid_user", message: "Érvénytelen felhasználó." });
  }
  const result = await db.transaction(async (transaction) => {
    const target = await transaction.get("SELECT id, email, role FROM users WHERE id = ?", [id]);
    if (!target) return { error: "not_found" };
    if (Number(target.id) === Number(request.user.id)) return { error: "self_delete" };
    if (target.role === "admin") {
      const { count } = await transaction.get("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");
      if (Number(count) < 2) return { error: "last_admin" };
    }
    await transaction.run("DELETE FROM users WHERE id = ?", [id]);
    return { ok: true, target };
  });
  if (result.error === "not_found") {
    return response.status(404).json({ code: "user_not_found", message: "A felhasználó nem található." });
  }
  if (result.error === "self_delete") {
    return response.status(409).json({ code: "self_delete", message: "A saját adminfiókod itt nem törölheted." });
  }
  if (result.error === "last_admin") {
    return response.status(409).json({ code: "last_admin", message: "Az utolsó adminfiók nem törölhető." });
  }
  await recordAdminAudit(
    request.user,
    "user.delete",
    result.target.email,
    `${result.target.role} fiók véglegesen törölve`
  );
  response.json({ ok: true });
});

app.post("/api/admin/users/:id/send-password-reset", requireAdmin, adminEmailRateLimit, async (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return response.status(400).json({ code: "invalid_user", message: "Érvénytelen felhasználó." });
  }
  if (!smtpConfigured()) {
    return response.status(503).json({
      code: "smtp_not_configured",
      message: "Az SMTP nincs beállítva. Add meg az SMTP_HOST, SMTP_USER és SMTP_PASS környezeti változókat."
    });
  }
  const target = await db.get("SELECT id, email, display_name FROM users WHERE id = ?", [id]);
  if (!target) {
    return response.status(404).json({ code: "user_not_found", message: "A felhasználó nem található." });
  }
  const { tokenHash, resetUrl } = await issuePasswordReset(target, request);
  const mail = buildPasswordResetEmail(resetUrl);
  const result = await sendMoviexEmail({
    to: target.email,
    ...mail,
    kind: "admin_password_reset",
    userId: target.id
  });
  if (!result.sent) {
    await db.run("DELETE FROM password_resets WHERE token_hash = ?", [tokenHash]);
    return response.status(502).json({
      code: "email_send_failed",
      message: `A visszaállító e-mail nem ment el: ${result.error || "ismeretlen hiba"}`
    });
  }
  await recordAdminAudit(request.user, "user.password_reset_email", target.email, "Jelszó-visszaállító e-mail elküldve");
  response.json({ ok: true, message: `A visszaállító e-mail elküldve: ${target.email}` });
});

app.get("/api/admin/email", requireAdmin, async (request, response) => {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const [statusRows, subscriberRow, logs] = await Promise.all([
    db.all(`
      SELECT status, COUNT(*) AS count
      FROM email_log
      WHERE created_at >= ?
      GROUP BY status
    `, [sevenDaysAgo]),
    db.get(`
      SELECT
        SUM(CASE WHEN email_notifications = 1 THEN 1 ELSE 0 END) AS subscribers,
        SUM(CASE WHEN email_notifications = 0 THEN 1 ELSE 0 END) AS unsubscribed
      FROM users
    `),
    db.all(`
      SELECT id, user_id, recipient, subject, kind, status, error, created_at
      FROM email_log
      ORDER BY id DESC
      LIMIT 60
    `)
  ]);
  const counts = { sent: 0, failed: 0, skipped: 0 };
  for (const row of statusRows) {
    if (Object.prototype.hasOwnProperty.call(counts, row.status)) counts[row.status] = Number(row.count || 0);
  }
  response.json({
    smtp: smtpSummary(),
    stats: {
      ...counts,
      subscribers: Number(subscriberRow?.subscribers || 0),
      unsubscribed: Number(subscriberRow?.unsubscribed || 0)
    },
    log: logs.map((row) => ({
      id: Number(row.id),
      userId: row.user_id === null || row.user_id === undefined ? null : Number(row.user_id),
      recipient: row.recipient,
      subject: row.subject,
      kind: row.kind,
      status: row.status,
      error: row.error,
      createdAt: row.created_at
    }))
  });
});

app.post("/api/admin/email/test", requireAdmin, adminEmailRateLimit, async (request, response) => {
  if (!smtpConfigured()) {
    return response.status(503).json({
      code: "smtp_not_configured",
      message: "Az SMTP nincs beállítva. Add meg az SMTP_HOST, SMTP_USER és SMTP_PASS környezeti változókat."
    });
  }
  const to = typeof request.body?.to === "string" && request.body.to.trim()
    ? request.body.to.trim().toLowerCase()
    : request.user.email;
  if (!validEmail(to)) {
    return response.status(400).json({ code: "invalid_email", message: "Adj meg egy érvényes e-mail-címet." });
  }
  const mail = buildAdminTestEmail({
    origin: requestOrigin(request),
    actorName: userDisplayName({ email: request.user.email, display_name: request.user.displayName })
  });
  const result = await sendMoviexEmail({ to, ...mail, kind: "admin_test", userId: request.user.id });
  if (!result.sent) {
    return response.status(502).json({
      code: "email_send_failed",
      message: `A teszt e-mail nem ment el: ${result.error || "ismeretlen hiba"}`
    });
  }
  await recordAdminAudit(request.user, "email.test", to, "SMTP teszt e-mail elküldve");
  response.json({ ok: true, to, messageId: result.messageId || "", message: `A teszt e-mail elküldve: ${to}` });
});

app.post("/api/admin/email/broadcast", requireAdmin, adminEmailRateLimit, async (request, response) => {
  if (!smtpConfigured()) {
    return response.status(503).json({
      code: "smtp_not_configured",
      message: "Az SMTP nincs beállítva. Add meg az SMTP_HOST, SMTP_USER és SMTP_PASS környezeti változókat."
    });
  }
  const body = request.body || {};
  const subject = typeof body.subject === "string" ? body.subject.trim().replace(/\s+/g, " ") : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const audience = ["all", "users", "admins"].includes(body.audience) ? body.audience : "all";
  if (subject.length < 3 || subject.length > 120 || /[\u0000-\u001f\u007f]/.test(subject)) {
    return response.status(400).json({
      code: "invalid_subject",
      message: "A tárgy 3–120 karakter legyen, vezérlőkarakterek nélkül."
    });
  }
  if (message.length < 10 || message.length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(message)) {
    return response.status(400).json({
      code: "invalid_message",
      message: "Az üzenet 10–4000 karakter legyen."
    });
  }
  let audienceSql = "";
  if (audience === "users") audienceSql = " AND role = 'user'";
  if (audience === "admins") audienceSql = " AND role = 'admin'";
  const [recipientRows, skippedRow] = await Promise.all([
    db.all(`
      SELECT id, email, display_name, email_notifications
      FROM users
      WHERE email_notifications = 1${audienceSql}
      ORDER BY id
      LIMIT 500
    `),
    db.get(`SELECT COUNT(*) AS count FROM users WHERE email_notifications = 0${audienceSql}`)
  ]);
  if (!recipientRows.length) {
    return response.status(400).json({
      code: "no_recipients",
      message: "Nincs kiküldhető címzett ebben a célcsoportban (vagy mindenki kikapcsolta az e-mail értesítéseket)."
    });
  }
  const origin = requestOrigin(request);
  let sent = 0;
  let failed = 0;
  let firstError = "";
  for (let index = 0; index < recipientRows.length; index += 5) {
    const batch = recipientRows.slice(index, index + 5);
    const results = await Promise.all(batch.map(async (recipient) => {
      const mail = buildBroadcastEmail({
        subject,
        message,
        recipientName: userDisplayName(recipient),
        origin
      });
      return sendMoviexEmail({
        to: recipient.email,
        ...mail,
        kind: "broadcast",
        userId: Number(recipient.id)
      });
    }));
    for (const result of results) {
      if (result.sent) sent++;
      else {
        failed++;
        if (!firstError && result.error) firstError = result.error;
      }
    }
  }
  await recordAdminAudit(
    request.user,
    "email.broadcast",
    audience,
    `${subject} · ${sent} elküldve, ${failed} sikertelen`
  );
  response.json({
    ok: true,
    audience,
    total: recipientRows.length,
    sent,
    failed,
    skippedUnsubscribed: Number(skippedRow?.count || 0),
    firstError,
    message: `${sent} e-mail elküldve${failed ? `, ${failed} sikertelen` : ""}.`
  });
});

app.get("/api/admin/audit", requireAdmin, async (request, response) => {
  const requestedLimit = Number(request.query.limit);
  const limit = Number.isSafeInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 50;
  const rows = await db.all(`
    SELECT id, actor_email, action, target, details, created_at
    FROM admin_audit_log
    ORDER BY id DESC
    LIMIT ?
  `, [limit]);
  response.json({
    entries: rows.map((row) => ({
      id: Number(row.id),
      actorEmail: row.actor_email,
      action: row.action,
      target: row.target,
      details: row.details,
      createdAt: row.created_at
    }))
  });
});

app.post("/api/admin/catalog", requireAdmin, async (request, response) => {
  const body = request.body || {};
  const mediaType = body.mediaType;
  const tmdbId = Number(body.tmdbId);
  const record = body.record;
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      !record || typeof record.title !== "string" || !record.title.trim() ||
      record.title.length > 300 || /[\u0000-\u001f\u007f]/.test(record.title)) {
    return response.status(400).json({
      code: "invalid_catalog_title",
      message: "Érvényes film- vagy sorozatadat szükséges a közös katalógusba mentéshez."
    });
  }

  const title = normalizeCatalogRecord(record, mediaType, tmdbId);
  const addedAt = new Date().toISOString();
  const upsert = db.driver === "mysql"
    ? `INSERT INTO catalog_titles (media_type, tmdb_id, title, record_json, added_at, added_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), record_json = VALUES(record_json)`
    : `INSERT INTO catalog_titles (media_type, tmdb_id, title, record_json, added_at, added_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(media_type, tmdb_id) DO UPDATE SET
         title = excluded.title, record_json = excluded.record_json`;
  await db.run(upsert, [
    mediaType, tmdbId, title.title, JSON.stringify(title), addedAt, request.user.id
  ]);
  response.status(201).json({ title });
});

async function mergeCatalogTitle(request, response, next) {
  const body = request.body || {};
  const mediaType = body.mediaType;
  const sourceMediaType = body.sourceMediaType || mediaType;
  const targetMediaType = body.targetMediaType || mediaType;
  const targetTmdbId = Number(body.targetTmdbId);
  const sourceTmdbId = Number(body.sourceTmdbId);
  const crossType = sourceMediaType !== targetMediaType;
  const hasSeasonNumber = body.seasonNumber !== undefined;
  const hasEpisodeNumber = body.episodeNumber !== undefined;
  const hasEpisodeCoordinates = hasSeasonNumber && hasEpisodeNumber;
  const crossTypeEpisode = crossType && hasEpisodeCoordinates;
  const crossTypeSeriesTitle = crossType && !hasSeasonNumber && !hasEpisodeNumber;
  const seasonNumber = Number(body.seasonNumber);
  const episodeNumber = Number(body.episodeNumber);
  if (!["movie", "tv"].includes(sourceMediaType) ||
      !["movie", "tv"].includes(targetMediaType) ||
      !Number.isSafeInteger(targetTmdbId) || targetTmdbId < 1 ||
      !Number.isSafeInteger(sourceTmdbId) || sourceTmdbId < 1 ||
      (sourceMediaType === targetMediaType && targetTmdbId === sourceTmdbId) ||
      (crossType && (sourceMediaType !== "movie" || targetMediaType !== "tv")) ||
      (crossType && hasSeasonNumber !== hasEpisodeNumber) ||
      (crossTypeEpisode && hasEpisodeCoordinates && (
        sourceMediaType !== "movie" || targetMediaType !== "tv" ||
        !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 1000 ||
        !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10000
      ))) {
    return response.status(400).json({
      code: "invalid_catalog_merge",
      message: "Két különböző, összevonható adatlapot válassz ki."
    });
  }

  try {
    const sourceExists = await db.get(
      "SELECT record_json FROM catalog_titles WHERE media_type = ? AND tmdb_id = ?",
      [sourceMediaType, sourceTmdbId]
    );
    if (!sourceExists) {
      return response.status(404).json({
        code: "catalog_title_not_found",
        message: "A beolvasztandó adatlap már nem található."
      });
    }
    if (crossTypeEpisode && hasEpisodeCoordinates) {
      const sourceRecord = JSON.parse(sourceExists.record_json);
      const parsedEpisode = parseVideaTitle(sourceRecord.title);
      const namedEpisode = parseCatalogSeriesEpisodeTitle(sourceRecord.title);
      const namedEpisodeMatches = namedEpisode &&
        normalizedCatalogTitle(typeof body.episodeTitle === "string" ? body.episodeTitle : "") ===
          normalizedCatalogTitle(namedEpisode.episodeTitle) &&
        (!namedEpisode.hasExplicitCoordinates ||
          (namedEpisode.seasonNumber === seasonNumber &&
           namedEpisode.episodeNumber === episodeNumber));
      const numberedEpisodeMatches = parsedEpisode?.mediaType === "tv" &&
        parsedEpisode.seasonNumber === seasonNumber &&
        parsedEpisode.episodeNumber === episodeNumber;
      if (sourceRecord.isCustom !== true || (!numberedEpisodeMatches && !namedEpisodeMatches)) {
        return response.status(400).json({
          code: "invalid_catalog_episode_merge",
          message: "Eltérő típusú adatlap csak felismert, egyértelmű sorozatepizódként vonható össze."
        });
      }
    } else if (crossTypeSeriesTitle) {
      const sourceRecord = JSON.parse(sourceExists.record_json);
      if (sourceRecord.isCustom !== true) {
        return response.status(400).json({
          code: "invalid_catalog_series_merge",
          message: "Eltérő típusú adatlap csak saját, egyértelmű sorozatcímhez tartozó videóként vonható össze."
        });
      }
    }

    let tmdbTargetRecord = null;
    const targetExists = await db.get(
      "SELECT record_json FROM catalog_titles WHERE media_type = ? AND tmdb_id = ?",
      [targetMediaType, targetTmdbId]
    );
    const existingTargetRecord = targetExists ? JSON.parse(targetExists.record_json) : null;
    const targetNeedsArtwork = existingTargetRecord &&
      !existingTargetRecord.posterPath && !existingTargetRecord.backdropPath;
    if (!targetExists || targetNeedsArtwork) {
      const details = await requestTmdb(`${targetMediaType}/${targetTmdbId}`);
      let posterPath = details.poster_path || "";
      let backdropPath = details.backdrop_path || "";
      if (!posterPath && !backdropPath) {
        const artwork = await requestArtwork(targetMediaType, targetTmdbId);
        posterPath = artwork.posterPath || "";
        backdropPath = artwork.backdropPath || "";
      }
      const releaseDate = details.release_date || details.first_air_date || "";
      tmdbTargetRecord = normalizeCatalogRecord({
        title: details.title || details.name || "",
        year: /^\d{4}/.test(releaseDate) ? releaseDate.slice(0, 4) : "",
        genres: (details.genres || []).map((item) => item.name).filter(Boolean),
        rating: Number.isFinite(Number(details.vote_average)) && Number(details.vote_average) > 0
          ? Number(details.vote_average).toFixed(1).replace(".", ",") : "—",
        description: details.overview || "",
        posterPath,
        backdropPath,
        seasons: targetMediaType === "tv" ? (details.seasons || []).map((season) => ({
          name: season.name || "",
          seasonNumber: season.season_number,
          episodeCount: season.episode_count || 0,
          airDate: season.air_date || "",
          posterPath: season.poster_path || "",
          episodes: []
        })) : []
      }, targetMediaType, targetTmdbId);
      if (!tmdbTargetRecord.posterPath && !tmdbTargetRecord.backdropPath) {
        return response.status(400).json({
          code: "catalog_merge_target_requires_artwork",
          message: "A TMDB-adatlapon nem található poszter vagy háttérkép."
        });
      }
    }
    if (crossTypeSeriesTitle) {
      const sourceRecord = JSON.parse(sourceExists.record_json);
      const targetTitle = existingTargetRecord?.title || tmdbTargetRecord?.title || "";
      if (!isCatalogSeriesTitlePrefix(sourceRecord.title, targetTitle)) {
        return response.status(400).json({
          code: "invalid_catalog_series_merge",
          message: "A forrás címének meg kell egyeznie a sorozat címével, vagy azzal kell kezdődnie."
        });
      }
    }
    if (crossTypeEpisode) {
      const sourceRecord = JSON.parse(sourceExists.record_json);
      const namedEpisode = parseCatalogSeriesEpisodeTitle(sourceRecord.title);
      if (namedEpisode) {
        const targetTitle = existingTargetRecord?.title || tmdbTargetRecord?.title || "";
        if (!isCatalogSeriesTitlePrefix(namedEpisode.seriesTitle, targetTitle)) {
          return response.status(400).json({
            code: "invalid_catalog_episode_merge",
            message: "A videóban szereplő sorozatcím nem egyezik a megmaradó sorozattal."
          });
        }
      }
    }

    const result = await db.transaction(async (transaction) => {
      const lock = db.driver === "mysql" ? " FOR UPDATE" : "";
      let titles = await transaction.all(`
        SELECT media_type, tmdb_id, title, record_json
        FROM catalog_titles
        WHERE (media_type = ? AND tmdb_id = ?) OR (media_type = ? AND tmdb_id = ?)${lock}
      `, [targetMediaType, targetTmdbId, sourceMediaType, sourceTmdbId]);
      let target = titles.find((row) =>
        row.media_type === targetMediaType && Number(row.tmdb_id) === targetTmdbId);
      const source = titles.find((row) =>
        row.media_type === sourceMediaType && Number(row.tmdb_id) === sourceTmdbId);
      if (!source) return { error: "catalog_title_not_found" };
      if (request.expectedSource &&
          !isDeepStrictEqual(JSON.parse(source.record_json), request.expectedSource)) {
        return { error: "catalog_merge_source_changed" };
      }
      if (!target && tmdbTargetRecord && request.expectedTarget &&
          (normalizedCatalogTitle(tmdbTargetRecord.title) !== normalizedCatalogTitle(request.expectedTarget.title) ||
           (request.expectedTarget.year && tmdbTargetRecord.year &&
            request.expectedTarget.year !== tmdbTargetRecord.year))) {
        return { error: "catalog_merge_target_changed" };
      }
      if (!target && tmdbTargetRecord) {
        const addedAt = new Date().toISOString();
        const insert = db.driver === "mysql"
          ? `INSERT INTO catalog_titles (media_type, tmdb_id, title, record_json, added_at, added_by)
             VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE tmdb_id = VALUES(tmdb_id)`
          : `INSERT INTO catalog_titles (media_type, tmdb_id, title, record_json, added_at, added_by)
             VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(media_type, tmdb_id) DO NOTHING`;
        await transaction.run(insert, [
          targetMediaType, targetTmdbId, tmdbTargetRecord.title,
          JSON.stringify(tmdbTargetRecord), addedAt, request.user.id
        ]);
        titles = await transaction.all(`
          SELECT media_type, tmdb_id, title, record_json
          FROM catalog_titles
          WHERE (media_type = ? AND tmdb_id = ?) OR (media_type = ? AND tmdb_id = ?)${lock}
        `, [targetMediaType, targetTmdbId, sourceMediaType, sourceTmdbId]);
        target = titles.find((row) =>
          row.media_type === targetMediaType && Number(row.tmdb_id) === targetTmdbId);
      }
      if (!target) return { error: "catalog_title_not_found" };

      let targetRecord = normalizeCatalogRecord(
        JSON.parse(target.record_json), targetMediaType, targetTmdbId
      );
      if (request.expectedTarget &&
          (normalizedCatalogTitle(targetRecord.title) !== normalizedCatalogTitle(request.expectedTarget.title) ||
           (request.expectedTarget.year && targetRecord.year &&
            request.expectedTarget.year !== targetRecord.year))) {
        return { error: "catalog_merge_target_changed" };
      }
      const sourceRecord = normalizeCatalogRecord(
        JSON.parse(source.record_json), sourceMediaType, sourceTmdbId
      );
      if (tmdbTargetRecord) {
        targetRecord = mergeCatalogRecords(targetRecord, tmdbTargetRecord, targetMediaType, targetTmdbId);
      }
      if (!targetRecord.posterPath && !targetRecord.backdropPath) {
        return { error: "catalog_merge_target_requires_artwork" };
      }
      if (crossTypeSeriesTitle &&
          !isCatalogSeriesTitlePrefix(sourceRecord.title, targetRecord.title)) {
        return { error: "invalid_catalog_series_merge" };
      }
      const sourceNamedEpisode = crossTypeEpisode
        ? parseCatalogSeriesEpisodeTitle(sourceRecord.title) : null;
      const sourceRecordForMerge = crossTypeEpisode ? {
        ...sourceRecord,
        seasons: mergeCatalogRecordSeasons(sourceRecord.seasons, [{
          name: seasonNumber === 0 ? "Különkiadások" : `${seasonNumber}. évad`,
          seasonNumber,
          episodeCount: 1,
          episodes: [{
            episodeNumber,
            name: sourceNamedEpisode?.episodeTitle || `${episodeNumber}. rész`
          }]
        }])
      } : sourceRecord;
      const mergedRecord = mergeCatalogRecords(
        targetRecord, sourceRecordForMerge, targetMediaType, targetTmdbId
      );
      const sourceSeasonCount = sourceRecordForMerge.seasons?.length || 0;
      const sourceEpisodeCount = (sourceRecordForMerge.seasons || []).reduce(
        (count, season) => count + (season.episodes?.length || 0), 0
      );
      const targetSeasonCount = targetRecord.seasons?.length || 0;
      const targetEpisodeCount = (targetRecord.seasons || []).reduce(
        (count, season) => count + (season.episodes?.length || 0), 0
      );
      const counts = {
        linksMoved: 0,
        duplicateLinksRemoved: 0,
        favoritesMerged: 0,
        watchProgressMerged: 0,
        watchedEpisodesMerged: 0,
        activePlaybacksUpdated: 0,
        deviceCommandsUpdated: 0
      };

      const sourceLinks = await transaction.all(
        "SELECT id, url_hash, season_number, episode_number FROM media_links WHERE media_type = ? AND tmdb_id = ?",
        [sourceMediaType, sourceTmdbId]
      );
      for (const link of sourceLinks) {
        const duplicate = await transaction.get(
          "SELECT id FROM media_links WHERE media_type = ? AND tmdb_id = ? AND url_hash = ?",
          [targetMediaType, targetTmdbId, link.url_hash]
        );
        if (duplicate) {
          if (crossTypeEpisode) {
            await transaction.run(
              "UPDATE media_links SET season_number = ?, episode_number = ?, title = ? WHERE id = ?",
              [seasonNumber, episodeNumber, mergedRecord.title, duplicate.id]
            );
          } else if (crossTypeSeriesTitle) {
            await transaction.run(
              "UPDATE media_links SET season_number = NULL, episode_number = NULL, title = ? WHERE id = ?",
              [mergedRecord.title, duplicate.id]
            );
          }
          await transaction.run("DELETE FROM media_links WHERE id = ?", [link.id]);
          counts.duplicateLinksRemoved++;
        } else {
          await transaction.run(
            `UPDATE media_links
             SET media_type = ?, tmdb_id = ?, title = ?, season_number = ?, episode_number = ?
             WHERE id = ?`,
            [
              targetMediaType, targetTmdbId, mergedRecord.title,
              crossTypeEpisode ? seasonNumber : crossTypeSeriesTitle ? null : link.season_number,
              crossTypeEpisode ? episodeNumber : crossTypeSeriesTitle ? null : link.episode_number,
              link.id
            ]
          );
          counts.linksMoved++;
        }
      }

      const sourceFavorites = await transaction.all(`
        SELECT user_id, record_json, saved_at
        FROM favorites
        WHERE media_type = ? AND tmdb_id = ?
      `, [sourceMediaType, sourceTmdbId]);
      for (const favorite of sourceFavorites) {
        const existing = await transaction.get(`
          SELECT record_json, saved_at
          FROM favorites
          WHERE user_id = ? AND media_type = ? AND tmdb_id = ?
        `, [favorite.user_id, targetMediaType, targetTmdbId]);
        const sourceFavoriteRecord = JSON.parse(favorite.record_json);
        if (!existing) {
          await transaction.run(`
            UPDATE favorites
            SET media_type = ?, tmdb_id = ?, record_json = ?
            WHERE user_id = ? AND media_type = ? AND tmdb_id = ?
          `, [
            targetMediaType, targetTmdbId, JSON.stringify({
              ...mergedRecord,
              listStatus: sourceFavoriteRecord.listStatus || "want-to-watch"
            }), favorite.user_id, sourceMediaType, sourceTmdbId
          ]);
        } else {
          const targetFavoriteRecord = JSON.parse(existing.record_json);
          await transaction.run(`
            UPDATE favorites SET record_json = ?, saved_at = ?
            WHERE user_id = ? AND media_type = ? AND tmdb_id = ?
          `, [
            JSON.stringify({
              ...mergedRecord,
              listStatus: mergedFavoriteStatus(targetFavoriteRecord, sourceFavoriteRecord)
            }),
            laterTimestamp(existing.saved_at, favorite.saved_at),
            favorite.user_id, targetMediaType, targetTmdbId
          ]);
          await transaction.run(
            "DELETE FROM favorites WHERE user_id = ? AND media_type = ? AND tmdb_id = ?",
            [favorite.user_id, sourceMediaType, sourceTmdbId]
          );
        }
        counts.favoritesMerged++;
      }

      const sourceProgressRows = await transaction.all(`
        SELECT user_id, season_number, episode_number, position_seconds, updated_at
        FROM watch_progress
        WHERE media_type = ? AND tmdb_id = ?
      `, [sourceMediaType, sourceTmdbId]);
      for (const progress of sourceProgressRows) {
        const existing = await transaction.get(`
          SELECT season_number, episode_number, position_seconds, updated_at
          FROM watch_progress
          WHERE user_id = ? AND media_type = ? AND tmdb_id = ?
        `, [progress.user_id, targetMediaType, targetTmdbId]);
        if (!existing) {
          await transaction.run(`
            UPDATE watch_progress
            SET media_type = ?, tmdb_id = ?, title = ?, season_number = ?, episode_number = ?, record_json = ?
            WHERE user_id = ? AND media_type = ? AND tmdb_id = ?
          `, [
            targetMediaType, targetTmdbId, mergedRecord.title,
            crossTypeEpisode ? seasonNumber
              : crossTypeSeriesTitle ? null : progress.season_number,
            crossTypeEpisode ? episodeNumber
              : crossTypeSeriesTitle ? null : progress.episode_number,
            JSON.stringify(mergedRecord), progress.user_id, sourceMediaType, sourceTmdbId
          ]);
        } else {
          const newest = timestampIsLater(progress.updated_at, existing.updated_at) ? progress : existing;
          const sourceProgressIsNewer = timestampIsLater(progress.updated_at, existing.updated_at);
          await transaction.run(`
            UPDATE watch_progress
            SET title = ?, season_number = ?, episode_number = ?, position_seconds = ?,
                record_json = ?, updated_at = ?
            WHERE user_id = ? AND media_type = ? AND tmdb_id = ?
          `, [
            mergedRecord.title,
            crossTypeEpisode && sourceProgressIsNewer ? seasonNumber
              : crossTypeSeriesTitle && sourceProgressIsNewer ? null : newest.season_number,
            crossTypeEpisode && sourceProgressIsNewer ? episodeNumber
              : crossTypeSeriesTitle && sourceProgressIsNewer ? null : newest.episode_number,
            newest.position_seconds, JSON.stringify(mergedRecord), newest.updated_at,
            progress.user_id, targetMediaType, targetTmdbId
          ]);
          await transaction.run(
            "DELETE FROM watch_progress WHERE user_id = ? AND media_type = ? AND tmdb_id = ?",
            [progress.user_id, sourceMediaType, sourceTmdbId]
          );
        }
        counts.watchProgressMerged++;
      }

      const sourceEpisodes = sourceMediaType === "tv" ? await transaction.all(`
        SELECT user_id, season_number, episode_number, watched_at
        FROM watched_episodes
        WHERE media_type = 'tv' AND tmdb_id = ?
      `, [sourceTmdbId]) : [];
      for (const episode of sourceEpisodes) {
        const existing = await transaction.get(`
          SELECT watched_at FROM watched_episodes
          WHERE user_id = ? AND media_type = 'tv' AND tmdb_id = ?
            AND season_number = ? AND episode_number = ?
        `, [episode.user_id, targetTmdbId, episode.season_number, episode.episode_number]);
        if (existing) {
          await transaction.run(`
            UPDATE watched_episodes SET watched_at = ?
            WHERE user_id = ? AND media_type = 'tv' AND tmdb_id = ?
              AND season_number = ? AND episode_number = ?
          `, [
            laterTimestamp(existing.watched_at, episode.watched_at),
            episode.user_id, targetTmdbId, episode.season_number, episode.episode_number
          ]);
        } else {
          await transaction.run(`
            INSERT INTO watched_episodes
              (user_id, media_type, tmdb_id, season_number, episode_number, watched_at)
            VALUES (?, 'tv', ?, ?, ?, ?)
          `, [
            episode.user_id, targetTmdbId, episode.season_number,
            episode.episode_number, episode.watched_at
          ]);
        }
        await transaction.run(`
          DELETE FROM watched_episodes
          WHERE user_id = ? AND media_type = 'tv' AND tmdb_id = ?
            AND season_number = ? AND episode_number = ?
        `, [episode.user_id, sourceTmdbId, episode.season_number, episode.episode_number]);
        counts.watchedEpisodesMerged++;
      }

      const playbackUpdate = await transaction.run(
        "UPDATE active_playbacks SET media_type = ?, tmdb_id = ? WHERE media_type = ? AND tmdb_id = ?",
        [targetMediaType, targetTmdbId, sourceMediaType, sourceTmdbId]
      );
      counts.activePlaybacksUpdated = playbackUpdate.changes;

      const now = Date.now();
      const queuedCommands = await transaction.all(
        "SELECT id, command_json FROM device_commands WHERE expires_at > ?",
        [now]
      );
      for (const queued of queuedCommands) {
        const command = JSON.parse(queued.command_json);
        if (command.mediaType === sourceMediaType && Number(command.tmdbId) === sourceTmdbId) {
          command.mediaType = targetMediaType;
          command.tmdbId = targetTmdbId;
          if (crossTypeEpisode) {
            command.type = "play-episode";
            command.seasonNumber = seasonNumber;
            command.episodeNumber = episodeNumber;
          } else if (crossTypeSeriesTitle) {
            command.type = "open-title";
            delete command.seasonNumber;
            delete command.episodeNumber;
          }
          await transaction.run(
            "UPDATE device_commands SET command_json = ? WHERE id = ?",
            [JSON.stringify(command), queued.id]
          );
          counts.deviceCommandsUpdated++;
        }
      }

      await transaction.run(`
        UPDATE catalog_titles SET title = ?, record_json = ?
        WHERE media_type = ? AND tmdb_id = ?
      `, [mergedRecord.title, JSON.stringify(mergedRecord), targetMediaType, targetTmdbId]);
      await transaction.run(
        "DELETE FROM catalog_titles WHERE media_type = ? AND tmdb_id = ?",
        [sourceMediaType, sourceTmdbId]
      );
      return {
        title: mergedRecord,
        counts,
        targetSeasonCount,
        targetEpisodeCount,
        sourceSeasonCount,
        sourceEpisodeCount
      };
    });

    if (result.error === "catalog_title_not_found") {
      return response.status(404).json({
        code: result.error,
        message: "A megtartandó vagy az összeolvasztandó adatlap már nem található."
      });
    }
    if (result.error === "catalog_merge_target_requires_artwork") {
      return response.status(400).json({
        code: result.error,
        message: "A megmaradó adatlapnak poszterrel vagy háttérképpel kell rendelkeznie."
      });
    }
    if (result.error === "catalog_merge_source_changed") {
      return response.status(409).json({
        code: result.error,
        message: "A forrásadatlap a keresés óta megváltozott; az összevonás kimaradt."
      });
    }
    if (result.error === "catalog_merge_target_changed") {
      return response.status(409).json({
        code: result.error,
        message: "A céladatlap a keresés óta megváltozott; az összevonás kimaradt."
      });
    }
    if (result.error === "invalid_catalog_series_merge") {
      return response.status(400).json({
        code: result.error,
        message: "A forrás címének a megmaradó sorozat címével kell kezdődnie."
      });
    }
    logServerEvent("info", "catalog_titles_merged", {
      mediaType: targetMediaType,
      sourceMediaType,
      targetMediaType,
      targetTmdbId,
      sourceTmdbId,
      targetSeasonCount: result.targetSeasonCount,
      targetEpisodeCount: result.targetEpisodeCount,
      sourceSeasonCount: result.sourceSeasonCount,
      sourceEpisodeCount: result.sourceEpisodeCount,
      mergedSeasonCount: result.title.seasons.length,
      mergedEpisodeCount: result.title.seasons.reduce(
        (count, season) => count + season.episodes.length, 0
      ),
      ...result.counts
    });
    response.json({ title: result.title, counts: result.counts });
  } catch (error) {
    next(error);
  }
}

app.post("/api/admin/catalog/merge", requireAdmin, mergeCatalogTitle);

let catalogMergeJob = null;

async function invokeCatalogHandler(handler, request) {
  let status = 200;
  let body;
  const response = {
    set() { return this; },
    status(value) { status = value; return this; },
    json(value) { body = value; return this; }
  };
  await handler(request, response, (error) => { throw error; });
  if (status >= 400) throw new Error(body?.message || `HTTP ${status}`);
  if (body === undefined) throw new Error("Az összevonási művelet nem adott választ.");
  return body;
}

async function catalogMergeRequest(pathname) {
  const url = new URL(pathname, "http://localhost");
  if (url.pathname === "/search") {
    return invokeCatalogHandler(searchCatalog, {
      query: Object.fromEntries(url.searchParams)
    });
  }
  const season = url.pathname.match(/^\/details\/tv\/(\d+)\/seasons\/(\d+)$/);
  if (season) {
    return invokeCatalogHandler(getSeasonDetails, {
      params: { tmdbId: season[1], seasonNumber: season[2] }
    });
  }
  const details = url.pathname.match(/^\/details\/tv\/(\d+)$/);
  if (details) {
    return invokeCatalogHandler(getTitleDetails, {
      params: { mediaType: "tv", tmdbId: details[1] }
    });
  }
  throw new Error("Ismeretlen összevonási kérés.");
}

function logCatalogMergeJob(job, event, details = {}) {
  const entry = { sequence: ++job.eventSequence, time: new Date().toISOString(), event, ...details };
  job.events.push(entry);
  if (job.events.length > 100) job.events.shift();
  logServerEvent(event === "failed" || event === "merge_failed" ? "warn" : "info",
    `catalog_auto_merge_${event}`, { jobId: job.id, ...details });
}

function checkCatalogMergeCancellation(job) {
  if (job.cancelRequested) {
    const error = new Error("Az adminisztrátor megszakította a folyamatot.");
    error.code = "catalog_merge_cancelled";
    throw error;
  }
}

async function runCatalogMergeJob(job, actor) {
  try {
    logCatalogMergeJob(job, "started", { actorId: actor.id });
    const rows = await db.all("SELECT record_json FROM catalog_titles ORDER BY added_at DESC");
    const titles = rows.map((row) => JSON.parse(row.record_json));
    const { planCatalogMerges } = createCatalogMergeTools(catalogMergeRequest);
    const { plan, skipped, total } = await planCatalogMerges(titles, (progress) => {
      checkCatalogMergeCancellation(job);
      if (progress.stage === "search") {
        job.current = progress.current;
        job.total = progress.total;
      }
      logCatalogMergeJob(job, progress.stage, progress);
    });
    checkCatalogMergeCancellation(job);
    job.total = total;
    job.skipped = skipped.length;
    job.skippedExamples = skipped.slice(0, 10);
    job.planned = plan.length;
    job.phase = "merging";
    job.current = 0;
    logCatalogMergeJob(job, "plan_ready", {
      total, planned: plan.length, skipped: skipped.length
    });
    for (const [index, item] of plan.entries()) {
      checkCatalogMergeCancellation(job);
      const { source, target, episode, episodeTitle } = item;
      job.current = index + 1;
      logCatalogMergeJob(job, "merging", {
        current: job.current, total: plan.length, source: source.title, target: target.title
      });
      try {
        const result = await invokeCatalogHandler(mergeCatalogTitle, {
          user: actor,
          expectedSource: source,
          expectedTarget: target,
          body: {
            mediaType: target.mediaType,
            sourceMediaType: source.mediaType,
            targetMediaType: target.mediaType,
            targetTmdbId: target.tmdbId,
            sourceTmdbId: source.tmdbId,
            seasonNumber: episode?.seasonNumber,
            episodeNumber: episode?.episodeNumber,
            episodeTitle: episodeTitle || undefined
          }
        });
        job.merged++;
        job.mappings.push({ sourceKey: source.key, title: result.title });
        logCatalogMergeJob(job, "merged", {
          source: source.title, target: result.title.title, counts: result.counts
        });
      } catch (error) {
        const message = safeLogErrorMessage(error);
        if (/TMDB API hibát jelzett \(404\)/iu.test(message)) {
          job.skipped++;
          if (job.skippedExamples.length < 10) {
            job.skippedExamples.push({
              title: source.title,
              reason: "A megmaradó TMDB-adatlap már nem érhető el"
            });
          }
          logCatalogMergeJob(job, "skipped", {
            title: source.title,
            reason: "TMDB-adatlap nem található (404)"
          });
          continue;
        }
        job.failed++;
        if (job.failureExamples.length < 10) job.failureExamples.push({ title: source.title, message });
        logCatalogMergeJob(job, "merge_failed", { source: source.title, message });
      }
    }
    checkCatalogMergeCancellation(job);
    job.phase = "completed";
    job.finishedAt = new Date().toISOString();
    logCatalogMergeJob(job, "completed", {
      merged: job.merged, skipped: job.skipped, failed: job.failed
    });
    await recordAdminAudit(actor, "catalog.auto_merge", job.id,
      `${job.merged} összevonva, ${job.skipped} kihagyva, ${job.failed} sikertelen`);
  } catch (error) {
    job.phase = error.code === "catalog_merge_cancelled" ? "cancelled" : "failed";
    job.finishedAt = new Date().toISOString();
    job.error = safeLogErrorMessage(error);
    logCatalogMergeJob(job, job.phase, { message: job.error, merged: job.merged });
    if (job.phase === "cancelled") {
      try {
        await recordAdminAudit(actor, "catalog.auto_merge_cancelled", job.id,
          `${job.merged} összevonva a megszakítás előtt`);
      } catch (auditError) {
        logServerEvent("error", "catalog_auto_merge_audit_failed", {
          jobId: job.id, error: safeLogErrorMessage(auditError)
        });
      }
    }
  }
}

app.get("/api/admin/catalog/merge/auto", requireAdmin, (request, response) => {
  response.set("Cache-Control", "no-store");
  response.json({ job: catalogMergeJob });
});

app.post("/api/admin/catalog/merge/auto/cancel", requireAdmin, (request, response) => {
  if (!catalogMergeJob || !["searching", "merging"].includes(catalogMergeJob.phase)) {
    return response.status(409).json({ message: "Nem fut megszakítható összevonás." });
  }
  if (!catalogMergeJob.cancelRequested) {
    catalogMergeJob.cancelRequested = true;
    logCatalogMergeJob(catalogMergeJob, "cancellation_requested", { actorId: request.user.id });
  }
  response.status(202).json({ job: catalogMergeJob });
});

app.post("/api/admin/catalog/merge/auto", requireAdmin, (request, response) => {
  if (catalogMergeJob && ["searching", "merging"].includes(catalogMergeJob.phase)) {
    return response.status(409).json({
      code: "catalog_merge_in_progress",
      message: "Már fut egy automatikus összevonás."
    });
  }
  catalogMergeJob = {
    id: crypto.randomUUID(),
    phase: "searching",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    current: 0,
    total: 0,
    planned: 0,
    merged: 0,
    skipped: 0,
    failed: 0,
    cancelRequested: false,
    skippedExamples: [],
    failureExamples: [],
    mappings: [],
    eventSequence: 0,
    events: []
  };
  void runCatalogMergeJob(catalogMergeJob, request.user);
  response.status(202).json({ job: catalogMergeJob });
});

app.post("/api/admin/catalog/custom", requireAdmin, async (request, response) => {
  const body = request.body || {};
  const mediaType = body.mediaType;
  const record = body.record;
  if (!["movie", "tv"].includes(mediaType) ||
      !record || typeof record.title !== "string" || !record.title.trim() ||
      record.title.length > 300 || /[\u0000-\u001f\u007f]/.test(record.title)) {
    return response.status(400).json({
      code: "invalid_custom_catalog_title",
      message: "Adj meg egy érvényes saját film- vagy sorozatcímet."
    });
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const tmdbId = 8_000_000_000_000_000 + crypto.randomBytes(6).readUIntBE(0, 6);
    const exists = await db.get(
      "SELECT 1 FROM catalog_titles WHERE media_type = ? AND tmdb_id = ?",
      [mediaType, tmdbId]
    );
    if (exists) continue;
    const title = normalizeCatalogRecord({ ...record, isCustom: true }, mediaType, tmdbId);
    try {
      await db.run(`
        INSERT INTO catalog_titles (media_type, tmdb_id, title, record_json, added_at, added_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [
        mediaType, tmdbId, title.title, JSON.stringify(title),
        new Date().toISOString(), request.user.id
      ]);
      response.status(201).json({ title });
      return;
    } catch (error) {
      if (error.code !== "SQLITE_CONSTRAINT_PRIMARYKEY" &&
          error.code !== "SQLITE_CONSTRAINT_UNIQUE" &&
          error.code !== "ER_DUP_ENTRY") throw error;
    }
  }
  response.status(503).json({
    code: "custom_catalog_id_unavailable",
    message: "Nem sikerült egyedi azonosítót létrehozni. Próbáld újra."
  });
});

app.post("/api/admin/videa/import", requireAdmin, videaImportRateLimit, async (request, response, next) => {
  const channelUrl = normalizeVideaChannelUrl(request.body?.channelUrl);
  const startPage = request.body?.startPage === undefined ? 1 : Number(request.body.startPage);
  const requestId = response.locals.requestId;
  if (!channelUrl || !Number.isSafeInteger(startPage) || startPage < 1 || startPage > 10000) {
    return response.status(400).json({
      code: "invalid_videa_channel",
      message: "Adj meg egy nyilvános HTTPS Videa-csatornalinket és érvényes kezdő oldalszámot."
    });
  }
  const channel = new URL(channelUrl).pathname;
  logServerEvent("info", "videa_import_started", { requestId, channel, startPage });
  try {
    const result = await importVideaChannel(channelUrl, request.user.id, startPage, requestId);
    logServerEvent(result.failed ? "warn" : "info", "videa_import_completed", {
      requestId,
      channel,
      pagesRead: result.pagesRead,
      videosFound: result.videosFound,
      titlesCreated: result.titlesCreated,
      imported: result.imported,
      duplicates: result.duplicates,
      failed: result.failed,
      truncated: result.truncated,
      nextPage: result.nextPage
    });
    response.json(result);
  } catch (error) {
    logServerEvent(error.code === "videa_upstream" ? "warn" : "error", "videa_import_failed", {
      requestId,
      channel,
      startPage,
      errorCode: error.code || "internal_error"
    });
    if (error.code === "videa_upstream") {
      return response.status(502).json({ code: error.code, message: error.message });
    }
    next(error);
  }
});

app.get("/api/admin/video-links", requireAdmin, async (request, response) => {
  const mediaType = request.query.mediaType;
  const tmdbId = Number(request.query.tmdbId);
  const hasSeason = request.query.seasonNumber !== undefined;
  const hasEpisode = request.query.episodeNumber !== undefined;
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1) {
    return response.status(400).json({ code: "invalid_title", message: "Válassz egy érvényes filmet vagy sorozatot." });
  }
  if (hasSeason !== hasEpisode) {
    return response.status(400).json({ code: "invalid_episode", message: "Az évad és epizódszám együtt szükséges." });
  }
  let links;
  if (hasSeason) {
    const seasonNumber = Number(request.query.seasonNumber);
    const episodeNumber = Number(request.query.episodeNumber);
    if (mediaType !== "tv" || !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 ||
        !Number.isSafeInteger(episodeNumber) || episodeNumber < 1) {
      return response.status(400).json({ code: "invalid_episode", message: "Érvénytelen évad- vagy epizódszám." });
    }
    links = await db.all(`
      SELECT id, label, player_type, url, adblock_mode, season_number, episode_number, created_at
      FROM media_links
      WHERE media_type = ? AND tmdb_id = ? AND season_number = ? AND episode_number = ?
      ORDER BY id DESC
    `, [mediaType, tmdbId, seasonNumber, episodeNumber]);
  } else {
    links = await db.all(`
      SELECT id, label, player_type, url, adblock_mode, season_number, episode_number, created_at
      FROM media_links
      WHERE media_type = ? AND tmdb_id = ?
      ORDER BY id DESC
    `, [mediaType, tmdbId]);
  }
  response.json({ links: links.map(normalizeMediaLinkAdblock) });
});

app.get("/api/admin/source-directory", requireAdmin, async (request, response, next) => {
  try {
    const limit = Math.min(100, Math.max(25, Number(request.query.limit) || 100));
    const offset = Math.max(0, Number(request.query.offset) || 0);
    const sources = await db.all(`
      SELECT id, media_type, tmdb_id, season_number, episode_number, title, label, url, player_type, adblock_mode, created_at
      FROM media_links
      ORDER BY title, id DESC
      LIMIT ? OFFSET ?
    `, [limit, offset]);
    const count = await db.get("SELECT COUNT(*) AS total FROM media_links");
    response.set("Cache-Control", "no-store");
    response.json({
      sources: sources.map(normalizeMediaLinkAdblock),
      total: Number(count.total || 0),
      limit,
      offset
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/source-directory/normalize", requireAdmin, async (request, response, next) => {
  try {
    const sources = await db.all(`
      SELECT id, media_type, tmdb_id, season_number, episode_number, title, url
      FROM media_links
      ORDER BY id
    `);
    let normalized = 0;
    let skipped = 0;
    for (const sourceRow of sources) {
      const source = parseVideoSource(sourceRow.url);
      if (!source) {
        skipped++;
        continue;
      }
      const label = inferVideoSourceLabel(source.url);
      const hashInput = sourceRow.season_number === null
        ? source.url
        : `${source.url}\0${sourceRow.season_number}\0${sourceRow.episode_number}`;
      const urlHash = crypto.createHash("sha256").update(hashInput).digest("hex");
      try {
        await db.run(
          "UPDATE media_links SET url = ?, player_type = ?, label = ?, adblock_mode = 'auto', url_hash = ? WHERE id = ?",
          [source.url, source.playerType, label, urlHash, sourceRow.id]
        );
        normalized++;
      } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "ER_DUP_ENTRY") {
          skipped++;
          continue;
        }
        throw error;
      }
    }
    response.json({ ok: true, normalized, skipped });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/video-links", requireAdmin, async (request, response, next) => {
  const body = request.body || {};
  const mediaType = body.mediaType;
  const tmdbId = Number(body.tmdbId);
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const label = typeof body.label === "string" && body.label.trim()
    ? body.label.trim()
    : inferVideoSourceLabel(body.url);
  const adblockMode = normalizeAdblockMode(body.adblockMode, body.url);
  const hasSeason = body.seasonNumber !== undefined && body.seasonNumber !== null;
  const hasEpisode = body.episodeNumber !== undefined && body.episodeNumber !== null;
  const seasonNumber = hasSeason ? Number(body.seasonNumber) : null;
  const episodeNumber = hasEpisode ? Number(body.episodeNumber) : null;
  const source = parseVideoSource(body.url);
  if (source && isSameOriginSource(request, source.url) && new URL(source.url).pathname === "/player") {
    return response.status(400).json({
      code: "local_video_attach_required",
      message: "A saját videót a Saját videók részben add hozzá az adatlaphoz."
    });
  }
  if (!["movie", "tv"].includes(mediaType) || !Number.isSafeInteger(tmdbId) || tmdbId < 1 ||
      !title || title.length > 300 || label.length > 100 || !source || hasSeason !== hasEpisode ||
      (hasSeason && (mediaType !== "tv" || !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 ||
        !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || source.playerType !== "iframe" ||
        isSameOriginSource(request, source.url)))) {
    return response.status(400).json({
      code: "invalid_video_link",
      message: "Adj meg címet és HTTPS-linket; epizódforráshoz sorozat, évad, epizód és beágyazható weboldal-link szükséges."
    });
  }

  const hashInput = hasSeason ? `${source.url}\0${seasonNumber}\0${episodeNumber}` : source.url;
  const urlHash = crypto.createHash("sha256").update(hashInput).digest("hex");
  try {
    const result = await db.run(`
      INSERT INTO media_links
       (media_type, tmdb_id, season_number, episode_number, title, label, url, player_type, adblock_mode, url_hash, created_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      mediaType, tmdbId, seasonNumber, episodeNumber, title, label, source.url, source.playerType,
      adblockMode, urlHash, new Date().toISOString(), request.user.id
    ]);
    response.status(201).json({
      link: {
        id: result.insertId,
        mediaType,
        tmdbId,
        seasonNumber,
        episodeNumber,
        title,
        label,
        url: source.url,
        playerType: source.playerType,
        adblockMode
      }
    });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "ER_DUP_ENTRY") {
      return response.status(409).json({ code: "duplicate_video_link", message: "Ez a videólink már hozzá van adva ehhez a címhez." });
    }
    next(error);
  }
});

app.patch("/api/admin/video-links/:id", requireAdmin, async (request, response, next) => {
  const id = Number(request.params.id);
  const body = request.body || {};
  const source = parseVideoSource(body.url);
  const label = typeof body.label === "string" && body.label.trim()
    ? body.label.trim()
    : inferVideoSourceLabel(body.url);
  const adblockMode = normalizeAdblockMode(body.adblockMode, body.url);
  if (source && isSameOriginSource(request, source.url) && new URL(source.url).pathname === "/player") {
    return response.status(400).json({
      code: "local_video_attach_required",
      message: "A saját videót a Saját videók részben add hozzá az adatlaphoz."
    });
  }
  if (!Number.isSafeInteger(id) || id < 1 || !source || label.length > 100) {
    return response.status(400).json({ code: "invalid_video_link", message: "Adj meg egy érvényes HTTPS-linket és legfeljebb 100 karakteres nevet." });
  }

  try {
    const existing = await db.get(
      "SELECT media_type, tmdb_id, season_number, episode_number FROM media_links WHERE id = ?",
      [id]
    );
    if (!existing) return response.status(404).json({ code: "video_link_not_found", message: "A videólink nem található." });
    if (existing.episode_number !== null &&
        (source.playerType !== "iframe" || isSameOriginSource(request, source.url))) {
      return response.status(400).json({ code: "invalid_episode_source", message: "Epizódhoz beágyazható HTTPS-weboldal linkje szükséges." });
    }
    const hashInput = existing.season_number === null
      ? source.url
      : `${source.url}\0${existing.season_number}\0${existing.episode_number}`;
    const urlHash = crypto.createHash("sha256").update(hashInput).digest("hex");
    await db.run(
      "UPDATE media_links SET url = ?, player_type = ?, label = ?, adblock_mode = ?, url_hash = ? WHERE id = ?",
      [source.url, source.playerType, label, adblockMode, urlHash, id]
    );
    response.json({ ok: true });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "ER_DUP_ENTRY") {
      return response.status(409).json({ code: "duplicate_video_link", message: "Ez a link már hozzá van adva ehhez a címhez vagy epizódhoz." });
    }
    next(error);
  }
});

app.delete("/api/admin/video-links/:id", requireAdmin, async (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return response.status(400).json({ code: "invalid_video_link", message: "Érvénytelen videólink-azonosító." });
  }
  const result = await db.run("DELETE FROM media_links WHERE id = ?", [id]);
  if (!result.changes) {
    return response.status(404).json({ code: "video_link_not_found", message: "A videólink nem található." });
  }
  response.json({ ok: true });
});

app.patch("/api/admin/users/:id/role", requireAdmin, async (request, response) => {
  const id = Number(request.params.id);
  const role = request.body?.role;
  if (!Number.isSafeInteger(id) || id < 1 || !["user", "admin"].includes(role)) {
    return response.status(400).json({ code: "invalid_role", message: "Érvénytelen felhasználó vagy jogosultság." });
  }

  const result = await db.transaction(async (transaction) => {
    const target = await transaction.get(
      "SELECT id, email, role, display_name, email_notifications, created_at FROM users WHERE id = ?",
      [id]
    );
    if (!target) return { error: "not_found" };
    if (target.id === request.user.id && role !== "admin") return { error: "self_demotion" };
    if (target.role === "admin" && role !== "admin") {
      const { count } = await transaction.get("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");
      if (Number(count) < 2) return { error: "last_admin" };
    }
    await transaction.run("UPDATE users SET role = ? WHERE id = ?", [role, id]);
    return { user: { ...publicUser(target), role } };
  });
  if (result.error === "not_found") return response.status(404).json({ code: "user_not_found", message: "A felhasználó nem található." });
  if (result.error === "self_demotion" || result.error === "last_admin") {
    return response.status(409).json({ code: result.error, message: "Az utolsó adminfiók jogosultsága nem vonható vissza." });
  }
  await recordAdminAudit(request.user, "user.role", result.user.email, `Új szerepkör: ${role}`);
  response.json({ user: result.user });
});

app.use("/api", (request, response) => {
  const status = request.method === "GET" ? 404 : 405;
  if (status === 405) response.set("Allow", "GET, POST, PATCH, DELETE");
  response.status(status).json({
    code: status === 404 ? "not_found" : "method_not_allowed",
    message: status === 404 ? "Az API útvonal nem található." : "Ez a művelet nem támogatott."
  });
});

app.get("/tv/", (request, response, next) => {
  if (request.path === "/tv/") return response.redirect(308, "/tv");
  next();
});

app.use((request, response, next) => {
  const filename = STATIC_FILES.get(request.path);
  if (!filename) return next();
  const cacheControl = filename.endsWith(".js") || filename === "index.html"
    ? "no-cache"
    : filename === "styles.css"
      ? "public, max-age=300, stale-while-revalidate=86400"
    : request.path === "/icon.svg"
      ? "public, max-age=86400"
      : "public, max-age=3600";
  response.set("Cache-Control", cacheControl);
  response.sendFile(path.join(ROOT, filename), (error) => {
    if (error) next(error);
  });
});

app.use((request, response) => {
  response.status(404).type("text/plain").send("Not found");
});

app.use((error, request, response, next) => {
  if (response.headersSent) return next(error);
  if (!error.status || error.status >= 500) {
    logServerEvent("error", "request_failed", {
      requestId: response.locals.requestId || null,
      method: request.method,
      path: request.path,
      status: error.status || 500,
      errorCode: error.code || "server_error",
      errorName: error.name || "Error",
      errorMessage: safeLogErrorMessage(error)
    });
  }
  response.status(error.status || 500).json({
    code: error.code || "server_error",
    message: error.message || "Nem sikerült feldolgozni a kérést."
  });
});

async function initializeAdmin() {
  const email = (process.env.ADMIN_EMAIL || "kellacsati@gmail.com").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";
  const resetToken = process.env.ADMIN_PASSWORD_RESET_TOKEN || "";
  if (!validEmail(email)) throw new Error("ADMIN_EMAIL must be a valid email address.");
  if (!password) {
    console.warn("Admin bootstrap is waiting for ADMIN_PASSWORD in .env.");
    return;
  }
  if (password.length < 12 || password.length > 128) {
    throw new Error("ADMIN_PASSWORD must contain between 12 and 128 characters.");
  }

  if (resetToken) {
    if (resetToken.length < 32 || resetToken.length > 256) {
      throw new Error("ADMIN_PASSWORD_RESET_TOKEN must contain between 32 and 256 characters.");
    }
    const resetTokenHash = hashSessionToken(resetToken);
    const resetApplied = await db.transaction(async (transaction) => {
      const usedToken = await transaction.get(
        "SELECT token_hash FROM admin_password_resets WHERE token_hash = ?",
        [resetTokenHash]
      );
      if (usedToken) return false;

      const existing = await transaction.get("SELECT id FROM users WHERE email = ?", [email]);
      const { salt, hash } = await passwordHash(password);
      if (existing) {
        await transaction.run(
          "UPDATE users SET password_salt = ?, password_hash = ?, role = 'admin' WHERE id = ?",
          [salt, hash, existing.id]
        );
        await transaction.run("DELETE FROM sessions WHERE user_id = ?", [existing.id]);
      } else {
        await transaction.run(`
          INSERT INTO users (email, password_salt, password_hash, role, created_at)
          VALUES (?, ?, ?, 'admin', ?)
        `, [email, salt, hash, new Date().toISOString()]);
      }
      await transaction.run(
        "INSERT INTO admin_password_resets (token_hash, created_at) VALUES (?, ?)",
        [resetTokenHash, new Date().toISOString()]
      );
      return true;
    });
    logServerEvent("info", "admin_password_reset", { applied: resetApplied });
    return;
  }

  const existing = await db.get("SELECT id, role FROM users WHERE email = ?", [email]);
  if (existing) {
    if (existing.role !== "admin") {
      await db.run("UPDATE users SET role = 'admin' WHERE id = ?", [existing.id]);
    }
  } else {
    const { salt, hash } = await passwordHash(password);
    await db.run(`
      INSERT INTO users (email, password_salt, password_hash, role, created_at)
      VALUES (?, ?, ?, 'admin', ?)
    `, [email, salt, hash, new Date().toISOString()]);
  }
  logServerEvent("info", "admin_account_configured", { created: !existing });
}

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("PORT must be a valid TCP port between 1 and 65535.");
}

db.initialize().then(initializeAdmin).then(() => mysqlBackup.initialize()).then(() => {
  localVideosRouter.startFolderScanner();
  const server = app.listen(PORT, HOST, () => {
    logServerEvent("info", "server_started", {
      host: HOST,
      port: PORT,
      nodeVersion: process.version,
      database: db.driver,
      tmdbConfigured: Boolean(TMDB_ACCESS_TOKEN),
      publicBaseUrlConfigured: Boolean(PUBLIC_BASE_URL)
    });
  });
  roomSignalingRouter.attach(server);
  server.requestTimeout = 24 * 60 * 60 * 1000;
}).catch((error) => {
  logServerEvent("error", "server_initialization_failed", {
    errorCode: error.code || "initialization_error",
    errorName: error.name || "Error",
    errorMessage: safeLogErrorMessage(error)
  });
  db.close().catch((closeError) => {
    logServerEvent("error", "database_close_failed", {
      errorCode: closeError.code || "database_close_error",
      errorName: closeError.name || "Error",
      errorMessage: safeLogErrorMessage(closeError)
    });
  });
  process.exitCode = 1;
});
