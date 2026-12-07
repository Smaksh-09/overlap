import assert from "node:assert/strict";
import { test } from "node:test";
import { empty } from "../lib/profile/schema.ts";
import { normalizeSkill, normalizeIndustry, industryMatches } from "../lib/matching/normalize.ts";
import { scoreContact, startupComponents } from "../lib/matching/deterministic.ts";
import { contactEligible, startupEligible } from "../lib/matching/filters.ts";
import { rankContacts, shortlist } from "../lib/matching/shortlist.ts";
import type { CandidateContact, CandidateStartup } from "../lib/matching/types.ts";

const contact: CandidateContact = {
  id: "first", title: "Co-founder", education: [], experience: [], interests: [],
  linkedinUrl: null, xUrl: null, publicBusinessEmail: null, emailSource: "NONE", sources: [],
};
const startup: CandidateStartup = {
  id: "company", name: "Example", normalizedDomain: "example.com", country: null,
  industryTags: [], techStack: [], fundingStage: null, teamSizeBand: null, workMode: "UNKNOWN",
  hiringStatus: "UNKNOWN", hiringRoles: [], hiringEvidenceDate: null, contacts: [contact], sources: [],
};

test("normalizes aliases without conflating different technologies", () => {
  assert.equal(normalizeSkill("Java 21"), "java");
  assert.equal(normalizeSkill("Next.js"), "nextjs");
  assert.equal(normalizeSkill("Postgres"), "postgresql");
  assert.notEqual(normalizeSkill("Java"), normalizeSkill("JavaScript"));
  assert.equal(normalizeIndustry("Developer tooling"), "developer-tools");
  assert.ok(industryMatches("ai", "ai-agents"));
  assert.ok(!industryMatches("ai-agents", "ai"));
});

test("uses neutral shrinkage and distinct coverage, with a deduplicated company stack", () => {
  const now = "2026-12-07";
  const profile = { ...empty, skills: ["Java 21"] };
  const unknown = scoreContact(profile, contact, startupComponents(profile, startup, now));
  assert.equal(unknown.finalScore, 50);
  assert.equal(unknown.evidenceCoverage, 0);
  assert.equal(unknown.breakdown.warnings.length, 4);
  const partial = scoreContact(profile, contact, startupComponents(profile, {
    ...startup, techStack: ["Java", "Java 21"], hiringStatus: "ACTIVE_RELEVANT",
    hiringEvidenceDate: "2026-09-07",
  }, now));
  assert.equal(partial.evidenceCoverage, 25 / 60);
  assert.ok(Math.abs(partial.finalScore - 70.83333333333333) < 1e-9);
  assert.equal(partial.breakdown.components.find((item) => item.feature === "hiringSignals")?.value, null);
  const fresh = startupComponents(profile, { ...startup, hiringStatus: "ACTIVE_RELEVANT", hiringEvidenceDate: "2026-09-08" }, now);
  assert.equal(fresh.find((item) => item.feature === "hiringSignals")?.value, 1);
});

test("strict filters exclude explicit conflicts and preserve unknowns", () => {
  const preferences = { ...empty.preferences, strictCountry: true, strictWorkMode: true, workModes: ["Remote"] };
  assert.ok(startupEligible(startup, preferences, new Set()));
  assert.ok(!startupEligible({ ...startup, country: "Canada" }, preferences, new Set()));
  assert.ok(!startupEligible({ ...startup, workMode: "ONSITE" }, preferences, new Set()));
  assert.ok(startupEligible({ ...startup, country: "INDIA", workMode: "REMOTE" }, preferences, new Set()));
  assert.ok(!startupEligible(startup, preferences, new Set(["example.com"])));
  assert.ok(contactEligible("first", preferences, new Set(["first"])));
  assert.ok(!contactEligible("first", { ...preferences, excludeContacted: true }, new Set(["first"])));
});

test("ranks by score, coverage and ID and shortlists one founder per startup", () => {
  const input = [
    { contactId: "z", startupId: "B", finalScore: 65, evidenceCoverage: 0.3 },
    { contactId: "b", startupId: "A", finalScore: 70, evidenceCoverage: 0.4 },
    { contactId: "c", startupId: "C", finalScore: 70, evidenceCoverage: 0.2 },
    { contactId: "a", startupId: "A", finalScore: 70, evidenceCoverage: 0.4 },
  ];
  const ranked = rankContacts(input);
  assert.deepEqual(ranked.map((item) => item.contactId), ["a", "b", "c", "z"]);
  assert.deepEqual(shortlist(ranked).map((item) => item.rank), [1, 3, 4]);
});
