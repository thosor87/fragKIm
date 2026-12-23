import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { config } from "./config.js";
import { makeRateLimiter } from "./rate-limit.js";

const COOKIE = "fragkim_session";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 Tage

// Umami: anonymes, cookieless Webanalyse, selbst gehostet (analytics.lilapixel.de)
const UMAMI_SCRIPT = `<script defer src="https://analytics.lilapixel.de/script.js" data-website-id="80b5fe08-2b0d-4c67-8c46-6d814f42d2ae"></script>`;

function tokenFromPassword(pw: string): string {
  return createHash("sha256").update(pw).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// Pfade, die Linkvorschau-Scraper, Browser-Tabs und PWA-Installer abrufen
// koennen muessen, ohne sich einloggen zu muessen.
const PUBLIC_STATIC = new Set<string>([
  "/og-image.png",
  "/og-image.svg",
  "/favicon.svg",
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/site.webmanifest",
]);

function isPublic(url: string): boolean {
  // url enthält Query, deshalb startsWith bzw. exakte Vergleiche
  if (url === "/healthz" || url === "/robots.txt") return true;
  if (url === "/login" || url.startsWith("/login?")) return true;
  if (url === "/api/login" || url.startsWith("/api/login?")) return true;
  // Legal-Pages sind oeffentlich erreichbar (Pflicht nach DDG/DSGVO)
  if (url === "/impressum" || url.startsWith("/impressum?")) return true;
  if (url === "/datenschutz" || url.startsWith("/datenschutz?")) return true;
  if (url === "/ueber" || url.startsWith("/ueber?")) return true;
  // Static assets, die Linkvorschauen und Browser-Apps brauchen
  const pathOnly = url.split("?")[0];
  if (PUBLIC_STATIC.has(pathOnly)) return true;
  return false;
}

const LOGIN_PAGE = (error?: string): string => `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="noindex,nofollow,noarchive">
  <title>frag KIm — Kindersichere Wissens-KI</title>
  <meta name="description" content="frag KIm ist ein Proof of Concept einer kindersicheren KI-Wissensauskunft. Antworten aus Klexikon und Grundschulwiki, RAG-Architektur, EU-gehostet. Interne Entwicklungs-Demo, nicht für Kinder bestimmt.">

  <!-- Linkvorschau (greift auch wenn der Scraper nur die Login-Seite sieht) -->
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="frag KIm">
  <meta property="og:title" content="frag KIm — Kindersichere Wissens-KI">
  <meta property="og:description" content="Antworten aus Klexikon und Grundschulwiki, kindgerecht zusammengefasst von einer KI. EU-gehostet. Interne Demo, nicht für Kinder bestimmt.">
  <meta property="og:url" content="https://fragkim.lilapixel.de/">
  <meta property="og:image" content="https://fragkim.lilapixel.de/og-image.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:locale" content="de_DE">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="frag KIm — Kindersichere Wissens-KI">
  <meta name="twitter:description" content="Antworten aus Klexikon und Grundschulwiki. EU-gehostet. Interne Demo, nicht für Kinder bestimmt.">
  <meta name="twitter:image" content="https://fragkim.lilapixel.de/og-image.png">

  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <meta name="theme-color" content="#2bb3a3">
  <style>
    :root {
      --primary:#2bb3a3; --primary-dark:#229387; --accent:#ffc857;
      --bg:#fbf8f3; --card:#ffffff; --text:#2a2d34;
      --muted:#6b6f78; --border:#e6e0d4; --error:#8a1f12;
    }
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:var(--bg);color:var(--text);
      font-family:"Atkinson Hyperlegible","Lexend","Nunito",
        -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
      font-size:18px;line-height:1.65;-webkit-font-smoothing:antialiased;
      -webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%}
    .banner{position:sticky;top:0;background:var(--text);color:#fff;
      text-align:center;font-size:14px;padding:8px 16px;z-index:10}
    .wrap{max-width:520px;margin:8vh auto;padding:0 16px;
      padding-left:max(16px,env(safe-area-inset-left,16px));
      padding-right:max(16px,env(safe-area-inset-right,16px))}
    .brand{display:flex;align-items:center;justify-content:center;
      gap:14px;margin-bottom:8px}
    .brand h1{font-size:34px;margin:0;font-weight:800;letter-spacing:-0.01em}
    .tagline{text-align:center;color:var(--primary);font-size:14px;
      font-weight:600;letter-spacing:1.5px;text-transform:uppercase;
      margin:0 0 28px}
    .intro{background:var(--card);border:1px solid var(--border);
      border-radius:18px;padding:22px 24px;margin-bottom:28px;
      color:var(--text);font-size:16px}
    .intro p{margin:0 0 10px}
    .intro p:last-child{margin:0}
    .intro strong{font-weight:700}
    .intro .pill{display:inline-block;background:#fff6d6;color:var(--text);
      font-size:12px;font-weight:600;padding:3px 10px;border-radius:999px;
      border:1px solid var(--accent);margin-right:4px}
    form{display:flex;flex-direction:column;gap:12px}
    input[type=password]{font:inherit;font-size:18px;padding:14px 20px;
      border-radius:999px;border:2px solid var(--border);background:#fff;
      color:var(--text)}
    input[type=password]:focus{outline:none;border-color:var(--primary);
      box-shadow:0 0 0 4px rgba(43,179,163,0.18)}
    button{font:inherit;font-weight:700;font-size:17px;padding:14px 24px;
      border-radius:999px;border:none;background:var(--primary);
      color:#fff;cursor:pointer;transition:background 150ms ease}
    button:hover{background:var(--primary-dark)}
    .error{color:var(--error);margin-top:12px;font-size:15px;text-align:center}
    .legal-links{display:flex;gap:14px;justify-content:center;
      flex-wrap:wrap;margin-top:28px;font-size:13px;color:var(--muted)}
    .legal-links a{color:var(--muted);text-decoration:underline;
      text-underline-offset:3px}
    .legal-links a:hover{color:var(--text)}
    .legal-links span{opacity:0.5}
    @media (max-width: 520px) {
      .wrap{margin:5vh auto}
      .brand h1{font-size:28px}
      .brand svg{width:36px;height:36px}
      .intro{padding:16px 18px;font-size:15px}
      input[type=password]{font-size:16px}
    }
  </style>
  ${UMAMI_SCRIPT}
</head>
<body>
  <div class="banner">Interne Entwicklungs-Demo. Nicht für Kinder bestimmt.</div>
  <div class="wrap">
    <div class="brand">
      <svg width="42" height="42" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <circle cx="20" cy="18" r="11" fill="#FFC857"/>
        <rect x="15" y="28" width="10" height="4" rx="1.5" fill="#2A2D34"/>
        <rect x="16" y="33" width="8" height="2" rx="1" fill="#2A2D34"/>
      </svg>
      <h1>frag KIm</h1>
    </div>
    <p class="tagline">Kindersichere Wissens-KI</p>

    <div class="intro">
      <p>
        <strong>frag KIm</strong> ist ein Proof of Concept einer kindersicheren
        KI-Wissensauskunft, angelehnt an die Idee von fragFINN.
      </p>
      <p>
        Antworten kommen aus dem
        <a href="https://klexikon.zum.de/" target="_blank" rel="noopener noreferrer">Klexikon</a>
        und dem
        <a href="https://grundschulwiki.zum.de/" target="_blank" rel="noopener noreferrer">Grundschulwiki</a>
        und werden kindgerecht zusammengefasst. Sensible Themen und Beziehungsfragen
        werden bewusst abgeblockt.
      </p>
      <p style="margin-top:14px;font-size:14px;color:var(--muted)">
        Diese Instanz ist eine interne Entwicklungs-Demo, nicht für Kinder
        bestimmt. Zugang nur mit Demo-Passwort.
      </p>
    </div>

    <form method="POST" action="/api/login">
      <input type="password" name="password" placeholder="Demo-Passwort" autofocus required autocomplete="off">
      <button type="submit">Anmelden</button>
    </form>
    ${error ? `<p class="error">${error}</p>` : ""}

    <nav class="legal-links">
      <a href="/impressum">Impressum</a>
      <span>·</span>
      <a href="/datenschutz">Datenschutz</a>
      <span>·</span>
      <a href="https://github.com/thosor87/fragKIm" target="_blank" rel="noopener noreferrer">Quellcode</a>
      <span>·</span>
      <a class="lp-mwl" href="https://www.lilapixel.de/digital/fragkim" target="_blank" rel="noopener noreferrer" aria-label="made with love and AI by LILAPIXEL Digital" style="display:inline-flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:2px .35em;color:inherit;text-decoration:none;vertical-align:middle"><span style="opacity:1">made with <span style="opacity:1;color:#e5484d">&#9829;&#xFE0E;</span> and AI by</span><span style="opacity:1;display:inline-flex;align-items:center;gap:5px;white-space:nowrap"><img src="data:image/png;base64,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" alt="" width="20" height="20" style="display:block;width:20px;height:20px;margin:0"><svg viewBox="11.3 54.5 153.0 21.5" width="85" height="12" aria-hidden="true" focusable="false" style="display:block;width:85px;height:12px;color:var(--lp-wort,#660066)"><g fill="currentColor"><path d="M 11.46 75.81 C 11.32 75.68 11.26 75.53 11.26 75.35 L 11.26 55.16 C 11.26 54.99 11.32 54.84 11.46 54.71 C 11.59 54.58 11.74 54.51 11.90 54.51 L 15.21 54.51 C 15.39 54.51 15.55 54.58 15.67 54.71 C 15.79 54.84 15.85 54.99 15.85 55.16 L 15.85 71.46 C 15.85 71.62 15.92 71.77 16.04 71.90 C 16.16 72.03 16.30 72.10 16.47 72.10 L 23.88 72.10 C 24.07 72.10 24.22 72.16 24.34 72.28 C 24.46 72.41 24.53 72.55 24.53 72.71 L 24.53 75.35 C 24.53 75.53 24.46 75.68 24.34 75.81 C 24.22 75.93 24.07 75.99 23.88 75.99 L 11.90 75.99 C 11.74 75.99 11.59 75.93 11.46 75.81"/><path d="M 29.82 75.82 C 29.71 75.71 29.65 75.58 29.65 75.44 L 29.65 55.09 C 29.65 54.93 29.71 54.79 29.83 54.68 C 29.96 54.57 30.09 54.51 30.23 54.51 L 33.30 54.51 C 33.44 54.51 33.57 54.57 33.68 54.68 C 33.79 54.79 33.85 54.93 33.85 55.09 L 33.85 75.44 C 33.85 75.58 33.80 75.71 33.69 75.82 C 33.59 75.93 33.46 75.99 33.30 75.99 L 30.23 75.99 C 30.07 75.99 29.93 75.93 29.82 75.82"/><path d="M 39.81 75.80 C 39.67 75.68 39.61 75.53 39.61 75.35 L 39.61 55.15 C 39.61 54.99 39.67 54.84 39.81 54.71 C 39.94 54.58 40.08 54.51 40.25 54.51 L 43.56 54.51 C 43.75 54.51 43.90 54.58 44.02 54.71 C 44.14 54.84 44.20 54.99 44.20 55.15 L 44.20 71.45 C 44.20 71.62 44.26 71.77 44.39 71.90 C 44.51 72.03 44.65 72.10 44.82 72.10 L 52.23 72.10 C 52.42 72.10 52.57 72.16 52.69 72.28 C 52.82 72.41 52.87 72.55 52.87 72.71 L 52.87 75.35 C 52.87 75.53 52.82 75.68 52.69 75.80 C 52.57 75.93 52.42 75.99 52.23 75.99 L 40.25 75.99 C 40.08 75.99 39.94 75.93 39.81 75.80"/><path d="M 69.94 54.97 C 69.90 54.85 69.82 54.75 69.70 54.66 C 69.57 54.58 69.45 54.54 69.33 54.54 L 62.96 54.54 C 62.81 54.54 62.68 54.58 62.57 54.68 C 62.46 54.77 62.38 54.88 62.34 55.00 L 56.92 75.62 C 56.90 75.73 56.92 75.82 56.98 75.90 C 57.04 75.98 57.12 76.02 57.23 76.02 L 60.23 76.02 C 60.35 76.02 60.48 75.98 60.61 75.88 C 60.75 75.79 60.82 75.67 60.84 75.53 L 62.01 71.11 L 65.25 58.92 C 65.27 58.76 65.37 58.62 65.53 58.49 C 65.69 58.37 65.87 58.31 66.05 58.31 L 66.23 58.31 C 66.42 58.31 66.59 58.37 66.76 58.49 C 66.92 58.62 67.01 58.76 67.03 58.92 L 70.32 71.30 L 70.53 72.10 L 65.49 72.10 C 65.30 72.10 65.15 72.16 65.03 72.28 C 64.91 72.41 64.84 72.55 64.84 72.71 L 64.84 75.35 C 64.84 75.53 64.91 75.68 65.03 75.81 C 65.15 75.93 65.29 75.99 65.49 75.99 L 75.06 75.99 C 75.26 75.99 75.37 75.87 75.37 75.65 L 75.37 75.56 Z M 69.94 54.97"/><g transform="translate(69.10 -28.20)"><path d="M 11.43 104.01 C 11.32 103.90 11.26 103.77 11.26 103.63 L 11.26 92.93 C 11.26 92.77 11.32 92.63 11.43 92.52 C 11.54 92.41 11.67 92.35 11.81 92.35 L 18.58 92.35 C 19.36 92.35 20.03 92.07 20.59 91.52 C 21.15 90.97 21.43 90.31 21.43 89.53 C 21.43 88.73 21.15 88.06 20.59 87.51 C 20.03 86.96 19.36 86.68 18.58 86.68 L 11.81 86.68 C 11.67 86.68 11.54 86.62 11.43 86.51 C 11.32 86.40 11.26 86.26 11.26 86.10 L 11.26 83.28 C 11.26 83.12 11.32 82.98 11.43 82.87 C 11.54 82.75 11.67 82.70 11.81 82.70 L 18.58 82.70 C 19.81 82.70 20.94 83.01 21.98 83.62 C 23.03 84.23 23.85 85.06 24.46 86.11 C 25.08 87.17 25.39 88.30 25.39 89.53 C 25.39 90.76 25.08 91.89 24.46 92.93 C 23.85 93.97 23.03 94.80 21.98 95.41 C 20.94 96.03 19.81 96.33 18.58 96.33 L 15.33 96.33 C 15.11 96.33 14.96 96.37 14.87 96.42 C 14.79 96.49 14.75 96.61 14.75 96.79 L 14.75 103.63 C 14.75 103.79 14.69 103.92 14.58 104.03 C 14.47 104.13 14.33 104.18 14.17 104.18 L 11.81 104.18 C 11.67 104.18 11.54 104.12 11.43 104.01"/><path d="M 30.15 104.01 C 30.04 103.90 29.98 103.77 29.98 103.63 L 29.98 83.28 C 29.98 83.12 30.04 82.98 30.17 82.87 C 30.29 82.75 30.42 82.70 30.57 82.70 L 33.63 82.70 C 33.77 82.70 33.90 82.75 34.01 82.87 C 34.12 82.98 34.18 83.12 34.18 83.28 L 34.18 103.63 C 34.18 103.77 34.13 103.90 34.03 104.01 C 33.92 104.12 33.79 104.18 33.63 104.18 L 30.57 104.18 C 30.40 104.18 30.26 104.12 30.15 104.01"/><path d="M 39.79 103.81 C 39.79 103.65 39.83 103.51 39.91 103.41 L 45.92 93.76 L 39.54 83.52 C 39.46 83.42 39.42 83.28 39.42 83.10 C 39.42 82.87 39.52 82.76 39.73 82.76 L 42.88 82.76 C 43.31 82.76 43.58 82.84 43.68 83.00 L 48.15 90.14 L 52.60 83.00 C 52.74 82.84 53.01 82.76 53.42 82.76 L 56.58 82.76 C 56.78 82.76 56.89 82.87 56.89 83.10 C 56.89 83.18 56.84 83.32 56.76 83.52 L 50.39 93.76 L 56.40 103.41 C 56.48 103.51 56.52 103.65 56.52 103.81 C 56.52 104.05 56.40 104.18 56.15 104.18 L 53.05 104.18 C 52.65 104.18 52.36 104.07 52.20 103.84 L 48.15 97.34 L 44.08 103.84 C 43.93 104.07 43.65 104.18 43.22 104.18 L 40.16 104.18 C 39.91 104.18 39.79 104.05 39.79 103.81"/><path d="M 61.34 104.01 C 61.23 103.90 61.17 103.77 61.17 103.63 L 61.17 83.40 C 61.17 83.23 61.23 83.10 61.34 83.00 C 61.46 82.90 61.58 82.85 61.73 82.85 L 75.48 82.85 C 75.64 82.85 75.78 82.90 75.88 83.00 C 75.98 83.10 76.03 83.23 76.03 83.40 L 76.03 85.98 C 76.03 86.12 75.98 86.25 75.88 86.36 C 75.78 86.47 75.64 86.53 75.48 86.53 L 65.56 86.53 C 65.42 86.53 65.29 86.58 65.18 86.68 C 65.07 86.78 65.01 86.92 65.01 87.08 L 65.01 91.69 C 65.01 91.87 65.05 92.00 65.14 92.07 C 65.21 92.14 65.41 92.18 65.72 92.18 L 73.39 92.18 C 73.53 92.18 73.66 92.22 73.76 92.32 C 73.86 92.41 73.91 92.53 73.91 92.67 L 73.91 95.28 C 73.91 95.42 73.86 95.54 73.76 95.63 C 73.66 95.72 73.53 95.77 73.39 95.77 L 65.69 95.77 C 65.42 95.77 65.24 95.84 65.15 96.00 C 65.06 96.15 65.01 96.31 65.01 96.48 L 65.01 99.73 C 65.01 99.93 65.07 100.10 65.18 100.25 C 65.29 100.39 65.52 100.46 65.87 100.46 L 75.69 100.46 C 75.83 100.46 75.96 100.52 76.08 100.63 C 76.19 100.75 76.25 100.88 76.25 101.05 L 76.25 103.63 C 76.25 103.77 76.19 103.90 76.09 104.01 C 75.99 104.12 75.85 104.18 75.69 104.18 L 61.73 104.18 C 61.58 104.18 61.46 104.12 61.34 104.01"/><path d="M 82.09 104 C 81.96 103.87 81.89 103.72 81.89 103.53 L 81.89 83.34 C 81.89 83.18 81.96 83.03 82.09 82.90 C 82.22 82.76 82.37 82.70 82.53 82.70 L 85.84 82.70 C 86.03 82.70 86.18 82.76 86.30 82.90 C 86.42 83.03 86.48 83.18 86.48 83.34 L 86.48 99.64 C 86.48 99.81 86.55 99.96 86.67 100.08 C 86.79 100.22 86.93 100.29 87.10 100.29 L 94.51 100.29 C 94.70 100.29 94.85 100.35 94.97 100.47 C 95.10 100.59 95.16 100.74 95.16 100.90 L 95.16 103.53 C 95.16 103.72 95.10 103.87 94.97 104 C 94.85 104.12 94.70 104.18 94.51 104.18 L 82.53 104.18 C 82.37 104.18 82.22 104.12 82.09 104"/></g></g></svg><span style="font-size:14px;opacity:.8">Digital</span></span></a>
    </nav>
  </div>
</body>
</html>`;

export function registerAuth(app: FastifyInstance): void {
  if (!config.demoPassword) {
    throw new Error("DEMO_PASSWORD env var is required");
  }
  const expectedToken = tokenFromPassword(config.demoPassword);
  const cookieSecure = config.nodeEnv === "production";

  // Bremst das Durchprobieren des Zugangs: zählt Passwort-Anmeldungen und
  // falsche Magic-Link-Werte gemeinsam pro IP.
  const loginLimit =
    config.rateLimitLogin > 0
      ? makeRateLimiter({
          windowMs: config.rateLimitWindowMs,
          max: config.rateLimitLogin,
          name: "login",
        })
      : undefined;

  function setSession(reply: FastifyReply): void {
    reply.setCookie(COOKIE, expectedToken, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: cookieSecure,
      maxAge: COOKIE_MAX_AGE,
    });
  }

  function hasValidCookie(req: FastifyRequest): boolean {
    const got = req.cookies?.[COOKIE];
    return !!got && safeEqual(got, expectedToken);
  }

  // Bot/Scraper-Erkennung anhand User-Agent. Wichtig damit Linkvorschauen
  // funktionieren: Bots folgen oft keinen Redirects, deshalb liefern wir
  // ihnen direkt die OG-getaggte Login-Seite ohne Auto-Login zu versuchen.
  function isBot(req: FastifyRequest): boolean {
    const ua = (req.headers["user-agent"] ?? "").toString().toLowerCase();
    if (!ua) return false;
    return /bot|crawler|spider|whatsapp|slackbot|telegrambot|discordbot|facebookexternalhit|twitterbot|linkedinbot|skypeuripreview|pinterest|embedly|quora|outbrain|vkshare|w3c_validator|chatgpt|claudebot|googleother|bingpreview|applebot|yandex/.test(ua);
  }

  // Magic-Link & Cookie-Check als onRequest-Gate
  app.addHook("onRequest", async (req, reply) => {
    if (isPublic(req.url)) return;

    // Bot-Linkvorschau-Anfrage: direkt mit OG-getaggter Login-Seite antworten,
    // kein Redirect, kein Cookie. Scraper sehen so die Vorschau-Metadaten.
    if (isBot(req) && req.method === "GET") {
      reply.type("text/html").send(LOGIN_PAGE());
      return reply;
    }

    // Magic-Link: ?k=<token>
    const k =
      typeof (req.query as Record<string, unknown>)?.k === "string"
        ? ((req.query as Record<string, string>).k as string)
        : null;
    if (k && safeEqual(k, expectedToken)) {
      setSession(reply);
      // sauberer Redirect ohne Token in der URL
      const clean = req.url.replace(/([?&])k=[^&]*(&|$)/, (_m, p1, p2) =>
        p2 ? p1 : "",
      ).replace(/[?&]$/, "");
      reply.redirect(clean || "/", 302);
      return reply;
    }

    if (k && loginLimit) {
      await loginLimit(req, reply);
      if (reply.sent) return reply;
    }

    if (hasValidCookie(req)) return;

    // API-Calls → 401 JSON
    // Wichtig: mit reply.send() antworten und reply zurückgeben. Ein bloßer
    // Rückgabewert beendet die Anfrage in einem async-Hook nicht, die Route
    // liefe danach trotzdem (Wächter: test/haertung.test.ts).
    if (req.url.startsWith("/api/")) {
      reply.code(401).send({ error: "Bitte zuerst einloggen." });
      return reply;
    }
    // Asset-artige Pfade (gehashtes JS/CSS, Bilder etc.): kein Login-HTML
    // zurueckgeben. Sonst laedt ein Browser HTML als JS-Modul → MIME-Crash.
    // Echtes 404, damit ein veralteter ausgeloggter Tab sauber scheitert
    // statt einen weissen Bildschirm zu zeigen.
    const pathOnly = req.url.split("?")[0];
    if (/\.[a-z0-9]+$/i.test(pathOnly)) {
      reply.code(404).type("text/plain").send("Not found");
      return reply;
    }
    // Browser-Navigation → Login-Seite mit Status 200, damit Linkvorschau-
    // Scraper (Slack, WhatsApp, Mail-Clients) die OG-Tags lesen. Die
    // eigentlichen Inhalte sind ja durch die API-Auth geschuetzt.
    reply.type("text/html").send(LOGIN_PAGE());
    return reply;
  });

  // Login-Endpoint: akzeptiert form-urlencoded oder JSON
  app.post<{ Body: { password?: string } }>("/api/login", { preHandler: loginLimit }, async (req, reply) => {
    const pw = (req.body?.password ?? "").toString();
    if (!pw || !safeEqual(tokenFromPassword(pw), expectedToken)) {
      reply.type("text/html").send(LOGIN_PAGE("Passwort falsch."));
      return reply;
    }
    setSession(reply);
    reply.redirect("/", 302);
    return reply;
  });

  app.get("/login", async (_req, reply) => {
    reply.type("text/html").send(LOGIN_PAGE());
    return reply;
  });

  // Helper für die UI: zeigt den aktuellen Magic-Link an (eingeloggt benötigt)
  app.get("/api/magic-link", async (req) => {
    const proto = (req.headers["x-forwarded-proto"] as string) ?? "http";
    const host = req.headers["host"] ?? "localhost";
    return { url: `${proto}://${host}/?k=${expectedToken}` };
  });
}
