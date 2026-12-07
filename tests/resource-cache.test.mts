import assert from "node:assert/strict";
import { test } from "node:test";
import { createResourceCache } from "../app/resource-cache.ts";

test("reuses reads on navigation and deduplicates a request in flight", async () => {
  const cache = createResourceCache();
  let calls = 0;
  const request = async () => ++calls;
  const first = cache.read("/api/profile", request);
  assert.equal(cache.read("/api/profile", request), first);
  assert.equal(await first, 1);
  assert.equal(await cache.read("/api/profile", request), 1);
  assert.equal(calls, 1);
});

test("an older request cannot overwrite a mutation result or repopulate invalidated data", async () => {
  const cache = createResourceCache();
  let resolveOld!: (value: string) => void;
  const stale = cache.read("/api/contacts/id", () => new Promise((resolve) => { resolveOld = resolve; }));
  await Promise.resolve();
  cache.invalidate("/api/contacts");
  cache.write("/api/contacts/id", "new");
  resolveOld("old");
  await stale;
  assert.equal(await cache.read("/api/contacts/id", async () => "unexpected"), "new");
});
