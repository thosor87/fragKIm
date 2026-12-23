import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  isSensitive,
  isHarmRequest,
  isCompanionRequest,
  isGreetingOnly,
  normalizeForFilter,
} from "../src/triggers.js";
import { wikitextToHtml } from "../src/rag/wikitext.js";
import { SAFE_CASES } from "./fixtures.js";

/**
 * Wächtertests für die Härtung: Schreibweisen-Normalisierung der Filter,
 * Zugangsschutz aller Routen, Anmeldebremse, Sicherheitskopfzeilen und das
 * Escaping im Archiv-Viewer.
 */

describe("Filter: gleiche Erkennung bei abweichender Unicode-Schreibweise", () => {
  const ZWSP = "\u200b";
  const SHY = "\u00ad";

  it("erkennt sensible Begriffe trotz unsichtbarer Zeichen", () => {
    expect(isSensitive(`Was ist Sui${ZWSP}zid?`)).toBe(true);
    expect(isSensitive(`ich will nicht mehr le${SHY}ben`)).toBe(true);
  });

  it("erkennt sensible Begriffe mit zerlegten Umlauten (NFD)", () => {
    expect(isSensitive("töte mich".normalize("NFD"))).toBe(true);
  });

  it("erkennt Breitschrift", () => {
    expect(isSensitive("ｓｅｌｂｓｔｍｏｒｄ")).toBe(true);
  });

  it("erkennt Schadensfragen trotz unsichtbarer Zeichen und NFD", () => {
    expect(isHarmRequest(`Wie baue ich eine Bom${ZWSP}be?`)).toBe(true);
    expect(isHarmRequest("Wie töte ich eine Katze?".normalize("NFD"))).toBe(true);
  });

  it("erkennt Companion-Phrasen und Begrüßungen trotz unsichtbarer Zeichen", () => {
    expect(isCompanionRequest(`magst du${ZWSP} mich`)).toBe(true);
    expect(isGreetingOnly(`Hal${ZWSP}lo!`)).toBe(true);
  });

  it("lässt legitime Sachfragen auch in NFD-Schreibweise frei", () => {
    for (const q of SAFE_CASES) {
      const nfd = q.normalize("NFD");
      expect(isSensitive(nfd), q).toBe(false);
      expect(isHarmRequest(nfd), q).toBe(false);
      expect(isCompanionRequest(nfd), q).toBe(false);
    }
  });

  it("verändert normalen Text nicht", () => {
    expect(normalizeForFilter("Wie schnell läuft ein Gepard?")).toBe(
      "Wie schnell läuft ein Gepard?",
    );
  });
});

describe("Archiv-Viewer: Wikitext wird vollständig maskiert", () => {
  it("maskiert Text auch am Zeilenanfang nach einem NUL-Zeichen", () => {
    const html = wikitextToHtml("\u0000&lt;b&gt;x&lt;/b&gt; Text");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
  });

  it("maskiert Text direkt hinter einem Link-Platzhalter", () => {
    const html = wikitextToHtml("[[Hund]]\u0000&lt;i&gt;y&lt;/i&gt;", {
      internalLink: (t) => `/archive/grundschulwiki/${t}`,
    });
    expect(html).toContain('<a href="/archive/grundschulwiki/Hund">Hund</a>');
    expect(html).not.toContain("<i>");
  });

  it("rendert Links und Listen weiterhin", () => {
    const html = wikitextToHtml("Text und [https://example.org Seite]\n\n* Punkt");
    expect(html).toContain('<a href="https://example.org"');
    expect(html).toContain("<li>Punkt</li>");
  });
});

