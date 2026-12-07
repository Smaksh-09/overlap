import { json, problem } from "@/lib/directory/http";
import { outreachRequest } from "@/lib/outreach/http";
import { listFilters } from "@/lib/outreach/schema";
import { listOutreach } from "@/lib/outreach/store";

export const runtime = "nodejs";

export function GET(req: Request) {
  return outreachRequest(req, async () => {
    const filters = listFilters.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!filters.success) return problem(400, "INVALID_FILTER", "Check the status, channel, and due filters.");
    return json({ outreach: await listOutreach(filters.data) });
  });
}
