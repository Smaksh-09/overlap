import { recordedEmbeddingFailure, vectorSchema, type EmbeddingIdentity } from "./embedding-provider.ts";

export type CachedEmbedding = {
  embedding_json: unknown;
  embedding_provider: string | null;
  embedding_model: string | null;
  embedding_content_hash: string | null;
  embedding_credential_hash: string | null;
  embedding_failure_reason: string | null;
};

export function readCachedVector(row: CachedEmbedding | undefined, hash: string | null, identity: EmbeddingIdentity) {
  if (!hash) return { reason: "EMBEDDING_INPUT_EMPTY" } as const;
  if (row?.embedding_json == null) {
    return { reason: recordedEmbeddingFailure(row?.embedding_failure_reason) ?? "EMBEDDING_CACHE_MISSING" };
  }
  if (row.embedding_credential_hash !== identity.credentialHash) return { reason: "EMBEDDING_KEY_UNVERIFIED" };
  if (row.embedding_content_hash !== hash || row.embedding_model !== identity.model || row.embedding_provider !== identity.provider) {
    return { reason: "EMBEDDING_CACHE_STALE" };
  }
  const vector = vectorSchema.safeParse(row.embedding_json);
  if (!vector.success || (identity.dimensions && vector.data.length !== identity.dimensions)) {
    return { reason: "EMBEDDING_RESPONSE_INVALID" };
  }
  return { vector: vector.data };
}
