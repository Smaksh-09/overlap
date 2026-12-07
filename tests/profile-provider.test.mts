import assert from "node:assert/strict";
import { test } from "node:test";
import { createLlmProvider } from "../lib/ai/llm-provider.ts";
import { empty } from "../lib/profile/schema.ts";
import type { DraftInput } from "../lib/ai/llm-provider.ts";

test("hosted extraction validates provider JSON and works without credentials", async (t) => {
  // This test file runs in its own Node test process.
  delete process.env.AI_API_KEY;
  assert.equal(createLlmProvider(), null);
  Object.assign(process.env, { AI_ENABLED: "true", AI_API_KEY: "fixture", AI_MODEL: "fixture", AI_BASE_URL: "https://fixture.invalid/v1" });
  const provider = createLlmProvider();
  assert(provider);
  const { preferences, ...facts } = empty;
  assert(preferences);
  let reply: unknown = { ...facts, displayName: "Mira Shah" };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] })
  );
  assert.equal((await provider.extractProfile("Mira Shah")).displayName, "Mira Shah");
  reply = { skills: "not an array" };
  await assert.rejects(provider.extractProfile("Mira Shah"));
});

test("Gemini drafting accepts only grounded evidence IDs, links, and numeric claims", async (t) => {
  const id = "6d9f6b88-46d3-4c0c-8735-742dbb39b42a";
  const input: DraftInput = {
    channel: "EMAIL", profile: { name: "Mira", skills: ["TypeScript"], roleGoals: [] },
    project: null, startup: "Example", founder: "Asha",
    evidence: [{ id, field: "description", value: "Builds an analytics notebook.", usedInMatch: true }],
    template: { subject: null, body: "Say hello." }, portfolioUrl: "https://www.example.test/demo",
  };
  const provider = createLlmProvider({ AI_API_KEY: "fixture-key" })!;
  const valid = { subject: "Quick note for Asha", body: `I came across your analytics notebook [${id}]. Could we chat?`, usedEvidenceIds: [id] };
  let payload: unknown = valid;
  t.mock.method(globalThis, "fetch", async (url: Parameters<typeof fetch>[0], options?: RequestInit) => {
    assert.match(String(url), /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
    assert.equal(new Headers(options?.headers).get("x-goog-api-key"), "fixture-key");
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(payload) }] } }] });
  });
  assert.deepEqual(await provider.draftOutreach(input), {
    ...valid, body: "I came across your analytics notebook. Could we chat?\n\nhttps://www.example.test/demo",
  });
  for (const invalid of [
    { ...valid, usedEvidenceIds: [] },
    { ...valid, usedEvidenceIds: ["b6e474bb-5bfa-4a33-a956-7fdab442c516"] },
    { ...valid, body: "I increased revenue by 400%." },
    { ...valid, body: "Visit https://wrong.example.test/" },
    { ...valid, recipient: "unexpected" },
    { ...valid, subject: "Hello\r\nBcc: someone@example.test" },
  ]) {
    payload = invalid;
    await assert.rejects(provider.draftOutreach(input));
  }
});
