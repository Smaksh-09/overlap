import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { getDatabasePool } from "@/lib/db";
import { outreachProjects } from "@/lib/outreach/projects";
import { selectProject } from "@/lib/outreach/project-selector";

export const startupFilters = z.object({
  q: z.string().trim().max(150).optional(),
  country: z.string().trim().min(1).max(100).optional(),
  industry: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80).optional(),
  workMode: z.enum(["REMOTE", "HYBRID", "ONSITE", "UNKNOWN"]).optional(),
  hiringStatus: z.enum(["ACTIVE_RELEVANT", "SIGNAL_RELEVANT", "UNRELATED_OPENING", "UNKNOWN"]).optional(),
});

const startupFields = `
  s.id, s.name, s.website, s.description, s.country, s.city,
  s.normalized_domain AS "normalizedDomain", s.industry_tags_json AS "industryTags",
  s.tech_stack_json AS "techStack", s.funding_stage AS "fundingStage",
  s.team_size_band AS "teamSizeBand", s.work_mode AS "workMode",
  s.hiring_status AS "hiringStatus", s.hiring_roles_json AS "hiringRoles",
  s.hiring_evidence_date::text AS "hiringEvidenceDate",
  s.compensation_info AS "compensationInfo", s.verification_status AS "verificationStatus",
  to_json(s.domain_checked_at) AS "domainCheckedAt"`;
const contactFields = `
  c.id, c.startup_id AS "startupId", c.name, c.title, c.bio,
  c.education_json AS education, c.experience_json AS experience, c.interests_json AS interests,
  c.public_business_email AS "publicBusinessEmail", c.email_source AS "emailSource",
  c.verification_status AS "verificationStatus", to_json(c.email_checked_at) AS "emailCheckedAt",
  c.linkedin_url AS "linkedinUrl", c.x_url AS "xUrl", c.source_url AS "sourceUrl"`;

function sources(parent: "s.id" | "c.id") {
  const field = parent === "s.id" ? "startup_id" : "contact_id";
  return `COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'field', e.field, 'valueText', e.value_text,
      'url', e.url, 'observedAt', e.observed_at, 'notes', e.notes
    ) ORDER BY e.observed_at DESC, e.field, e.id)
    FROM source_evidence e WHERE e.${field} = ${parent}
  ), '[]'::jsonb) AS sources`;
}

const startupWithContacts = `
  SELECT ${startupFields}, ${sources("s.id")},
    COALESCE((
      SELECT jsonb_agg(person ORDER BY person.name, person.id)
      FROM (
        SELECT ${contactFields}, ${sources("c.id")}
        FROM contacts c WHERE c.startup_id = s.id AND c.workspace_id = w.id
      ) person
    ), '[]'::jsonb) AS contacts
  FROM startups s JOIN workspaces w ON w.id = s.workspace_id
  WHERE w.slug = 'default'`;

export async function readMatchingStartups(client: PoolClient, workspaceId: string) {
  const { rows } = await client.query<import("@/lib/matching/types").CandidateStartup>(
    `${startupWithContacts} AND w.id = $1`,
    [workspaceId],
  );
  return rows;
}

export async function listStartups(filters: z.infer<typeof startupFilters>) {
  const { q, country, industry, workMode, hiringStatus } = filters;
  const { rows } = await getDatabasePool().query(
    `${startupWithContacts}
    AND ($1::text IS NULL OR strpos(lower(concat_ws(' ', s.name, s.description, s.normalized_domain)), lower($1)) > 0)
    AND ($2::text IS NULL OR lower(s.country) = lower($2))
    AND ($3::text IS NULL OR s.industry_tags_json ? $3)
    AND ($4::work_mode IS NULL OR s.work_mode = $4)
    AND ($5::hiring_status IS NULL OR s.hiring_status = $5)
    ORDER BY lower(s.name), s.id`,
    [q ?? null, country ?? null, industry ?? null, workMode ?? null, hiringStatus ?? null],
  );
  return rows;
}

export async function readStartup(id: string) {
  const { rows } = await getDatabasePool().query(
    `${startupWithContacts} AND s.id = $1`,
    [id],
  );
  return rows[0];
}

export async function readContact(id: string) {
  const { rows } = await getDatabasePool().query(
    `SELECT ${contactFields}, ${sources("c.id")}, w.id AS "workspaceId",
      (SELECT row_to_json(company) FROM (SELECT ${startupFields}, ${sources("s.id")}) company) AS startup,
      (
        SELECT row_to_json(matched) FROM (
          SELECT r.id AS "runId", r.mode, r.fallback_reason AS "fallbackReason",
            r.profile_revision AS "profileRevision", r.dataset_revision AS "datasetRevision",
            r.finished_at AS "finishedAt",
            (r.profile_revision IS DISTINCT FROM p.revision OR r.dataset_revision <> w.dataset_revision) AS stale,
            m.rank, m.deterministic_score AS "deterministicScore",
            m.semantic_score AS "semanticScore", m.final_score AS "finalScore",
            m.evidence_coverage AS "evidenceCoverage", m.breakdown_json AS breakdown,
            m.reason_json AS reasons
          FROM match_results m
          JOIN match_runs r ON r.id = m.run_id AND r.workspace_id = m.workspace_id
          LEFT JOIN user_profiles p ON p.workspace_id = w.id
          WHERE m.contact_id = c.id AND m.workspace_id = w.id AND r.status = 'COMPLETE'
          ORDER BY coalesce(r.finished_at, r.created_at) DESC, r.created_at DESC, r.id DESC
          LIMIT 1
        ) matched
      ) AS "latestMatch"
    FROM contacts c
    JOIN startups s ON s.id = c.startup_id AND s.workspace_id = c.workspace_id
    JOIN workspaces w ON w.id = c.workspace_id
    WHERE w.slug = 'default' AND c.id = $1`,
    [id],
  );
  if (!rows[0]) return;
  const { workspaceId, ...contact } = rows[0];
  const projects = await outreachProjects(getDatabasePool(), workspaceId);
  const suggestedProject = selectProject(projects, contact.startup.techStack, contact.startup.industryTags);
  return { ...contact, suggestedProject: suggestedProject ?? null };
}
