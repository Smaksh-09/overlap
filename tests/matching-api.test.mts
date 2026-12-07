import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import pg from "pg";
import { loadDatabaseEnvironment } from "../db/config.ts";

test("match endpoints persist a seeded ranking and flag stale profile and dataset revisions", {
  skip: process.env.MATCH_API_TEST !== "1",
  timeout: process.env.MATCH_API_HYBRID === "1" ? 300_000 : 90_000,
}, async () => {
  loadDatabaseEnvironment();
  const hybrid = process.env.MATCH_API_HYBRID === "1";
  const schema = "matching_test_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL!);
  // Each app connection is scoped to the test schema and uses the direct database endpoint.
  if (!process.env.DATABASE_DIRECT_URL && url.hostname.endsWith(".neon.tech")) {
    url.hostname = url.hostname.replace("-pooler.", ".");
  }
  const maintenance = new pg.Pool({ connectionString: url.href, connectionTimeoutMillis: 12_000 });
  url.searchParams.set("options", `-csearch_path=${schema}`);
  const appEnv = {
    ...process.env, DATABASE_URL: url.href, DATABASE_DIRECT_URL: url.href, AI_ENABLED: "true",
    EMBEDDING_PROVIDER: "gemini", EMBEDDING_MODEL: "gemini-embedding-2", EMBEDDING_BASE_URL: "",
    EMBEDDING_API_KEY: hybrid ? "phase-five-test-key" : "",
    NODE_OPTIONS: hybrid ? [process.env.NODE_OPTIONS, "--import=./tests/fixtures/mock-embedding-fetch.mjs"].filter(Boolean).join(" ") : process.env.NODE_OPTIONS,
  };
  const secret = randomUUID();
  const port = process.env.MATCH_API_TEST_PORT ?? "3194";
  let server: ReturnType<typeof spawn> | undefined;
  const client = await maintenance.connect();

  try {
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET LOCAL search_path TO ${schema}`);
    const migrations = new URL("../db/migrations/", import.meta.url);
    for (const file of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
      await client.query(await readFile(new URL(file, migrations), "utf8"));
    }
    if (!hybrid) {
      await client.query(`INSERT INTO workspaces SELECT * FROM public.workspaces WHERE slug = 'default'`);
      // Rehydrate enum values into the isolated schema's enum types.
      await client.query(`INSERT INTO startups SELECT copied.*
        FROM public.startups s JOIN workspaces w ON w.id = s.workspace_id
        CROSS JOIN LATERAL jsonb_populate_record(NULL::startups, to_jsonb(s)) copied`);
      await client.query(`INSERT INTO contacts SELECT copied.*
        FROM public.contacts c JOIN workspaces w ON w.id = c.workspace_id
        CROSS JOIN LATERAL jsonb_populate_record(NULL::contacts, to_jsonb(c)) copied`);
      await client.query(`INSERT INTO source_evidence SELECT e.* FROM public.source_evidence e
        WHERE e.startup_id IN (SELECT id FROM startups) OR e.contact_id IN (SELECT id FROM contacts)`);
    }
    await client.query("COMMIT");

    const scoped = new pg.Client({ connectionString: url.href });
    try {
      await scoped.connect();
      const { rows: [current] } = await scoped.query("SELECT current_schema() AS schema");
      assert.equal(current.schema, schema);
    } finally {
      await scoped.end();
    }

    if (hybrid) {
      const seed = spawn(process.execPath, ["db/seed.ts"], { env: appEnv, windowsHide: true, stdio: "pipe" });
      let output = "";
      seed.stdout.on("data", (chunk) => { output += chunk.toString(); });
      seed.stderr.on("data", (chunk) => { output += chunk.toString(); });
      const [code] = await once(seed, "close");
      assert.equal(code, 0, output);
      const { rows: [cached] } = await client.query(`SELECT
        count(*)::int AS total, count(embedding_credential_hash)::int AS ready FROM ${schema}.contacts`);
      assert.ok(cached.total > 0);
      assert.equal(cached.ready, cached.total, output);
      const batchCalls = output.match(/MOCK_EMBEDDING_REQUEST/g)?.length ?? 0;
      assert.ok(batchCalls > 0 && batchCalls < cached.total);
      console.log(`Cached ${cached.ready} contact vectors in ${batchCalls} provider batches.`);
    }

    let profileCalls = 0;
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", port], {
      env: { ...appEnv, APP_ACCESS_SECRET: secret },
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr?.on("data", (chunk) => { profileCalls += chunk.toString().match(/MOCK_EMBEDDING_REQUEST/g)?.length ?? 0; });
    const base = `http://127.0.0.1:${port}`;
    const headers = { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" };
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(base + "/profile").catch(() => null);
      if (response?.ok) break;
      assert.ok(attempt < 30 && server.exitCode === null, "Next.js failed to start");
      await delay(250);
    }
    async function request(path: string, status: number, method = "GET", body?: unknown) {
      const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await res.json();
      assert.equal(res.status, status, `${path} ${JSON.stringify(data.error ?? "")}`);
      return data;
    }

    assert.equal((await request("/api/matches", 409, "POST")).error.code, "PROFILE_REQUIRED");
    const { profile } = await request("/api/profile/sample", 200, "POST");
    assert.equal((await request("/api/profile", 200, "PATCH", { profile, revision: 0 })).revision, 1);
    const run = await request("/api/matches", 201, "POST");
    const { startups } = await request("/api/startups", 200);
    const totalContacts = startups.reduce((sum: number, item: { contacts: unknown[] }) => sum + item.contacts.length, 0);
    assert.equal(run.mode, hybrid ? "HYBRID" : "DETERMINISTIC");
    assert.equal(run.fallbackReason, hybrid ? null : "EMBEDDING_KEY_MISSING");
    assert.equal(run.stale, false);
    assert.equal(run.results.length, totalContacts);
    assert.ok(totalContacts > 0);
    assert.equal(run.shortlist.length, startups.length);
    const first = run.results[0];
    const spread = first.finalScore - run.results.at(-1).finalScore;
    assert.ok(spread >= 15, `Expected a visible seed score spread, got ${spread}`);
    for (const result of run.results) {
      assert.equal(result.finalScore, hybrid ? result.deterministicScore * 0.75 + 25 : result.deterministicScore);
      assert.equal(result.semanticScore, hybrid ? 100 : null);
      assert.ok(result.breakdown.components.length);
    }
    assert.deepEqual(await request(`/api/matches/${run.runId}`, 200), run);
    const founder = await request(`/api/contacts/${first.contactId}`, 200);
    assert.equal(founder.latestMatch.runId, run.runId);
    assert.deepEqual(founder.latestMatch.breakdown, first.breakdown);

    assert.equal((await request("/api/profile", 200, "PATCH", { profile, revision: 1 })).revision, 2);
    assert.equal((await request(`/api/matches/${run.runId}`, 200)).stale, true);
    const next = await request("/api/matches", 201, "POST");
    assert.equal(next.stale, false);
    await client.query(`UPDATE ${schema}.workspaces SET dataset_revision = dataset_revision + 1`);
    assert.equal((await request(`/api/matches/${next.runId}`, 200)).stale, true);
    if (hybrid) {
      assert.equal(profileCalls, 1, "Only the initial profile write should call the provider");
      await client.query(`UPDATE ${schema}.contacts SET embedding_json=NULL,embedding_model=NULL,
        embedding_provider=NULL,embedding_content_hash=NULL,embedding_credential_hash=NULL,
        embedding_failure_reason='EMBEDDING_RATE_LIMITED' WHERE id=$1`, [first.contactId]);
      const partial = await request("/api/matches", 201, "POST");
      assert.equal(partial.mode, "DETERMINISTIC");
      assert.equal(partial.fallbackReason, "EMBEDDING_RATE_LIMITED");
      assert.ok(partial.results.every((score: { semanticScore: number | null }) => score.semanticScore === null));
      await request("/api/profile", 200, "PATCH", { profile: { ...profile, skills: ["Mock invalid key"] }, revision: 2 });
      const invalid = await request("/api/matches", 201, "POST");
      assert.equal(invalid.mode, "DETERMINISTIC");
      assert.equal(invalid.fallbackReason, "EMBEDDING_AUTH_FAILED");
      assert.equal(profileCalls, 2);
    }
    console.log(`Verified ${totalContacts} ${run.mode} scores across ${startups.length} startups with a ${spread.toFixed(1)}-point spread.`);
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    try {
      await client.query("ROLLBACK");
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      client.release();
      await maintenance.end();
    }
  }
});
