import "server-only";
import type { Pool, PoolClient } from "pg";
import type { z } from "zod";
import { getDatabasePool } from "@/lib/db";
import { readProfile } from "@/lib/profile/store";
import { createLlmProvider, llmConfigured, llmFailure } from "@/lib/ai/llm-provider";
import { workspaceAiEnabled } from "@/lib/ai/workspace-ai";
import { selectProject } from "./project-selector";
import { outreachProjects } from "./projects";
import { renderTemplate } from "./template-engine";
import { canTrackTransition, duplicateWarning, type Status } from "./tracker";
import { body, subject, type draftInput, type editInput, type listFilters } from "./schema";

export class OutreachError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

export async function outreachTransaction<T>(operation: (client: PoolClient) => Promise<T>) {
  const client = await getDatabasePool().connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function addEvent(client: PoolClient, id: string, type: string, metadata: object = {}) {
  return client.query("INSERT INTO outreach_events (outreach_id,type,metadata_json) VALUES ($1,$2,$3)", [id, type, metadata]);
}

const joins = `FROM outreach o
  JOIN workspaces w ON w.id=o.workspace_id
  JOIN contacts c ON c.id=o.contact_id AND c.workspace_id=o.workspace_id
  JOIN startups s ON s.id=c.startup_id AND s.workspace_id=c.workspace_id`;
const due = "(o.status IN ('CONTACTED','REPLIED') AND coalesce(o.next_follow_up_at <= now(), false))";
const duplicateQuery = `SELECT other.id, other.contact_id AS "contactId", person.startup_id AS "startupId",
    other.channel, other.status, other.updated_at AS "updatedAt"
  FROM outreach other JOIN contacts person ON person.id=other.contact_id AND person.workspace_id=other.workspace_id
  WHERE other.workspace_id=w.id AND person.startup_id=s.id AND other.id<>o.id
  ORDER BY other.updated_at DESC, other.id DESC LIMIT 1`;
const columns = `o.id, o.contact_id AS "contactId", s.id AS "startupId", o.channel, o.subject, o.status,
  o.draft_mode AS "draftMode", o.template_id AS "templateId", o.revision,
  o.approved_revision AS "approvedRevision", o.approved_at AS "approvedAt", o.sent_at AS "sentAt",
  o.next_follow_up_at AS "nextFollowUpAt", o.created_at AS "createdAt", o.updated_at AS "updatedAt",
  c.name AS "contactName", s.name AS "startupName", ${due} AS "followUpDue",
  (SELECT row_to_json(history) FROM (${duplicateQuery}) history) AS duplicate`;

function withDuplicate<T extends { id: string; contactId: string; startupId: string; duplicate: { id: string; contactId: string; startupId: string } | null }>(row: T) {
  const { duplicate, ...item } = row;
  return { ...item, duplicateWarning: duplicateWarning(duplicate ? [duplicate] : [], item.contactId, item.startupId, item.id) };
}

export async function listOutreach(filters: z.infer<typeof listFilters>) {
  const { rows } = await getDatabasePool().query(
    `SELECT ${columns} ${joins} WHERE w.slug='default'
       AND ($1::outreach_status IS NULL OR o.status=$1)
       AND ($2::outreach_channel IS NULL OR o.channel=$2)
       AND ($3::boolean IS NULL OR ${due}=$3)
     ORDER BY o.updated_at DESC,o.id DESC`,
    [filters.status ?? null, filters.channel ?? null, filters.due ?? null],
  );
  return rows.map(withDuplicate);
}

export async function readOutreach(id: string, client: Pool | PoolClient = getDatabasePool()) {
  const { rows: [row] } = await client.query(
    `SELECT ${columns}, o.body, o.notes, c.public_business_email AS "publicBusinessEmail",
      (SELECT e.metadata_json->>'previewUrl' FROM outreach_events e
        WHERE e.outreach_id=o.id AND e.type='TEST_SEND_ACCEPTED' ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS "previewUrl",
      (SELECT CASE WHEN a.status='PENDING' AND a.created_at < now()-interval '2 minutes' THEN 'UNKNOWN' ELSE a.status END
        FROM test_send_attempts a WHERE a.outreach_id=o.id AND a.draft_revision=o.revision
        ORDER BY a.created_at DESC,a.id DESC LIMIT 1) AS "testAttempt",
      COALESCE((SELECT e.metadata_json->'usedEvidenceIds' FROM outreach_events e
        WHERE e.outreach_id=o.id AND e.type IN ('DRAFT_CREATED','DRAFT_REGENERATED') ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1),'[]'::jsonb) AS "usedEvidenceIds",
      (SELECT e.metadata_json->>'fallbackReason' FROM outreach_events e
        WHERE e.outreach_id=o.id AND e.type IN ('DRAFT_CREATED','DRAFT_REGENERATED') ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS "fallbackReason",
      (SELECT e.metadata_json->'project' FROM outreach_events e
        WHERE e.outreach_id=o.id AND e.type IN ('DRAFT_CREATED','DRAFT_REGENERATED') ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1) AS "selectedProject",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'type', e.type,
        'metadata', e.metadata_json, 'occurredAt', e.occurred_at) ORDER BY e.occurred_at, e.id)
        FROM outreach_events e WHERE e.outreach_id=o.id),'[]'::jsonb) AS events
     ${joins} WHERE w.slug='default' AND o.id=$1`,
    [id],
  );
  return row ? withDuplicate(row) : null;
}

function requireOutreach(row: unknown): asserts row {
  if (!row) throw new OutreachError(404, "NOT_FOUND", "Outreach record was not found.");
}

export async function lockOutreach(client: PoolClient, id: string) {
  const { rows: [row] } = await client.query<{
    id: string; workspace_id: string; contact_id: string; channel: string; status: Status; subject: string | null;
    body: string; revision: number; approved_revision: number | null;
    next_follow_up_at: Date | null; notes: string | null;
  }>(
    "SELECT o.* FROM outreach o JOIN workspaces w ON w.id=o.workspace_id WHERE w.slug='default' AND o.id=$1 FOR UPDATE OF o",
    [id],
  );
  requireOutreach(row);
  return row;
}

export function createDraft(input: z.infer<typeof draftInput>) {
  return outreachTransaction(async (client) => {
    const { rows: [contact] } = await client.query<{
      id: string; name: string; company: string; startup_id: string; workspace_id: string;
      tech_stack_json: string[]; industry_tags_json: string[]; product_detail: string | null; settings_json: unknown;
    }>(`SELECT c.id,c.name,c.startup_id,c.workspace_id,s.name AS company,s.tech_stack_json,s.industry_tags_json,w.settings_json,
      (SELECT e.value_text FROM source_evidence e WHERE e.startup_id=s.id AND e.field='description'
       AND e.value_text=s.description ORDER BY e.observed_at DESC,e.id LIMIT 1) AS product_detail
      FROM contacts c JOIN startups s ON s.id=c.startup_id AND s.workspace_id=c.workspace_id
      JOIN workspaces w ON w.id=c.workspace_id WHERE w.slug='default' AND c.id=$1 FOR UPDATE OF s`, [input.contactId]);
    if (!contact) throw new OutreachError(404, "CONTACT_NOT_FOUND", "Contact was not found.");
    if (input.draftId) {
      const current = await lockOutreach(client, input.draftId);
      if (current.contact_id !== contact.id || current.channel !== input.channel)
        throw new OutreachError(409, "DRAFT_MISMATCH", "The draft belongs to another contact or channel.");
      if (current.revision !== input.revision)
        throw new OutreachError(409, "REVISION_CONFLICT", "Reload this draft before regenerating it.");
      if (!["DRAFT","READY","TEST_SENT"].includes(current.status))
        throw new OutreachError(409, "HISTORICAL_OUTREACH", "Create a new draft for historical outreach.");
      const pending = await client.query("SELECT 1 FROM test_send_attempts WHERE outreach_id=$1 AND status='PENDING'", [input.draftId]);
      if (pending.rowCount) throw new OutreachError(409, "TEST_SEND_PENDING", "Resolve the outstanding test-send attempt first.");
    }
    const { rows: history } = await client.query<{
      id: string; contactId: string; startupId: string; channel: string; status: Status; updatedAt: Date;
    }>(`SELECT o.id,o.contact_id AS "contactId",c.startup_id AS "startupId",o.channel,o.status,o.updated_at AS "updatedAt"
      FROM outreach o JOIN contacts c ON c.id=o.contact_id AND c.workspace_id=o.workspace_id
      WHERE o.workspace_id=$1 AND c.startup_id=$2 ORDER BY o.updated_at DESC,o.id DESC LIMIT 1`,
    [contact.workspace_id, contact.startup_id]);
    const warning = duplicateWarning(history, contact.id, contact.startup_id);
    if (warning && !input.allowDuplicate && !input.draftId) {
      throw new OutreachError(409, "DUPLICATE_OUTREACH", "Outreach already exists for this contact or startup. Confirm to create another draft.", warning);
    }
    const { profile, revision } = await readProfile(client, "default");
    if (!profile) throw new OutreachError(409, "PROFILE_REQUIRED", "Save a profile before creating outreach.");
    const { rows: [template] } = await client.query<{ id: string; subject_template: string | null; body_template: string }>(
      `SELECT id,subject_template,body_template FROM templates
       WHERE workspace_id=$1 AND ($2::uuid IS NULL OR id=$2)
       AND (channel=$3 OR ($3='X' AND slug='social-dm' AND channel='LINKEDIN'))
       ORDER BY is_default DESC,slug,id LIMIT 1`, [contact.workspace_id, input.templateId ?? null, input.channel],
    );
    if (!template) throw new OutreachError(404, "TEMPLATE_NOT_FOUND", "A saved template for this channel was not found.");
    const projects = await outreachProjects(client, contact.workspace_id, revision);
    const project = input.selectedProjectId
      ? projects.find(({ id }) => id === input.selectedProjectId)
      : selectProject(projects, contact.tech_stack_json, contact.industry_tags_json);
    if (input.selectedProjectId && !project) throw new OutreachError(404, "PROJECT_NOT_FOUND", "The selected project was not found on the saved profile.");
    const singleLine = (value: string) => value.replace(/\s+/g, " ").trim();
    const tokens = {
      firstName: singleLine(contact.name).split(" ")[0] || "there",
      company: singleLine(contact.company),
      roleGoal: singleLine(profile.preferences?.roles?.[0] || "engineering opportunities"),
      senderName: singleLine(profile.displayName),
      productDetail: contact.product_detail?.trim(),
      projectPitch: project ? `I worked on ${project.name}. ${project.description}`.trim() : undefined,
      portfolioUrl: project?.url ?? profile.links?.[0],
      skillSummary: profile.skills?.slice(0, 3).join(", "),
    };
    const renderedBody = body.safeParse(renderTemplate(template.body_template, tokens));
    const renderedSubject = input.channel === "EMAIL"
      ? subject.safeParse(renderTemplate(template.subject_template ?? "", tokens)) : null;
    let draftMode: "AI" | "TEMPLATE" = "TEMPLATE";
    let fallbackReason: string | null = null;
    let usedEvidenceIds: string[] = [];
    let draftBody = renderedBody.data;
    let draftSubject = renderedSubject?.data ?? null;
    if (input.aiEnabled !== false) {
      if (!workspaceAiEnabled(contact.settings_json)) {
        fallbackReason = "AI_DISABLED";
      } else if (!llmConfigured()) {
        fallbackReason = "AI_UNAVAILABLE";
      } else {
        const { rows: evidence } = await client.query<{ id: string; field: string; value: string; usedInMatch: boolean }>(
          `WITH latest AS (
            SELECT m.breakdown_json FROM match_results m
            JOIN match_runs r ON r.id=m.run_id AND r.workspace_id=m.workspace_id
            JOIN workspaces w ON w.id=r.workspace_id
            WHERE m.contact_id=$1 AND w.id=$3 AND r.status='COMPLETE'
              AND r.profile_revision=$4 AND r.dataset_revision=w.dataset_revision
            ORDER BY r.finished_at DESC NULLS LAST,r.created_at DESC,r.id DESC LIMIT 1
          )
          SELECT e.id,e.field,e.value_text AS value,EXISTS (
            SELECT 1 FROM latest, jsonb_path_query(breakdown_json,'$.components[*].evidence[*].id') AS edge
            WHERE edge=to_jsonb(e.id)
          ) AS "usedInMatch"
          FROM source_evidence e WHERE
            (e.contact_id=$1 AND e.field IN ('title','bio','experience','education','interests')) OR
            (e.startup_id=$2 AND e.field IN ('description','techStack','industryTags'))
          ORDER BY (e.field='description') DESC, "usedInMatch" DESC, e.observed_at DESC, e.id
          LIMIT 12`, [contact.id, contact.startup_id, contact.workspace_id, revision],
        );
        const clean = (value: string, limit: number) => value
          .replace(/(?:https?:\/\/|www\.|mailto:)\S+/gi, "")
          .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, "").trim().slice(0, limit);
        try {
          const provider = createLlmProvider();
          if (!provider) throw new Error("LLM_UNAVAILABLE");
          const generated = await provider.draftOutreach({
            channel: input.channel,
            founder: clean(contact.name, 100),
            startup: clean(contact.company, 100),
            profile: {
              name: clean(profile.displayName, 100),
              skills: (profile.skills as string[]).slice(0, 12).map((skill) => clean(skill, 80)),
              roleGoals: ((profile.preferences?.roles ?? []) as string[]).slice(0, 4).map((role) => clean(role, 80)),
            },
            project: project ? {
              name: clean(project.name, 120), description: clean(project.description, 1000),
              skills: project.technologies.slice(0, 12).map((skill) => clean(skill, 80)),
            } : null,
            evidence: evidence.map((item) => ({ ...item, value: clean(item.value, 700) })).filter(({ value }) => value),
            portfolioUrl: tokens.portfolioUrl,
            template: { subject: template.subject_template ? clean(template.subject_template, 200) : null, body: clean(template.body_template, 1200) },
          });
          draftMode = "AI";
          draftBody = generated.body;
          draftSubject = generated.subject;
          usedEvidenceIds = generated.usedEvidenceIds;
        } catch (error) {
          console.warn("Outreach draft generation fallback", llmFailure(error));
          fallbackReason = "AI_DRAFT_FAILED";
        }
      }
    }
    if (!draftBody || (input.channel === "EMAIL" && !draftSubject)) {
      throw new OutreachError(422, "INVALID_TEMPLATE_DRAFT", "The template did not produce a valid subject and body.");
    }
    const { rows: [draft] } = input.draftId
      ? await client.query<{ id: string }>(
        `UPDATE outreach SET template_id=$2,subject=$3,body=$4,draft_mode=$5,status='DRAFT',
          approved_revision=NULL,approved_at=NULL,sent_at=NULL,revision=revision+1,updated_at=now()
          WHERE id=$1 RETURNING id`, [input.draftId, template.id, draftSubject, draftBody, draftMode])
      : await client.query<{ id: string }>(
        `INSERT INTO outreach (workspace_id,contact_id,template_id,channel,subject,body,draft_mode)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [contact.workspace_id, contact.id, template.id, input.channel, draftSubject, draftBody, draftMode]);
    await addEvent(client, draft.id, input.draftId ? "DRAFT_REGENERATED" : "DRAFT_CREATED", {
      templateId: template.id, projectId: project?.id ?? null, project: project ?? null,
      duplicateOverride: !input.draftId && Boolean(warning), usedEvidenceIds, fallbackReason,
    });
    return readOutreach(draft.id, client);
  });
}

export function updateOutreach(id: string, input: z.infer<typeof editInput>) {
  return outreachTransaction(async (client) => {
    const row = await lockOutreach(client, id);
    if (row.revision !== input.revision) throw new OutreachError(409, "REVISION_CONFLICT", "Reload this record before editing or approving it.");
    const nextSubject = input.subject === undefined ? row.subject : input.subject;
    const nextBody = input.body ?? row.body;
    const edited = nextSubject !== row.subject || nextBody !== row.body;
    if (edited && !["DRAFT", "READY", "TEST_SENT"].includes(row.status)) {
      throw new OutreachError(409, "HISTORICAL_OUTREACH", "Create a new draft to change historical message content.");
    }
    if (edited && input.approve) throw new OutreachError(409, "SAVE_BEFORE_APPROVAL", "Save edits before approving the saved revision.");
    if (row.channel === "EMAIL" ? !subject.safeParse(nextSubject).success : nextSubject !== null) {
      throw new OutreachError(400, "INVALID_SUBJECT", "Email requires a single-line subject. Social drafts use body text only.");
    }
    const nextStatus = input.status ?? (input.approve ? "READY" : edited ? "DRAFT" : row.status);
    const editingTestedDraft = edited && row.status === "TEST_SENT" && nextStatus === "DRAFT";
    const transitionAllowed = editingTestedDraft || canTrackTransition(
      row.status, nextStatus, input.approve === true, input.confirmContacted === true, input.correctionReason,
    );
    if (!transitionAllowed || (edited && nextStatus !== "DRAFT") || (input.approve && nextStatus !== "READY")) {
      throw new OutreachError(409, "INVALID_TRANSITION", "This status transition or approval is unavailable.");
    }
    const { rowCount } = await client.query(
      "SELECT 1 FROM test_send_attempts WHERE outreach_id=$1 AND draft_revision=$2 AND status='PENDING'",
      [id, row.revision],
    );
    if (rowCount) throw new OutreachError(409, "TEST_SEND_PENDING", "Resolve the outstanding test-send attempt before editing.");
    const invalidateApproval = edited || nextStatus !== "READY";
    const firstApproval = input.approve === true && row.approved_revision !== row.revision;
    const nextFollowUpAt = input.nextFollowUpAt === undefined ? row.next_follow_up_at : input.nextFollowUpAt;
    const nextNotes = input.notes === undefined ? row.notes : input.notes;
    const metadataChanged = String(nextFollowUpAt && new Date(nextFollowUpAt).toISOString()) !==
      String(row.next_follow_up_at?.toISOString() ?? null) || nextNotes !== row.notes;
    if (!edited && !firstApproval && !metadataChanged && nextStatus === row.status) return readOutreach(id, client);
    await client.query(`UPDATE outreach SET subject=$2,body=$3,status=$4::outreach_status,next_follow_up_at=$5,notes=$6,
      revision=revision+CASE WHEN $7 THEN 1 ELSE 0 END,
      draft_mode=CASE WHEN $7 THEN 'MANUAL' ELSE draft_mode END,
      approved_revision=CASE WHEN $8 THEN NULL WHEN $9 THEN revision ELSE approved_revision END,
      approved_at=CASE WHEN $8 THEN NULL WHEN $9 THEN now() ELSE approved_at END,
      sent_at=CASE WHEN $4::outreach_status='CONTACTED' AND status<>'CONTACTED' THEN now()
                  WHEN $4::outreach_status='DRAFT' AND status<>'DRAFT' THEN NULL ELSE sent_at END,
      updated_at=now() WHERE id=$1`,
    [id, nextSubject, nextBody, nextStatus, nextFollowUpAt, nextNotes, edited, invalidateApproval, firstApproval]);
    if (edited) await addEvent(client, id, "DRAFT_EDITED", { revision: row.revision + 1 });
    if (firstApproval) await addEvent(client, id, "DRAFT_APPROVED", { revision: row.revision });
    if (metadataChanged) await addEvent(client, id, "TRACKING_UPDATED", { nextFollowUpAt });
    if (nextStatus !== row.status) await addEvent(client, id, input.correctionReason ? "STATUS_CORRECTED" : "STATUS_CHANGED",
      { from: row.status, to: nextStatus, reason: input.correctionReason, confirmedContacted: input.confirmContacted === true });
    return readOutreach(id, client);
  });
}
