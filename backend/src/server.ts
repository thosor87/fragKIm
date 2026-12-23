import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyCookie from "@fastify/cookie";
import formbody from "@fastify/formbody";
import multipart from "@fastify/multipart";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { config } from "./config.js";
import { ask, type ChatTurn, type SourceFlags, DEFAULT_SOURCES } from "./rag/pipeline.js";
import { registerAuth } from "./auth.js";
import { registerArchiveViewer } from "./archive-viewer.js";
import { registerLegalPages } from "./legal-pages.js";
import { isRateLimited } from "./rag/mistral-throttle.js";
import { makeRateLimiter } from "./rate-limit.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Frontend-Verzeichnis je nach Laufzeit:
// - Lokal/Docker: backend/dist/server.js  → ../../frontend/dist
// - Vercel-Function: api/index.js         → ../frontend/dist
function resolveFrontendDist(): string {
  // Bevorzugt explizit gesetzt
  if (process.env.FRONTEND_DIST) return path.resolve(process.env.FRONTEND_DIST);
  // Standard: relativ vom server.js aus
  return path.resolve(__dirname, "../../frontend/dist");
}

const CONTENT_SECURITY_POLICY = [
  "script-src 'self' https://analytics.lilapixel.de",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export async function buildApp(): Promise<FastifyInstance> {
  const frontendDist = resolveFrontendDist();

  const app = Fastify({
    logger: { level: config.nodeEnv === "production" ? "info" : "debug" },
    bodyLimit: 64 * 1024,
  });

  await app.register(fastifyCookie);
  await app.register(formbody);
  await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024 } });

  app.get("/healthz", async (_req, reply) => {
    // Prueft nicht nur, dass die Function bootet, sondern dass der
    // Frontend-Build tatsaechlich auslieferbar ist: index.html vorhanden UND
    // das darin referenzierte gehashte JS-Asset existiert. Faengt kaputte/
    // unvollstaendige Builds ab, die der Server sonst still als SPA-HTML
    // "ok" ausliefern wuerde (z.B. Dependabot-Bundle-Bruch).
    try {
      const indexHtml = readFileSync(
        path.join(frontendDist, "index.html"),
        "utf8",
      );
      const m = indexHtml.match(/\/assets\/[A-Za-z0-9._-]+\.js/);
      if (!m) {
        reply.code(503);
        return { ok: false, reason: "frontend-index-no-asset" };
      }
      const assetRel = m[0].replace(/^\//, "");
      if (!existsSync(path.join(frontendDist, assetRel))) {
        reply.code(503);
        return { ok: false, reason: "frontend-asset-missing" };
      }
      return { ok: true };
    } catch {
      reply.code(503);
      return { ok: false, reason: "frontend-index-missing" };
    }
  });
  app.get("/robots.txt", async (_req, reply) => {
    reply.type("text/plain");
    return "User-agent: *\nDisallow: /\n";
  });

  // Sicherheitskopfzeilen für alle Antworten. Skripte nur von der eigenen
  // Herkunft und der Webanalyse (keine Inline-Skripte im Projekt), keine
  // Einbettung in fremde Seiten.
  app.addHook("onSend", async (_req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  });

  registerLegalPages(app);
  registerAuth(app);
  registerArchiveViewer(app);

  // Rate-Limit pro IP. Ein Limiter (eigener Zähler) fürs Fragen, ein
  // gemeinsamer für die teureren ElevenLabs-Endpunkte. max=0 → kein Limit.
  const win = config.rateLimitWindowMs;
  const askLimit =
    config.rateLimitAsk > 0
      ? makeRateLimiter({ windowMs: win, max: config.rateLimitAsk, name: "ask" })
      : undefined;
  const mediaLimit =
    config.rateLimitMedia > 0
      ? makeRateLimiter({ windowMs: win, max: config.rateLimitMedia, name: "media" })
      : undefined;

  app.post<{
    Body: {
      question?: string;
      history?: ChatTurn[];
      sources?: Partial<SourceFlags>;
      lang?: string;
    };
  }>("/api/ask", { preHandler: askLimit }, async (req, reply) => {
    const q = (req.body?.question ?? "").toString();
    if (!q || q.length > 500) {
      reply.code(400);
      return { error: "Frage fehlt oder ist zu lang (max. 500 Zeichen)." };
    }
    const lang = (req.body?.lang ?? "de").toString().slice(0, 5);
    const raw = Array.isArray(req.body?.history) ? req.body!.history : [];
    const history: ChatTurn[] = raw
      .filter(
        (t): t is ChatTurn =>
          !!t &&
          (t.role === "user" || t.role === "assistant") &&
          typeof t.content === "string" &&
          t.content.length <= 2000,
      )
      .slice(-6);
    const sIn = req.body?.sources ?? {};
    const sources: SourceFlags = {
      klexikon: sIn.klexikon ?? DEFAULT_SOURCES.klexikon,
      grundschulwiki: sIn.grundschulwiki ?? DEFAULT_SOURCES.grundschulwiki,
      allgemeinwissen: sIn.allgemeinwissen ?? DEFAULT_SOURCES.allgemeinwissen,
    };
    try {
      const result = await ask(q, history, sources, lang);
      return result;
    } catch (err) {
      app.log.error({ err }, "ask failed");
      if (isRateLimited(err)) {
        reply.code(429);
        return {
          code: "rate_limited",
          error:
            "Gerade sind zu viele Fragen unterwegs. Bitte versuche es in einer Minute noch einmal.",
        };
      }
      reply.code(500);
      return {
        error: "Etwas ist schiefgegangen. Bitte versuche es gleich noch einmal.",
      };
    }
  });

  app.post<{ Body: { text?: string } }>("/api/speak", { preHandler: mediaLimit }, async (req, reply) => {
    const text = (req.body?.text ?? "").toString().slice(0, 2000);
    if (!text) {
      reply.code(400);
      return { error: "Text fehlt" };
    }
    if (!config.elevenLabsApiKey) {
      reply.code(503);
      return { error: "Vorlesen ist nicht konfiguriert (ELEVENLABS_API_KEY fehlt)." };
    }
    // Marker-Label nicht mitsprechen: das Präfix "Allgemeinwissen:" reiner
    // Allgemeinwissen-Antworten sowie der Klammerzusatz "(Allgemeinwissen)"
    // im Kombi-Intro ("Schon gewusst (Allgemeinwissen)?" → "Schon gewusst?").
    const speakable = text
      .replace(/^\s*(aus dem )?allgemeinwissen\s*:\s*/gim, "")
      .replace(/\s*\((aus dem )?allgemeinwissen\)\s*/gi, " ");
    try {
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${config.elevenLabsVoiceId}`;
      const r = await fetch(url, {
        method: "POST",
        headers: {
          "xi-api-key": config.elevenLabsApiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text: speakable,
          model_id: config.elevenLabsModelId,
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) {
        const body = await r.text().catch(() => "");
        app.log.error({ status: r.status, body }, "ElevenLabs error");
        reply.code(502);
        return { error: "ElevenLabs hat nicht reagiert." };
      }
      const buf = Buffer.from(await r.arrayBuffer());
      reply.type("audio/mpeg");
      reply.header("cache-control", "no-store");
      return buf;
    } catch (err) {
      app.log.error({ err }, "tts failed");
      reply.code(500);
      return { error: "Vorlesen ist gerade nicht möglich." };
    }
  });

  app.post("/api/transcribe", { preHandler: mediaLimit }, async (req, reply) => {
    if (!config.elevenLabsApiKey) {
      reply.code(503);
      return { error: "Spracheingabe ist nicht konfiguriert." };
    }
    const file = await req.file();
    if (!file) {
      reply.code(400);
      return { error: "Keine Audiodatei mitgeschickt." };
    }
    const buf = await file.toBuffer();
    try {
      const form = new FormData();
      form.append(
        "file",
        new Blob([new Uint8Array(buf)], { type: file.mimetype || "audio/webm" }),
        file.filename || "audio.webm",
      );
      form.append("model_id", "scribe_v1");
      form.append("language_code", "deu");
      const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
        method: "POST",
        headers: { "xi-api-key": config.elevenLabsApiKey },
        body: form,
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) {
        const body = await r.text().catch(() => "");
        app.log.error({ status: r.status, body }, "ElevenLabs STT error");
        reply.code(502);
        return { error: "Spracherkennung hat nicht reagiert." };
      }
      const data = (await r.json()) as { text?: string };
      return { text: (data.text ?? "").trim() };
    } catch (err) {
      app.log.error({ err }, "transcribe failed");
      reply.code(500);
      return { error: "Spracherkennung ist gerade nicht möglich." };
    }
  });

  await app.register(fastifyStatic, {
    root: frontendDist,
    prefix: "/",
    index: ["index.html"],
    // Eigene Cache-Logik: sonst ueberschreibt der Plugin-Default
    // (public, max-age=0) unsere Header in setHeaders.
    cacheControl: false,
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html")) {
        // Die App-Shell nie langlebig cachen. Sonst zeigt ein alter Tab nach
        // einem Deploy weiter auf laengst geloeschte gehashte Assets und
        // crasht beim Nachladen (MIME-/White-Screen).
        res.header("Cache-Control", "no-cache, must-revalidate");
      } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        // Gehashte Assets sind unveraenderlich, dauerhaft cachebar.
        res.header("Cache-Control", "public, max-age=31536000, immutable");
      }
    },
  });

  app.setNotFoundHandler((req, reply) => {
    // Asset-artige Pfade (mit Datei-Endung) NICHT auf index.html mappen: ein
    // veralteter Tab, der ein geloeschtes gehashtes Asset anfordert, soll ein
    // echtes 404 bekommen, nicht HTML mit falschem MIME-Typ (das den Browser-
    // Modullader crasht). Nur echte SPA-Routen bekommen die Shell.
    const pathOnly = req.url.split("?")[0];
    if (/\.[a-z0-9]+$/i.test(pathOnly)) {
      reply.code(404).type("text/plain").send("Not found");
      return;
    }
    reply.type("text/html").sendFile("index.html");
  });

  return app;
}

// Direkt-Start (lokal, Docker, Fly): nur ausführen, wenn diese Datei das
// Einstiegsskript des Prozesses ist. Im Vercel-Function-Modus wird buildApp
// stattdessen vom api/index.ts-Handler genutzt.
const entryUrl = `file://${process.argv[1]}`;
if (import.meta.url === entryUrl) {
  const app = await buildApp();
  const port = config.port;
  app
    .listen({ port, host: "0.0.0.0" })
    .then(() => app.log.info(`fragKIm PoC listening on :${port}`))
    .catch((err) => {
      app.log.error(err);
      process.exit(1);
    });
}
