import "dotenv/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

export type EmbeddingProvider = "local" | "mistral";
export type LlmProvider = "stub" | "ollama" | "mistral";
export type RetrievalProvider = "online" | "local";

function parseEmbedding(v: string | undefined): EmbeddingProvider {
  return v === "mistral" ? "mistral" : "local";
}
function parseLlm(v: string | undefined): LlmProvider {
  if (v === "mistral") return "mistral";
  if (v === "ollama") return "ollama";
  return "stub";
}
function parseRetrieval(v: string | undefined): RetrievalProvider {
  return v === "local" ? "local" : "online";
}

export const config = {
  port: Number(process.env.PORT ?? 8080),
  nodeEnv: process.env.NODE_ENV ?? "development",
  demoBanner: process.env.PUBLIC_DEMO_BANNER === "true",

  retrievalProvider: parseRetrieval(process.env.RETRIEVAL_PROVIDER),
  embeddingProvider: parseEmbedding(process.env.EMBEDDING_PROVIDER),
  llmProvider: parseLlm(process.env.LLM_PROVIDER),

  mistralApiKey: process.env.MISTRAL_API_KEY ?? "",
  // Modellnamen konfigurierbar: Der Alias "-latest" kann auf ein Modell zeigen,
  // für das ein Konto kein Limit hat (→ dauerhaft 429). Dann exakten Namen
  // aus dem Mistral-Dashboard (Limits) setzen, z.B. mistral-small-2603.
  mistralChatModel: process.env.MISTRAL_CHAT_MODEL ?? "mistral-small-2603",
  mistralModerationModel:
    process.env.MISTRAL_MODERATION_MODEL ?? "mistral-moderation-latest",
  qdrantUrl: process.env.QDRANT_URL ?? "http://localhost:6333",
  qdrantApiKey: process.env.QDRANT_API_KEY,
  qdrantCollection: process.env.QDRANT_COLLECTION ?? "klexikon",

  demoPassword: process.env.DEMO_PASSWORD ?? "",

  crawlerContact: process.env.CRAWLER_CONTACT ?? "anonymous",

  // Default: GitHub-Archiv, weil das Original-Wiki abgeschaltet wird bzw. schon
  // nicht mehr erreichbar ist. "off" schaltet zurück auf die Live-API.
  grundschulwikiArchiveUrl:
    process.env.GRUNDSCHULWIKI_ARCHIVE_URL ??
    "https://raw.githubusercontent.com/thosor87/grundschulwiki-archiv/main/data",

  ollamaUrl: process.env.OLLAMA_URL ?? "http://localhost:11434",
  ollamaModel: process.env.OLLAMA_MODEL ?? "qwen2.5:7b",

  elevenLabsApiKey: process.env.ELEVENLABS_API_KEY ?? "",
  elevenLabsVoiceId: process.env.ELEVENLABS_VOICE_ID ?? "21m00Tcm4TlvDq8ikWAM",
  elevenLabsModelId: process.env.ELEVENLABS_MODEL_ID ?? "eleven_multilingual_v2",

  // Rate-Limit pro IP und Minute. /ask = LLM+Moderation, /media = ElevenLabs
  // (teurer, daher etwas knapper). 0 schaltet das jeweilige Limit ab.
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000),
  rateLimitAsk: Number(process.env.RATE_LIMIT_ASK ?? 30),
  rateLimitMedia: Number(process.env.RATE_LIMIT_MEDIA ?? 20),
  // Anmeldeversuche (Passwort oder Magic-Link) pro IP und Fenster. 0 = aus.
  rateLimitLogin: Number(process.env.RATE_LIMIT_LOGIN ?? 10),

  requireMistralKey: () => required("MISTRAL_API_KEY"),
};
