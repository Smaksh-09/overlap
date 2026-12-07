import { Resolver } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import { contentHash, createEmbeddingProvider, embeddingConfiguration, embeddingFailure, vectorSchema, type EmbeddingFailure, type EmbeddingProvider } from "../lib/ai/embedding-provider.ts";
import { contactEmbedding } from "../lib/ai/embedding-content.ts";
import { readCachedVector, type CachedEmbedding } from "../lib/ai/embedding-cache.ts";
import { createDatabasePool, loadDatabaseEnvironment } from "./config.ts";
import { normalizeDomain, normalizeName, startupDataset, type ContactSeed, type EvidenceSeed, type StartupSeed } from "./seed-schema.ts";

const templates = [
  ["cold-email", "Cold email", "EMAIL", "{{roleGoal}} at {{company}}", "Hi {{firstName}},\n\nI’m reaching out about {{roleGoal}} at {{company}}. {{productDetail}}\n\n{{projectPitch}} {{portfolioUrl}}\n\nWould you be open to a short conversation?\n\n{{senderName}}", true],
  ["founder-note", "Short founder note", "EMAIL", "Quick note about {{company}}", "Hi {{firstName}},\n\nI’m interested in {{roleGoal}} at {{company}}. {{projectPitch}}\n\nOpen to a quick chat?\n\n{{senderName}}", false],
  ["social-dm", "LinkedIn / X DM", "LINKEDIN", null, "Hi {{firstName}}, I’m interested in {{roleGoal}} at {{company}}. {{projectPitch}} Would you be open to chatting?", false],
] as const;

type EmbeddingJob = { id: string; input: string; hash: string };

async function checkMailDomains(startups: StartupSeed[]) {
  const resolver = new Resolver({ timeout: 800, tries: 1 });
  const results = new Map<string, boolean>();
  const domains = startups.map(startup => normalizeDomain(startup.website));
  for (let offset = 0; offset < domains.length; offset += 8) {
    await Promise.all(domains.slice(offset, offset + 8).map(async domain => {
      try {
        const records = await resolver.resolveMx(domain);
        results.set(domain, records.some(record => record.exchange.replace(/\.$/, "") !== ""));
      } catch {
        results.set(domain, false);
      }
    }));
  }
  return results;
}

async function replaceSources(client: PoolClient, parent: "startup" | "contact", id: string, sources: EvidenceSeed[]) {
  const column = parent === "startup" ? "startup_id" : "contact_id";
  await client.query("DELETE FROM source_evidence WHERE " + column + " = $1", [id]);
  await client.query(`
    INSERT INTO source_evidence (${column}, field, value_text, url, observed_at, notes)
    SELECT $1, field, "valueText", url, "observedAt", notes
    FROM jsonb_to_recordset($2::jsonb) AS source(field text, "valueText" text, url text, "observedAt" date, notes text)
  `, [id, JSON.stringify(sources)]);
}

async function saveStartup(client: PoolClient, workspaceId: string, startup: StartupSeed, domain: string, mx: boolean) {
  const { rows: [row] } = await client.query<{ id: string }>(`
    INSERT INTO startups (workspace_id, normalized_domain, name, website, description,
      industry_tags_json, tech_stack_json, country, city, funding_stage, team_size_band, work_mode,
      hiring_status, hiring_roles_json, hiring_evidence_date, compensation_info, verification_status, domain_checked_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,now())
    ON CONFLICT (workspace_id, normalized_domain) DO UPDATE SET
      name=EXCLUDED.name, website=EXCLUDED.website, description=EXCLUDED.description,
      industry_tags_json=EXCLUDED.industry_tags_json, tech_stack_json=EXCLUDED.tech_stack_json,
      country=EXCLUDED.country, city=EXCLUDED.city, funding_stage=EXCLUDED.funding_stage, team_size_band=EXCLUDED.team_size_band,
      work_mode=EXCLUDED.work_mode, hiring_status=EXCLUDED.hiring_status, hiring_roles_json=EXCLUDED.hiring_roles_json,
      hiring_evidence_date=EXCLUDED.hiring_evidence_date, compensation_info=EXCLUDED.compensation_info,
      verification_status=EXCLUDED.verification_status, domain_checked_at=EXCLUDED.domain_checked_at, updated_at=now()
    RETURNING id
  `, [workspaceId, domain, startup.name, startup.website, startup.description, JSON.stringify(startup.industryTags),
    JSON.stringify(startup.techStack), startup.country, startup.city, startup.fundingStage, startup.teamSizeBand,
    startup.workMode, startup.hiringStatus, JSON.stringify(startup.hiringRoles), startup.hiringEvidenceDate,
    startup.compensationInfo, mx ? "DOMAIN_VALID" : "UNKNOWN"]);
  const sources = startup.sources.filter(source =>
    startup.hiringStatus !== "ACTIVE_RELEVANT" || source.field !== "hiringStatus" ||
    !/live (?:hiring and role relevance|status) unverified/i.test(source.valueText + " " + source.notes));
  await replaceSources(client, "startup", row.id, sources);
  return row.id;
}

