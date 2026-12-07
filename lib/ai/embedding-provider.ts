import { createHash } from "node:crypto";
import { z } from "zod";

export type EmbeddingIdentity = {
  provider: string;
  model: string;
  credentialHash: string;
  dimensions?: number;
};

export interface EmbeddingProvider extends EmbeddingIdentity {
  embed(inputs: string[]): Promise<number[][]>;
}

export const vectorSchema = z.array(z.number().finite()).min(1).max(16384)
  .refine((values) => values.some((value) => value !== 0));
const openAiResponse = z.object({
  data: z.array(z.object({ index: z.int().nonnegative(), embedding: vectorSchema })),
});
const geminiResponse = z.object({ embeddings: z.array(z.object({ values: vectorSchema })) });

export function contentHash(input: string) {
  return createHash("sha256").update(input).digest("hex");
}

const errors = [
  "EMBEDDINGS_DISABLED", "EMBEDDING_KEY_MISSING", "EMBEDDING_CONFIG_INVALID",
  "EMBEDDING_AUTH_FAILED", "EMBEDDING_RATE_LIMITED", "EMBEDDING_REQUEST_FAILED",
  "EMBEDDING_RESPONSE_INVALID", "EMBEDDING_TIMEOUT", "EMBEDDING_INPUT_EMPTY",
] as const;
export type EmbeddingFailure = typeof errors[number];
export function recordedEmbeddingFailure(value: unknown) {
  return errors.find((code) => value === code);
}

class EmbeddingError extends Error {
  readonly code: EmbeddingFailure;
  constructor(code: EmbeddingFailure) {
    super(code);
    this.code = code;
  }
}

export function embeddingFailure(error: unknown): EmbeddingFailure {
  return error instanceof EmbeddingError ? error.code : "EMBEDDING_REQUEST_FAILED";
}

type Environment = Readonly<Record<string, string | undefined>>;
function providerConfig(env: Environment) {
  const key = env.EMBEDDING_API_KEY?.trim();
  if (!key || env.AI_ENABLED === "false") return null;
  const base = env.EMBEDDING_BASE_URL?.trim();
  const kind = env.EMBEDDING_PROVIDER?.trim() || (base ? "openai-compatible" : "gemini");
  if (kind !== "gemini" && kind !== "openai-compatible") throw new EmbeddingError("EMBEDDING_CONFIG_INVALID");
  let provider = "https://generativelanguage.googleapis.com/v1beta";
  if (kind === "openai-compatible") {
    try {
      const url = new URL(base || "https://api.openai.com/v1");
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
        throw new Error();
      }
      provider = url.href.replace(/\/+$/, "");
    } catch {
      throw new EmbeddingError("EMBEDDING_CONFIG_INVALID");
    }
  } else if (base && base.replace(/\/+$/, "") !== provider) {
    throw new EmbeddingError("EMBEDDING_CONFIG_INVALID");
  }
  const model = env.EMBEDDING_MODEL?.trim().replace(/^models\//, "") ||
    (kind === "gemini" ? "gemini-embedding-2" : "text-embedding-3-small");
  if (!/^[\w.-]+$/.test(model)) throw new EmbeddingError("EMBEDDING_CONFIG_INVALID");
  const dimensions = kind === "gemini" ? 768 :
    model === "text-embedding-3-small" ? 1536 : model === "text-embedding-3-large" ? 3072 : undefined;
  return { kind, key, identity: { provider, model, dimensions, credentialHash: contentHash("embedding-key-v1:" + key) } };
}

export function embeddingConfiguration(env: Environment = process.env): {
  identity: EmbeddingIdentity | null; reason: EmbeddingFailure | null;
} {
  if (env.AI_ENABLED === "false") return { identity: null, reason: "EMBEDDINGS_DISABLED" };
  try {
    const config = providerConfig(env);
    return config ? { identity: config.identity, reason: null } : { identity: null, reason: "EMBEDDING_KEY_MISSING" };
  } catch (error) {
    return { identity: null, reason: embeddingFailure(error) };
  }
}

export function createEmbeddingProvider(env: Environment = process.env, request: typeof fetch = fetch): EmbeddingProvider | null {
  const config = providerConfig(env);
  if (!config) return null;
  const { kind, key, identity } = config;
  const { provider, model, dimensions } = identity;
  return {
    ...identity,
    async embed(inputs) {
      if (!inputs.length || inputs.some((input) => !input.trim())) throw new EmbeddingError("EMBEDDING_INPUT_EMPTY");
      const gemini = kind === "gemini";
      const resource = "models/" + model;
      const signal = AbortSignal.timeout(15_000);
      let vectors: number[][];
      try {
        const response = await request(gemini ? `${provider}/${resource}:batchEmbedContents` : provider + "/embeddings", {
          method: "POST",
          redirect: "error",
          headers: { "content-type": "application/json", ...(gemini ? { "x-goog-api-key": key } : { authorization: "Bearer " + key }) },
          body: JSON.stringify(gemini ? {
            requests: inputs.map((text) => ({
              model: resource, content: { parts: [{ text: model === "gemini-embedding-2"
                ? "Task: Represent this professional profile for semantic matching.\nText: " + text : text }] },
              outputDimensionality: dimensions,
              ...(model === "gemini-embedding-001" ? { taskType: "SEMANTIC_SIMILARITY" } : {}),
            })),
          } : { model, input: inputs }),
          signal,
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const googleError = z.object({ error: z.object({ details: z.array(z.object({ reason: z.string().optional() })).optional() }) }).safeParse(payload);
          const invalidKey = googleError.data?.error.details?.some(({ reason }) => reason === "API_KEY_INVALID");
          throw new EmbeddingError(response.status === 429 ? "EMBEDDING_RATE_LIMITED" :
            response.status === 401 || response.status === 403 || invalidKey ? "EMBEDDING_AUTH_FAILED" : "EMBEDDING_REQUEST_FAILED");
        }
        if (gemini) {
          vectors = geminiResponse.parse(payload).embeddings.map(({ values }) => values);
        } else {
          const { data } = openAiResponse.parse(payload);
          data.sort((a, b) => a.index - b.index);
          if (data.some(({ index }, position) => index !== position)) throw new EmbeddingError("EMBEDDING_RESPONSE_INVALID");
          vectors = data.map(({ embedding }) => embedding);
        }
      } catch (error) {
        if (signal.aborted) throw new EmbeddingError("EMBEDDING_TIMEOUT");
        if (error instanceof z.ZodError) throw new EmbeddingError("EMBEDDING_RESPONSE_INVALID");
        throw new EmbeddingError(embeddingFailure(error));
      }
      if (vectors.length !== inputs.length || vectors.some((vector) => vector.length !== (dimensions ?? vectors[0].length))) {
        throw new EmbeddingError("EMBEDDING_RESPONSE_INVALID");
      }
      return vectors;
    },
  };
}
