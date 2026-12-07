import type { Pool, PoolClient } from "pg";
import {
  createEmbeddingProvider,
  embeddingConfiguration,
  embeddingFailure,
} from "../ai/embedding-provider.ts";
import { profileEmbedding } from "../ai/embedding-content.ts";
import { readCachedVector, type CachedEmbedding } from "../ai/embedding-cache.ts";
import { workspaceAiEnabled } from "../ai/workspace-ai.ts";
import type { Profile } from "./schema.ts";

export async function readProfile(client: Pool | PoolClient, workspace: string) {
  const {
    rows: [row],
  } = await client.query(
    `SELECT display_name AS "displayName",headline,bio,education_json AS education,
    experience_json AS experience,skills_json AS skills,interests_json AS interests,links_json AS links,preferences_json AS preferences,revision,
    COALESCE((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name',name,'description',description,'technologies',technologies_json,
    'achievements',achievements_json,'url',url)) ORDER BY position,id) FROM projects WHERE profile_id=p.id),'[]') AS projects
    FROM user_profiles p WHERE workspace_id=(SELECT id FROM workspaces WHERE slug=$1)`,
    [workspace],
  );
  if (!row) return { profile: null, revision: 0 };
  const { revision, ...profile } = row;
  return { profile, revision };
}

// Caller owns the transaction. Lock the workspace to serialize first saves as well as edits.
export async function saveProfile(
  client: PoolClient,
  workspace: string,
  profile: Profile,
  expected: number,
) {
  const {
    rows: [ws],
  } = await client.query("SELECT id, settings_json FROM workspaces WHERE slug=$1 FOR UPDATE", [
    workspace,
  ]);
  if (!ws) throw Error("WORKSPACE_MISSING");
  const {
    rows: [previous],
  } = await client.query(
    "SELECT id,revision FROM user_profiles WHERE workspace_id=$1",
    [ws.id],
  );
  if ((previous?.revision ?? 0) !== expected) throw Error("REVISION_CONFLICT");
  const rev = expected + 1;
  const {
    rows: [row],
  } = await client.query<CachedEmbedding & { id: string }>(
    `INSERT INTO user_profiles(workspace_id,display_name,headline,bio,education_json,experience_json,skills_json,interests_json,links_json,preferences_json,revision)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(workspace_id) DO UPDATE SET
    display_name=excluded.display_name,headline=excluded.headline,bio=excluded.bio,education_json=excluded.education_json,experience_json=excluded.experience_json,
    skills_json=excluded.skills_json,interests_json=excluded.interests_json,links_json=excluded.links_json,preferences_json=excluded.preferences_json,revision=excluded.revision,updated_at=now()
    RETURNING id,embedding_json,embedding_content_hash,embedding_provider,embedding_model,
      embedding_credential_hash,embedding_failure_reason`,
    [
      ws.id,
      profile.displayName,
      profile.headline,
      profile.bio,
      ...[
        profile.education,
        profile.experience,
        profile.skills,
        profile.interests,
        profile.links,
        profile.preferences,
      ].map((v) => JSON.stringify(v)),
      rev,
    ],
  );
  await client.query("DELETE FROM projects WHERE profile_id=$1", [row.id]);
  for (const [position, p] of profile.projects.entries())
    await client.query(
      "INSERT INTO projects(profile_id,position,name,description,technologies_json,achievements_json,url) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [
        row.id,
        position,
        p.name,
        p.description,
        JSON.stringify(p.technologies),
        JSON.stringify(p.achievements),
        p.url ?? null,
      ],
    );
  const input = profileEmbedding(profile);
  const config = workspaceAiEnabled(ws.settings_json)
    ? embeddingConfiguration() : { identity: null, reason: "EMBEDDINGS_DISABLED" };
  let reason = input ? config.reason : "EMBEDDING_INPUT_EMPTY";
  if (input && config.identity) {
    if (readCachedVector(row, input.hash, config.identity).vector) return rev;
    let vector: number[] | undefined;
    try {
      [vector] = await createEmbeddingProvider()!.embed([input.text]);
    } catch (error) {
      reason = embeddingFailure(error);
    }
    if (vector) {
      await client.query(
        `UPDATE user_profiles SET embedding_json=$1,embedding_content_hash=$2,embedding_model=$3,
          embedding_provider=$4,embedding_credential_hash=$5,embedding_failure_reason=NULL WHERE id=$6`,
        [JSON.stringify(vector), input.hash, config.identity.model, config.identity.provider, config.identity.credentialHash, row.id],
      );
      return rev;
    }
  } else if (input && row.embedding_content_hash === input.hash && row.embedding_json) {
    return rev;
  }
  await client.query(
    `UPDATE user_profiles SET embedding_json=NULL,embedding_content_hash=NULL,embedding_model=NULL,
      embedding_provider=NULL,embedding_credential_hash=NULL,embedding_failure_reason=$1 WHERE id=$2`,
    [reason, row.id],
  );
  return rev;
}
