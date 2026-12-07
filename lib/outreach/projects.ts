import type { Pool, PoolClient } from "pg";

export type OutreachProject = {
  id: string; name: string; description: string; technologies: string[];
  categoryTags: string[]; url: string | null;
};

export async function outreachProjects(client: Pool | PoolClient, workspaceId: string, revision?: number) {
  const { rows } = await client.query<OutreachProject>(
    `SELECT project.id,project.name,project.description,project.url,
      project.technologies_json AS technologies,project.category_tags_json AS "categoryTags"
     FROM projects project JOIN user_profiles p ON p.id=project.profile_id
     WHERE p.workspace_id=$1 AND ($2::integer IS NULL OR p.revision=$2)
     ORDER BY project.position,project.id`, [workspaceId, revision ?? null],
  );
  return rows;
}
