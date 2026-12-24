import { describe, it, expect, vi, afterEach } from "vitest";

// Fehlerfälle beim Aufbereiten von Suchanfragen und Wiki-HTML.

describe("reduceQuery: typografische Anführungszeichen", () => {
  it("entfernt deutsche Anführungszeichen („…“) vollständig", async () => {
    const { reduceQuery } = await import("../src/rag/retrieval-online.js");
    expect(reduceQuery("Was ist ein „Gepard“?")).toBe("gepard");
  });

  it("entfernt auch typografische einfache Anführungszeichen (‚…‘, ’)", async () => {
    const { reduceQuery } = await import("../src/rag/retrieval-online.js");
    expect(reduceQuery("Was heißt ‚Vulkan’ genau")).toBe("heißt vulkan genau");
  });
});

describe("htmlToText: Entities", () => {
  it("löst &amp; nicht doppelt auf (&amp;lt; bleibt der Text „&lt;“)", async () => {
    const { htmlToText } = await import("../src/rag/retrieval-online.js");
    expect(htmlToText("<p>a &amp;lt; b</p>")).toBe("a &lt; b");
  });

  it("löst einfache Entities weiter auf", async () => {
    const { htmlToText } = await import("../src/rag/retrieval-online.js");
    expect(htmlToText("<p>Tom &amp; Jerry &lt;3 &quot;x&quot;</p>")).toBe('Tom & Jerry <3 "x"');
  });
});

describe("Archiv-Titelsuche: typografische Anführungszeichen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("findet „Vulkan“ trotz typografischer Anführungszeichen", async () => {
    vi.resetModules();
    process.env.GRUNDSCHULWIKI_ARCHIVE_URL = "https://archiv.test/data";
    const longText = "Ein Vulkan ist ein Berg, aus dem heiße Lava austreten kann. ".repeat(3);
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith("/manifest.json")) {
        return new Response(
          JSON.stringify({
            source: "x",
            pages: [{ title: "Vulkan", ns: 0, pageid: 1, revisions: 1 }],
          }),
        );
      }
      return new Response(
        JSON.stringify({
          title: "Vulkan",
          ns: 0,
          pageid: 1,
          categories: [],
          revisions: [{ wikitext: longText }],
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const { searchGrundschulwikiArchive } = await import("../src/rag/retrieval-archive.js");
    const hits = await searchGrundschulwikiArchive("Was ist ein „Vulkan“?");
    expect(hits.map((h) => h.payload.title)).toEqual(["Vulkan"]);
  });
});
