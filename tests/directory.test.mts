import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { startupDataset } from "../db/seed-schema.ts";
import { profileSchema } from "../lib/profile/schema.ts";

const base = process.env.DIRECTORY_TEST_URL;

test("seeded directory and sample profile routes return JSON", { skip: !base }, async () => {
  const seeded = startupDataset.parse(JSON.parse(await readFile(
    new URL("../data/startups.json", import.meta.url), "utf8",
  )));
  const secret = process.env.APP_ACCESS_SECRET;
  const headers: Record<string, string> = secret ? { Authorization: `Bearer ${secret}` } : {};
  async function request(path: string, expected = 200, method = "GET") {
    const response = await fetch(new URL(path, base), { method, headers });
    assert.equal(response.status, expected, path);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response.json();
  }

  const { startups } = await request("/api/startups");
  assert.equal(startups.length, seeded.length);
  const contacts = new Set<string>();
  for (const expected of seeded) {
    const startup = startups.find((row: { website: string }) => row.website === expected.website);
    assert.ok(startup, expected.name);
    assert.ok(startup.sources.length);
    assert.deepEqual(startup.industryTags, expected.industryTags);
    assert.deepEqual(startup, await request(`/api/startups/${startup.id}`));
    assert.equal(startup.contacts.length, expected.contacts.length, expected.name);
    for (const founder of startup.contacts) {
      assert.ok(expected.contacts.some((contact) => contact.name === founder.name));
      const { startup: parent, latestMatch, suggestedProject, ...contact } = await request(`/api/contacts/${founder.id}`);
      if (suggestedProject !== null) assert.ok(suggestedProject.name);
      assert.equal(parent.id, startup.id);
      assert.deepEqual(parent.sources, startup.sources);
      assert.deepEqual(contact, founder);
      assert.ok(founder.sources.length);
      if (founder.emailSource === "NONE") assert.equal(founder.publicBusinessEmail, null);
      if (latestMatch !== null) {
        assert.equal(typeof latestMatch.finalScore, "number");
        assert.equal(typeof latestMatch.stale, "boolean");
        assert.ok(latestMatch.breakdown);
      }
      assert.ok(!contacts.has(founder.id));
      contacts.add(founder.id);
    }
  }
  assert.equal(contacts.size, seeded.reduce((sum, row) => sum + row.contacts.length, 0));

  const first = seeded[0];
  const filters = new URLSearchParams({
    q: first.name, country: first.country.toLowerCase(), industry: first.industryTags[0],
    workMode: first.workMode, hiringStatus: first.hiringStatus,
  });
  const filtered = await request(`/api/startups?${filters}`);
  assert.ok(filtered.startups.some((row: { website: string }) => row.website === first.website));
  assert.ok(filtered.startups.every((row: typeof first) =>
    row.country === first.country && row.industryTags.includes(first.industryTags[0])
    && row.workMode === first.workMode && row.hiringStatus === first.hiringStatus));
  assert.equal((await request("/api/startups?workMode=INVALID", 400)).error.code, "INVALID_FILTER");
  assert.equal((await request("/api/startups/invalid", 400)).error.code, "INVALID_ID");
  assert.equal((await request(`/api/contacts/${randomUUID()}`, 404)).error.code, "NOT_FOUND");

  const before = await fetch(new URL("/api/profile", base), { headers }).then((res) => {
    assert.equal(res.status, 200);
    return res.json();
  });
  const { profile } = await request("/api/profile/sample", 200, "POST");
  const fixture = JSON.parse(await readFile(new URL("../data/example-profile.json", import.meta.url), "utf8"));
  assert.deepEqual(profile, profileSchema.parse(fixture));
  const after = await fetch(new URL("/api/profile", base), { headers }).then((res) => {
    assert.equal(res.status, 200);
    return res.json();
  });
  assert.deepEqual(after, before);
  console.log(`Verified ${startups.length} startups and ${contacts.size} contacts over HTTP.`);
});