async function saveContact(client: PoolClient, workspaceId: string, startupId: string, startup: StartupSeed,
  contact: ContactSeed, domain: string, mx: boolean, provider: EmbeddingProvider | null, unavailable: EmbeddingFailure | null) {
  const input = contactEmbedding(startup, contact);
  const hash = input?.hash ?? null;
  const emailDomain = contact.publicBusinessEmail?.split("@").at(-1)?.toLowerCase();
  const checked = Boolean(emailDomain && emailDomain === domain);
  const { rows: [row] } = await client.query<CachedEmbedding & { id: string }>(`
    INSERT INTO contacts (workspace_id, startup_id, normalized_name, name, title, bio, education_json,
      experience_json, interests_json, public_business_email, email_source, verification_status,
      email_checked_at, linkedin_url, x_url, source_url, embedding_input_hash)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CASE WHEN $13::boolean THEN now() END,$14,$15,$16,$17)
    ON CONFLICT (startup_id, normalized_name) DO UPDATE SET
      name=EXCLUDED.name, title=EXCLUDED.title, bio=EXCLUDED.bio, education_json=EXCLUDED.education_json,
      experience_json=EXCLUDED.experience_json, interests_json=EXCLUDED.interests_json,
      public_business_email=EXCLUDED.public_business_email, email_source=EXCLUDED.email_source,
      verification_status=EXCLUDED.verification_status, email_checked_at=EXCLUDED.email_checked_at,
      linkedin_url=EXCLUDED.linkedin_url, x_url=EXCLUDED.x_url, source_url=EXCLUDED.source_url,
      embedding_input_hash=EXCLUDED.embedding_input_hash, updated_at=now()
    RETURNING id, embedding_json, embedding_provider, embedding_model, embedding_content_hash,
      embedding_credential_hash, embedding_failure_reason
  `, [workspaceId, startupId, normalizeName(contact.name), contact.name, contact.title, contact.bio,
    JSON.stringify(contact.education), JSON.stringify(contact.experience), JSON.stringify(contact.interests),
    contact.publicBusinessEmail, contact.emailSource, checked && mx ? "DOMAIN_VALID" : "UNKNOWN",
    checked, contact.linkedinUrl, contact.xUrl, contact.sourceUrl, hash]);

  await replaceSources(client, "contact", row.id, contact.sources);
  const usable = provider ? readCachedVector(row, hash, provider).vector :
    hash && row.embedding_content_hash === hash && vectorSchema.safeParse(row.embedding_json).success;
  if (usable) return { job: null, invalidated: false };

  await client.query(`
    UPDATE contacts SET embedding_json=NULL, embedding_provider=NULL, embedding_model=NULL,
      embedding_content_hash=NULL, embedding_credential_hash=NULL, embedding_failure_reason=$2
    WHERE id=$1
  `, [row.id, input ? unavailable : "EMBEDDING_INPUT_EMPTY"]);
  return {
    job: input ? { id: row.id, input: input.text, hash: input.hash } : null,
    invalidated: row.embedding_json !== null,
  };
}

