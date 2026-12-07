import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmbeddingProvider, embeddingConfiguration, embeddingFailure } from "../lib/ai/embedding-provider.ts";
import { readCachedVector, type CachedEmbedding } from "../lib/ai/embedding-cache.ts";
import { profileEmbedding, contactEmbedding } from "../lib/ai/embedding-content.ts";
import { empty } from "../lib/profile/schema.ts";
import { combineScores, cosineScore } from "../lib/matching/hybrid.ts";

test("builds stable structured inputs without personal fields and skips empty content", () => {
  assert.equal(profileEmbedding(empty), null);
  const profile = {
    ...empty, displayName: "Private name", headline: "Private headline", links: ["https://example.test"],
    skills: ["TypeScript", "SQL", "SQL"], interests: ["Developer tools"],
    experience: [{ company: "Example", role: "Engineer", description: "Reporting. me@example.test https://example.test/about" }],
  };
  const encoded = profileEmbedding(profile)!;
  assert.ok(encoded.text.includes("Reporting."));
  assert.ok(!encoded.text.includes("Private"));
  assert.ok(!encoded.text.includes("example.test"));
  assert.equal(encoded.hash, profileEmbedding({ ...profile, skills: ["SQL", "TypeScript"] })?.hash);
  assert.equal(contactEmbedding({ techStack: [], industryTags: [] }, { title: "", education: [], experience: [], interests: [] }), null);
});

test("uses Gemini's ordered synchronous batch API and validates dimensions and errors", async () => {
  const env = { EMBEDDING_API_KEY: "fixture-key" };
  const vector = [1, ...Array(767).fill(0)];
  const provider = createEmbeddingProvider(env, async (url, init) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents");
    assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "fixture-key");
    const { requests } = JSON.parse(String(init?.body));
    assert.equal(requests[0].outputDimensionality, 768);
    assert.match(requests[0].content.parts[0].text, /candidate A$/);
    assert.match(requests[1].content.parts[0].text, /candidate B$/);
    return Response.json({ embeddings: [{ values: vector }, { values: vector.map((v) => -v) }] });
  })!;
  assert.equal((await provider.embed(["candidate A", "candidate B"]))[1][0], -1);
  await assert.rejects(provider.embed([" "]), (error) => embeddingFailure(error) === "EMBEDDING_INPUT_EMPTY");
  for (const [response, reason] of [
    [Response.json({ embeddings: [{ values: [1, 0] }] }), "EMBEDDING_RESPONSE_INVALID"],
    [Response.json({}, { status: 429 }), "EMBEDDING_RATE_LIMITED"],
    [Response.json({ error: { details: [{ reason: "API_KEY_INVALID" }] } }, { status: 400 }), "EMBEDDING_AUTH_FAILED"],
  ] as const) {
    const instance = createEmbeddingProvider(env, async () => response)!;
    await assert.rejects(instance.embed(["valid"]), (error) => embeddingFailure(error) === reason);
  }
});

test("rejects cache entries with changed data, credential, model, or vector", () => {
  const identity = { ...embeddingConfiguration({ EMBEDDING_API_KEY: "test" }).identity!, dimensions: 2 };
  const row: CachedEmbedding = {
    embedding_json: [1, 0], embedding_provider: identity.provider, embedding_model: identity.model,
    embedding_content_hash: "current", embedding_credential_hash: identity.credentialHash, embedding_failure_reason: null,
  };
  assert.deepEqual(readCachedVector(row, "current", identity).vector, [1, 0]);
  assert.equal(readCachedVector(row, "new", identity).reason, "EMBEDDING_CACHE_STALE");
  assert.equal(readCachedVector(row, "current", { ...identity, credentialHash: "new" }).reason, "EMBEDDING_KEY_UNVERIFIED");
  assert.equal(readCachedVector(row, "current", { ...identity, model: "new" }).reason, "EMBEDDING_CACHE_STALE");
  assert.equal(readCachedVector({ ...row, embedding_json: [0, 0] }, "current", identity).reason, "EMBEDDING_RESPONSE_INVALID");
  assert.equal(embeddingConfiguration({}).reason, "EMBEDDING_KEY_MISSING");
});

test("normalizes cosine and applies the exact 75/25 formula or falls back for every contact", () => {
  assert.equal(cosineScore([1, 0], [1, 0]), 100);
  assert.equal(cosineScore([1, 0], [-1, 0]), 0);
  assert.equal(cosineScore([1, 0], [0, 1]), 50);
  assert.equal(cosineScore([1e300, 0], [1e-300, 0]), 100);
  assert.equal(cosineScore([0, 0], [1, 1]), null);
  assert.equal(cosineScore([1], [1, 0]), null);
  const candidates = [{ deterministicScore: 76 }, { deterministicScore: 40 }];
  const profile = { vector: [1, 0] };
  const combined = combineScores(candidates, profile, [{ vector: [0.65, Math.sqrt(1 - 0.65 ** 2)] }, { vector: [0, 1] }]);
  assert.equal(combined.mode, "HYBRID");
  assert.equal(combined.scores[0].finalScore, 77.625);
  const fallback = combineScores(candidates, profile, [{ vector: [0, 1] }, { reason: "EMBEDDING_RATE_LIMITED" }]);
  assert.equal(fallback.mode, "DETERMINISTIC");
  assert.equal(fallback.fallbackReason, "EMBEDDING_RATE_LIMITED");
  assert.deepEqual(fallback.scores.map(({ finalScore, semanticScore }) => [finalScore, semanticScore]), [[76, null], [40, null]]);
});
