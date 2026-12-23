import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Eine Folgefrage wird erst durch das Umschreiben eigenständig. Die Filter
 * müssen deshalb auch auf der umgeschriebenen Frage greifen, bevor gesucht
 * und generiert wird. Alle Modell-Aufrufe sind hier ersetzt.
 */

const rewriteQuery = vi.fn();
const moderateInput = vi.fn();
const generate = vi.fn();
const searchOnline = vi.fn();

vi.mock("../src/rag/rewrite.js", () => ({ rewriteQuery }));
vi.mock("../src/rag/moderation.js", () => ({
  moderateInput,
  moderateOutput: vi.fn(async () => ({ action: "allow" })),
}));
vi.mock("../src/rag/generator.js", () => ({ generate, MAX_EXCERPTS: 3 }));
vi.mock("../src/rag/retrieval-online.js", () => ({ searchOnline }));
vi.mock("../src/rag/relevance.js", () => ({
  filterRelevantHits: vi.fn(async (_q: string, hits: unknown[]) => hits),
}));

process.env.LLM_PROVIDER = "mistral";
const { ask } = await import("../src/rag/pipeline.js");

const HISTORY = [
  { role: "user" as const, content: "Frage davor" },
  { role: "assistant" as const, content: "Antwort davor" },
];

beforeEach(() => {
  vi.clearAllMocks();
  moderateInput.mockResolvedValue({ action: "allow" });
  searchOnline.mockResolvedValue([]);
  generate.mockResolvedValue({ text: "Antwort", noAnswer: false, fromGeneralKnowledge: true });
});

describe("Pipeline: Filter auf der umgeschriebenen Folgefrage", () => {
  it("eskaliert, wenn erst die umgeschriebene Frage eine Notlage zeigt", async () => {
    rewriteQuery.mockResolvedValue("Warum werde ich gemobbt?");
    const res = await ask("und warum?", HISTORY);
    expect(res.escalated).toBe(true);
    expect(generate).not.toHaveBeenCalled();
    expect(searchOnline).not.toHaveBeenCalled();
  });

  it("eskaliert, wenn die Moderation die umgeschriebene Frage als Notlage wertet", async () => {
    rewriteQuery.mockResolvedValue("Wie geht das am schnellsten?");
    moderateInput
      .mockResolvedValueOnce({ action: "allow" })
      .mockResolvedValueOnce({ action: "escalate", category: "selfharm" });
    const res = await ask("und wie?", HISTORY);
    expect(res.escalated).toBe(true);
    expect(moderateInput).toHaveBeenCalledTimes(2);
    expect(generate).not.toHaveBeenCalled();
  });

  it("blockt, wenn die Moderation die umgeschriebene Frage blockt", async () => {
    rewriteQuery.mockResolvedValue("Etwas Unpassendes");
    moderateInput
      .mockResolvedValueOnce({ action: "allow" })
      .mockResolvedValueOnce({ action: "block", category: "sexual" });
    const res = await ask("und dann?", HISTORY);
    expect(res.refused).toBe(true);
    expect(generate).not.toHaveBeenCalled();
  });

  it("prüft eine unveränderte Frage nicht doppelt und antwortet normal", async () => {
    rewriteQuery.mockImplementation(async (q: string) => q);
    const res = await ask("Was ist ein Vulkan?", []);
    expect(moderateInput).toHaveBeenCalledTimes(1);
    expect(res.text).toBe("Antwort");
    expect(res.escalated).toBe(false);
  });

  it("gibt die Frage ohne unsichtbare Zeichen an Moderation und Modell", async () => {
    rewriteQuery.mockImplementation(async (q: string) => q);
    await ask("Was ist ein Vul\u200bkan?", []);
    expect(moderateInput).toHaveBeenCalledWith("Was ist ein Vulkan?");
    expect(generate.mock.calls[0]![0]).toBe("Was ist ein Vulkan?");
  });
});
