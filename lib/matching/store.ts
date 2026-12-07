import "server-only";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { getDatabasePool } from "@/lib/db";
import { readMatchingStartups } from "@/lib/directory/store";
import { empty, profileSchema } from "@/lib/profile/schema";
import { readProfile } from "@/lib/profile/store";
import { readCachedVector, type CachedEmbedding } from "@/lib/ai/embedding-cache";
import { embeddingConfiguration } from "@/lib/ai/embedding-provider";
import { contactEmbedding, profileEmbedding } from "@/lib/ai/embedding-content";
import { workspaceAiEnabled } from "@/lib/ai/workspace-ai";
import { hiringFreshnessDays, scoreContact, startupComponents, weights } from "./deterministic";
import { contactEligible, startupEligible } from "./filters";
import { combineScores } from "./hybrid";
import { normalizeText } from "./normalize";
import { rankContacts, shortlist } from "./shortlist";

const settingsSchema = z.object({
  blockedCompanies: z.array(z.string()).catch([]),
  hiringFreshnessDays: z.int().positive().catch(hiringFreshnessDays),
});

export async function createMatchRun() {
  const client = await getDatabasePool().connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const { rows: [workspace] } = await client.query(
      `SELECT id, dataset_revision, settings_json,
        to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS as_of
      FROM workspaces WHERE slug = 'default'`,
    );
    const { profile, revision } = await readProfile(client, "default");
    if (!workspace || !profile) {
      await client.query("ROLLBACK");
      return null;
    }
    const confirmed = profileSchema.parse({
      ...profile,
      preferences: { ...empty.preferences, ...profile.preferences },
    });
    const settings = settingsSchema.parse(workspace.settings_json);
    const blockedCompanies = new Set(settings.blockedCompanies.map(normalizeText));
    const contacted = new Set<string>();
    if (confirmed.preferences.excludeContacted) {
      const { rows } = await client.query<{ contact_id: string }>(
        `SELECT DISTINCT contact_id FROM outreach
        WHERE workspace_id = $1 AND status IN ('CONTACTED','REPLIED','INTERVIEW','REJECTED','CLOSED')`,
        [workspace.id],
      );
      rows.forEach(({ contact_id }) => contacted.add(contact_id));
    }

    const startups = await readMatchingStartups(client, workspace.id);
    const asOf: string = workspace.as_of;
    const eligible = startups
      .filter((startup) => startupEligible(startup, confirmed.preferences, blockedCompanies))
      .flatMap((startup) => {
        const components = startupComponents(confirmed, startup, asOf, settings.hiringFreshnessDays);
        return startup.contacts
          .filter((contact) => contactEligible(contact.id, confirmed.preferences, contacted))
          .map((contact) => ({
            contactId: contact.id,
            startupId: startup.id,
            embeddingHash: contactEmbedding(startup, contact)?.hash ?? null,
            ...scoreContact(confirmed, contact, components),
          }));
      });
    const config = workspaceAiEnabled(workspace.settings_json)
      ? embeddingConfiguration() : { identity: null, reason: "EMBEDDINGS_DISABLED" };
    let scored;
    if (config.identity) {
      const identity = config.identity;
      const fields = `embedding_json, embedding_model, embedding_provider, embedding_content_hash,
        embedding_credential_hash, embedding_failure_reason`;
      const { rows: [profileCache] } = await client.query<CachedEmbedding>(
        `SELECT ${fields} FROM user_profiles WHERE workspace_id=$1`, [workspace.id],
      );
      const { rows: contactCache } = await client.query<CachedEmbedding & { id: string; embedding_input_hash: string | null }>(
        `SELECT id, embedding_input_hash, ${fields} FROM contacts WHERE workspace_id=$1 AND id=ANY($2::uuid[])`,
        [workspace.id, eligible.map(({ contactId }) => contactId)],
      );
      const byId = new Map(contactCache.map((row) => [row.id, row]));
      scored = combineScores(
        eligible,
        readCachedVector(profileCache, profileEmbedding(confirmed)?.hash ?? null, identity),
        eligible.map(({ contactId, embeddingHash }) => {
          const row = byId.get(contactId);
          if (row?.embedding_json != null && row.embedding_input_hash !== embeddingHash) return { reason: "EMBEDDING_CACHE_STALE" };
          return readCachedVector(row, embeddingHash, identity);
        }),
      );
    } else {
      scored = combineScores(eligible, { reason: config.reason ?? "EMBEDDING_CONFIG_INVALID" }, []);
    }
    const { mode, fallbackReason } = scored;
    const results = rankContacts(scored.scores);
    const configHash = createHash("sha256").update(JSON.stringify({
      version: 2,
      mode,
      model: config.identity?.model,
      provider: config.identity?.provider,
      weights,
      preferences: confirmed.preferences,
      blockedCompanies: [...blockedCompanies].sort(),
      hiringFreshnessDays: settings.hiringFreshnessDays,
      asOf,
    })).digest("hex");
    const { rows: [run] } = await client.query<{ id: string }>(
      `INSERT INTO match_runs (
        workspace_id, profile_revision, dataset_revision, weights_json,
        mode, config_hash, status, finished_at, fallback_reason
      ) VALUES ($1, $2, $3, $4, $5, $6, 'COMPLETE', now(), $7)
      RETURNING id`,
      [workspace.id, revision, workspace.dataset_revision, JSON.stringify(weights), mode, configHash, fallbackReason],
    );
    await client.query(
      `INSERT INTO match_results (
        workspace_id, run_id, contact_id, deterministic_score, evidence_coverage,
        semantic_score, final_score, rank, breakdown_json, reason_json
      )
      SELECT $1, $2, "contactId", "deterministicScore", "evidenceCoverage",
        "semanticScore", "finalScore", rank, breakdown, reasons
      FROM jsonb_to_recordset($3::jsonb) AS result(
        "contactId" uuid, "deterministicScore" double precision,
        "evidenceCoverage" double precision, "semanticScore" double precision, "finalScore" double precision,
        rank integer, breakdown jsonb, reasons jsonb
      )`,
      [workspace.id, run.id, JSON.stringify(results)],
    );
    const saved = await readMatchRun(run.id, client);
    await client.query("COMMIT");
    return saved;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

type StoredResult = {
  startupId: string;
  contactId: string;
  rank: number;
  deterministicScore: number;
  semanticScore: number | null;
  finalScore: number;
  evidenceCoverage: number;
};

export async function readMatchRun(runId: string, client: Pool | PoolClient = getDatabasePool()) {
  const { rows: [run] } = await client.query(
    `SELECT r.id AS "runId", r.mode, r.fallback_reason AS "fallbackReason",
      r.profile_revision AS "profileRevision", r.dataset_revision AS "datasetRevision",
      r.created_at AS "createdAt", r.finished_at AS "finishedAt", r.weights_json AS weights,
      (r.profile_revision IS DISTINCT FROM p.revision OR r.dataset_revision <> w.dataset_revision) AS stale,
      COALESCE((
        SELECT jsonb_agg(item ORDER BY item.rank)
        FROM (
          SELECT m.contact_id AS "contactId", c.startup_id AS "startupId", m.rank,
            m.deterministic_score AS "deterministicScore", m.semantic_score AS "semanticScore",
            m.final_score AS "finalScore", m.evidence_coverage AS "evidenceCoverage",
            m.breakdown_json AS breakdown, m.reason_json AS reasons,
            jsonb_build_object('id', c.id, 'name', c.name, 'title', c.title) AS contact,
            jsonb_build_object('id', s.id, 'name', s.name, 'website', s.website,
              'industryTags', s.industry_tags_json, 'country', s.country, 'city', s.city,
              'description', s.description, 'hiringStatus', s.hiring_status, 'workMode', s.work_mode) AS startup
          FROM match_results m
          JOIN contacts c ON c.id = m.contact_id AND c.workspace_id = m.workspace_id
          JOIN startups s ON s.id = c.startup_id AND s.workspace_id = c.workspace_id
          WHERE m.run_id = r.id AND m.workspace_id = w.id
        ) item
      ), '[]'::jsonb) AS results
    FROM match_runs r
    JOIN workspaces w ON w.id = r.workspace_id
    LEFT JOIN user_profiles p ON p.workspace_id = w.id
    WHERE w.slug = 'default' AND r.id = $1 AND r.status = 'COMPLETE'`,
    [runId],
  );
  if (!run) return null;
  return { ...run, shortlist: shortlist(run.results as StoredResult[]) };
}
