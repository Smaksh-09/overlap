import { z } from "zod";
import { getDatabasePool } from "@/lib/db";
import { workspaceRequest, json, problem } from "@/lib/directory/http";
import { llmConfigured } from "@/lib/ai/llm-provider";
import { embeddingConfiguration } from "@/lib/ai/embedding-provider";
import { workspaceAiEnabled } from "@/lib/ai/workspace-ai";
import { deliveryPreview } from "@/lib/outreach/test-send";

export const runtime = "nodejs";
const patch = z.strictObject({ aiEnabled: z.boolean() });

function settingsResponse(row?: { settings_json: unknown }) {
  if (!row) return problem(503, "WORKSPACE_MISSING", "Initialize the workspace before configuring settings.");
  const mail = deliveryPreview();
  return json({
    aiEnabled: workspaceAiEnabled(row.settings_json),
    aiConfigured: llmConfigured(),
    embeddingConfigured: Boolean(embeddingConfiguration({ ...process.env, AI_ENABLED: "true" }).identity),
    mailMode: mail.mode,
    testRecipient: mail.recipient,
  });
}

export function GET(req: Request) {
  return workspaceRequest(req, async () => {
    const { rows: [row] } = await getDatabasePool().query(
      "SELECT settings_json FROM workspaces WHERE slug='default'",
    );
    return settingsResponse(row);
  });
}

export function PATCH(req: Request) {
  return workspaceRequest(req, async () => {
    const input = patch.safeParse(await req.json().catch(() => null));
    if (!input.success) return problem(400, "INVALID_SETTINGS", "Provide only the boolean aiEnabled setting.");
    const { rows: [row] } = await getDatabasePool().query(
      `UPDATE workspaces SET settings_json=settings_json || jsonb_build_object('aiEnabled',$1::boolean),
        updated_at=now() WHERE slug='default' RETURNING settings_json`,
      [input.data.aiEnabled],
    );
    return settingsResponse(row);
  });
}
