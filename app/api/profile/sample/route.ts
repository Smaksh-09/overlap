import sample from "@/data/example-profile.json";
import { json, workspaceRequest } from "@/lib/directory/http";
import { profileSchema } from "@/lib/profile/schema";

export const runtime = "nodejs";

export function POST(req: Request) {
  return workspaceRequest(req, async () => json({ profile: profileSchema.parse(sample) }));
}
