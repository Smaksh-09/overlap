import { resource, workspaceRequest } from "@/lib/directory/http";
import { readMatchRun } from "@/lib/matching/store";

export const runtime = "nodejs";

export function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  return workspaceRequest(req, async () => resource((await params).runId, "Match run", readMatchRun));
}