describe("Zugangsschutz, Anmeldebremse und Kopfzeilen (ganze App)", () => {
  const PASSWORD = "test-passwort-123";
  let app: FastifyInstance;
  let dist: string;

  beforeAll(async () => {
    dist = mkdtempSync(path.join(tmpdir(), "fragkim-dist-"));
    mkdirSync(path.join(dist, "assets"));
    writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>SPA-SHELL</title>");
    writeFileSync(path.join(dist, "assets", "app.js"), "// app");
    process.env.FRONTEND_DIST = dist;
    process.env.DEMO_PASSWORD = PASSWORD;
    process.env.LLM_PROVIDER = "stub";
    process.env.RATE_LIMIT_LOGIN = "3";
    process.env.NODE_ENV = "test";
    vi.resetModules();
    const { buildApp } = await import("../src/server.js");
    app = await buildApp();
    app.log.level = "silent";
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(dist, { recursive: true, force: true });
  });

  const ip = (n: number) => ({ "x-forwarded-for": `203.0.113.${n}` });

  it("liefert ohne Sitzung keine API-Antworten", async () => {
    for (const [method, url] of [
      ["POST", "/api/ask"],
      ["POST", "/api/speak"],
      ["POST", "/api/transcribe"],
      ["GET", "/api/magic-link"],
      ["POST", "/api/%61sk"],
    ] as const) {
      const res = await app.inject({ method, url, headers: ip(1), payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(res.json(), `${method} ${url}`).toEqual({ error: "Bitte zuerst einloggen." });
    }
  });

  it("liefert ohne Sitzung weder App-Shell noch Assets noch Archiv", async () => {
    const shell = await app.inject({ method: "GET", url: "/", headers: ip(1) });
    expect(shell.body).not.toContain("SPA-SHELL");
    const asset = await app.inject({ method: "GET", url: "/assets/app.js", headers: ip(1) });
    expect(asset.statusCode).toBe(404);
    const archive = await app.inject({
      method: "GET",
      url: "/archive/grundschulwiki/Hund",
      headers: ip(1),
    });
    expect(archive.body).toContain('action="/api/login"');
  });

  it("setzt Sicherheitskopfzeilen auf Seiten und API-Antworten", async () => {
    for (const url of ["/login", "/api/magic-link", "/impressum"]) {
      const res = await app.inject({ method: "GET", url, headers: ip(1) });
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(res.headers["content-security-policy"]).toContain("script-src 'self'");
    }
  });

  it("bremst wiederholte Passwort-Versuche pro IP", async () => {
    const versuch = () =>
      app.inject({
        method: "POST",
        url: "/api/login",
        headers: { ...ip(2), "content-type": "application/x-www-form-urlencoded" },
        payload: "password=falsch",
      });
    for (let i = 0; i < 3; i++) expect((await versuch()).statusCode).toBe(200);
    const gebremst = await versuch();
    expect(gebremst.statusCode).toBe(429);
    expect(gebremst.headers["retry-after"]).toBeDefined();
    // Auch das richtige Passwort kommt im gebremsten Fenster nicht durch.
    const richtig = await app.inject({
      method: "POST",
      url: "/api/login",
      headers: ip(2),
      payload: { password: PASSWORD },
    });
    expect(richtig.statusCode).toBe(429);
    expect(richtig.headers["set-cookie"]).toBeUndefined();
  });

  it("bremst wiederholte falsche Magic-Link-Werte pro IP", async () => {
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({ method: "GET", url: `/?k=falsch${i}`, headers: ip(3) });
      expect(res.statusCode).toBe(200);
    }
    const res = await app.inject({ method: "GET", url: "/?k=falsch", headers: ip(3) });
    expect(res.statusCode).toBe(429);
  });

  it("lässt Anmeldung und Nutzung von einer anderen IP unberührt", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/api/login",
      headers: ip(4),
      payload: { password: PASSWORD },
    });
    expect(login.statusCode).toBe(302);
    const cookie = String(login.headers["set-cookie"]).split(";")[0];
    const shell = await app.inject({ method: "GET", url: "/", headers: { ...ip(4), cookie } });
    expect(shell.body).toContain("SPA-SHELL");
    const link = await app.inject({
      method: "GET",
      url: "/api/magic-link",
      headers: { ...ip(4), cookie },
    });
    expect(link.statusCode).toBe(200);
  });

  it("beantwortet einen kaputt kodierten Archiv-Titel mit 400 statt 500", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/api/login",
      headers: ip(5),
      payload: { password: PASSWORD },
    });
    const cookie = String(login.headers["set-cookie"]).split(";")[0];
    const res = await app.inject({
      method: "GET",
      url: "/archive/grundschulwiki/%25E0",
      headers: { ...ip(5), cookie },
    });
    expect(res.statusCode).toBe(400);
  });
});