async function cacheEmbeddings(client: PoolClient, workspaceId: string, jobs: EmbeddingJob[], provider: EmbeddingProvider) {
  let cached = 0;
  let failed = 0;
  for (let offset = 0; offset < jobs.length; offset += 8) {
    const batch = jobs.slice(offset, offset + 8);
    let vectors: number[][];
    try {
      vectors = await provider.embed(batch.map(job => job.input));
    } catch (error) {
      const reason = embeddingFailure(error);
      const stop = reason === "EMBEDDING_AUTH_FAILED" || reason === "EMBEDDING_RATE_LIMITED";
      const affected = stop ? jobs.slice(offset) : batch;
      failed += affected.length;
      await client.query(`
        UPDATE contacts AS c SET embedding_failure_reason=$2
        FROM jsonb_to_recordset($1::jsonb) AS job(id uuid, hash text)
        WHERE c.id=job.id AND c.embedding_input_hash=job.hash AND c.embedding_json IS NULL
      `, [JSON.stringify(affected.map(({ id, hash }) => ({ id, hash }))), reason]);
      if (stop) break;
      continue;
    }
    await client.query("BEGIN");
    try {
      const { rowCount } = await client.query(`
        UPDATE contacts AS c SET embedding_json=job.vector, embedding_provider=$2, embedding_model=$3,
          embedding_content_hash=job.hash, embedding_credential_hash=$4, embedding_failure_reason=NULL
        FROM jsonb_to_recordset($1::jsonb) AS job(id uuid, hash text, vector jsonb)
        WHERE c.id=job.id AND c.embedding_input_hash=job.hash
      `, [JSON.stringify(batch.map(({ id, hash }, index) => ({ id, hash, vector: vectors[index] }))), provider.provider, provider.model, provider.credentialHash]);
      if (rowCount) {
        await client.query("UPDATE workspaces SET dataset_revision=dataset_revision+1, updated_at=now() WHERE id=$1", [workspaceId]);
      }
      await client.query("COMMIT");
      cached += rowCount ?? 0;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
  console.log("Embeddings cached: " + cached + ". Provider failures: " + failed + ".");
}

async function seed() {
  const input = JSON.parse(await readFile(new URL("../data/startups.json", import.meta.url), "utf8")) as unknown;
  const startups = startupDataset.parse(input);
  const count = startups.reduce((total, startup) => total + startup.contacts.length, 0);
  if (process.argv.includes("--validate")) {
    console.log("Validated " + startups.length + " startups and " + count + " contacts.");
    return;
  }

  loadDatabaseEnvironment();
  const config = embeddingConfiguration();
  let provider: EmbeddingProvider | null = null;
  try {
    provider = createEmbeddingProvider();
  } catch {
    console.warn("Embedding configuration is invalid. Continuing with deterministic data only.");
  }
  const pool = createDatabasePool(true);
  try {
    const mx = await checkMailDomains(startups);
    const client = await pool.connect();
    try {
      // Maintenance uses a direct connection so this session lock also covers cache refreshes.
      await client.query("SELECT pg_advisory_lock(800250002)");
      let workspaceId: string;
      const jobs: EmbeddingJob[] = [];
      let invalidated = false;
      try {
        await client.query("BEGIN");
        const hash = contentHash(JSON.stringify(startups));
        const { rows: [workspace] } = await client.query<{ id: string }>(`
          INSERT INTO workspaces (slug,name,dataset_hash,dataset_revision) VALUES ('default','Overlap',$1,1)
          ON CONFLICT (slug) DO UPDATE SET dataset_hash=EXCLUDED.dataset_hash,
            dataset_revision=workspaces.dataset_revision + CASE WHEN workspaces.dataset_hash IS DISTINCT FROM EXCLUDED.dataset_hash THEN 1 ELSE 0 END
          RETURNING id
        `, [hash]);
        workspaceId = workspace.id;
        for (const template of templates) {
          await client.query(`
            INSERT INTO templates (workspace_id,slug,name,channel,subject_template,body_template,is_default)
            SELECT $1,$2,$3,$4,$5,$6,
              $7::boolean AND NOT EXISTS (
                SELECT 1 FROM templates WHERE workspace_id=$1 AND channel=$4 AND is_default
              )
            ON CONFLICT (workspace_id,slug) DO UPDATE SET name=EXCLUDED.name, channel=EXCLUDED.channel,
              subject_template=EXCLUDED.subject_template, body_template=EXCLUDED.body_template, updated_at=now()
          `, [workspaceId, ...template]);
        }
        for (const startup of startups) {
          const domain = normalizeDomain(startup.website);
          const domainValid = mx.get(domain) === true;
          const startupId = await saveStartup(client, workspaceId, startup, domain, domainValid);
          for (const contact of startup.contacts) {
            const { job, invalidated: changed } = await saveContact(client, workspaceId, startupId, startup, contact, domain, domainValid, provider, config.reason);
            if (job) jobs.push(job);
            invalidated ||= changed;
          }
        }
        if (invalidated) {
          await client.query("UPDATE workspaces SET dataset_revision=dataset_revision+1, updated_at=now() WHERE id=$1", [workspaceId]);
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }

      console.log("Seeded " + startups.length + " startups and " + count + " contacts. Domains with MX records: " +
        [...mx.values()].filter(Boolean).length + ".");
      if (provider) await cacheEmbeddings(client, workspaceId, jobs, provider);
      else console.log("Embeddings skipped. Existing compatible cached vectors were retained.");
    } finally {
      // Destroying this maintenance connection releases advisory locks even after a failed query.
      client.release(true);
    }
  } finally {
    await pool.end();
  }
}

seed().catch((error: unknown) => {
  console.error("Seed failed:", error instanceof Error ? error.message : "Unexpected error");
  process.exitCode = 1;
});
