import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { parseRules } from "../lib/profile/rule-parser.ts";
import { profileSchema } from "../lib/profile/schema.ts";
import { readProfile, saveProfile } from "../lib/profile/store.ts";
import { createDatabasePool, loadDatabaseEnvironment } from "../db/config.ts";

test("sample validates and local CV extraction retains editable facts", async () => {
  const sample = profileSchema.parse(
    JSON.parse(
      await readFile(
        new URL("../data/example-profile.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  assert.equal(sample.projects.length, 1);
  const p = parseRules(
    "Mira Shah\nSummary: Backend developer\nSkills: PostgreSQL, TypeScript\nProjects: Notebook\nTechnologies: React, PostgreSQL\nAchievements: Added export\nEducation: Example Institute",
  );
  assert.equal(p.displayName, "Mira Shah");
  assert.deepEqual(p.skills, ["TypeScript", "React", "PostgreSQL"]);
  assert.deepEqual(p.projects[0].achievements, ["Added export"]);
  assert.equal(
    profileSchema.parse(p).education[0].institution,
    "Example Institute",
  );
});

test(
  "PostgreSQL persists edited profiles and rejects stale revisions",
  { skip: process.env.PROFILE_DB_TEST !== "1" },
  async () => {
    loadDatabaseEnvironment();
    process.env.AI_ENABLED = "false";
    const pool = createDatabasePool(true);
    const workspace = "profile-check-" + randomUUID();
    const sample = profileSchema.parse(
      JSON.parse(
        await readFile(
          new URL("../data/example-profile.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    const transaction = async <T,>(
      fn: (client: import("pg").PoolClient) => Promise<T>,
    ) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const value = await fn(client);
        await client.query("COMMIT");
        return value;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    };
    try {
      await pool.query(
        "INSERT INTO workspaces(slug,name) VALUES ($1,'Profile integration check')",
        [workspace],
      );
      assert.equal(
        await transaction((c) => saveProfile(c, workspace, sample, 0)),
        1,
      );
      const edited = { ...sample, headline: "Updated engineering interests" };
      assert.equal(
        await transaction((c) => saveProfile(c, workspace, edited, 1)),
        2,
      );
      assert.deepEqual(await transaction((c) => readProfile(c, workspace)), {
        revision: 2,
        profile: edited,
      });
      await assert.rejects(
        transaction((c) => saveProfile(c, workspace, sample, 1)),
        /REVISION_CONFLICT/,
      );
    } finally {
      try {
        await pool.query("DELETE FROM workspaces WHERE slug=$1", [workspace]);
      } finally {
        await pool.end();
      }
    }
  },
);
