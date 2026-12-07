import { resource, workspaceRequest } from "@/lib/directory/http";
import { readStartup } from "@/lib/directory/store";

export const runtime = "nodejs";

export function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return workspaceRequest(req, async () => resource((await params).id, "Startup", readStartup));
}
