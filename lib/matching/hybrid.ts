import type { readCachedVector } from "../ai/embedding-cache.ts";

function scaled(vector: readonly number[]) {
  const magnitude = vector.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  if (!Number.isFinite(magnitude) || magnitude === 0) return null;
  return vector.map((value) => value / magnitude);
}

export function cosineScore(a: readonly number[], b: readonly number[]) {
  if (!a.length || a.length !== b.length) return null;
  const left = scaled(a);
  const right = scaled(b);
  if (!left || !right) return null;
  let dot = 0, sumA = 0, sumB = 0;
  for (let index = 0; index < left.length; index++) {
    dot += left[index] * right[index];
    sumA += left[index] ** 2;
    sumB += right[index] ** 2;
  }
  const cosine = dot / (Math.sqrt(sumA) * Math.sqrt(sumB));
  return 50 * (1 + Math.max(-1, Math.min(1, cosine)));
}

type Cached = ReturnType<typeof readCachedVector>;
export function combineScores<T extends { deterministicScore: number }>(
  candidates: readonly T[], profile: Cached, contacts: readonly Cached[],
): { mode: "HYBRID" | "DETERMINISTIC"; fallbackReason: string | null;
  scores: (T & { semanticScore: number | null; finalScore: number })[];
} {
  const fallback = (fallbackReason: string) => ({
    mode: "DETERMINISTIC" as const,
    fallbackReason,
    scores: candidates.map((candidate) => ({ ...candidate, semanticScore: null, finalScore: candidate.deterministicScore })),
  });
  const profileVector = profile.vector;
  if (!profileVector) return fallback(profile.reason ?? "EMBEDDING_CACHE_MISSING");
  if (!candidates.length) return fallback("NO_ELIGIBLE_CONTACTS");
  if (contacts.length !== candidates.length) return fallback("EMBEDDING_CACHE_MISSING");
  const similarities = contacts.map(({ vector }) => vector ? cosineScore(profileVector, vector) : null);
  if (similarities.some((score) => score === null)) {
    const reasons = contacts.flatMap(({ reason }) => reason ? [reason] : []);
    return fallback(reasons.find((reason) => reason !== "EMBEDDING_CACHE_MISSING") ??
      reasons[0] ?? "EMBEDDING_DIMENSION_MISMATCH");
  }
  return {
    mode: "HYBRID" as const,
    fallbackReason: null,
    scores: candidates.map((candidate, index) => ({
      ...candidate,
      semanticScore: similarities[index]!,
      finalScore: 0.75 * candidate.deterministicScore + 0.25 * similarities[index]!,
    })),
  };
}
