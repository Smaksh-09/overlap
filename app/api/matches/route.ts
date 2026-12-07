import { json, problem, workspaceRequest } from "@/lib/directory/http";
import { createMatchRun } from "@/lib/matching/store";

export const runtime = "nodejs";

export function POST(req: Request) {
  return workspaceRequest(req, async () => {
    const run = await createMatchRun();
    if (!run) return problem(409, "PROFILE_REQUIRED", "Save a profile before running matches.");
    return json(run, 201);
  });
}
