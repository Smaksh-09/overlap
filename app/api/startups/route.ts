import { json, problem, workspaceRequest } from "@/lib/directory/http";
import { listStartups, startupFilters } from "@/lib/directory/store";

export const runtime = "nodejs";

export function GET(req: Request) {
  return workspaceRequest(req, async () => {
    const filters = startupFilters.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!filters.success) {
      return problem(400, "INVALID_FILTER", filters.error.issues.map(
        (issue) => `${issue.path.join(".")}: ${issue.message}`,
      ).join("; "));
    }
    return json({ startups: await listStartups(filters.data) });
  });
}
