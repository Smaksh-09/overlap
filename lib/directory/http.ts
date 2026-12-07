import { z } from "zod";
import { checkAccess } from "@/lib/profile/access";

export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function problem(status: number, code: string, message: string) {
  return json({ error: { code, message } }, status);
}

export async function workspaceRequest(req: Request, handle: () => Promise<Response>) {
  const denied = checkAccess(req);
  if (denied) {
    const { error } = await denied.json();
    return problem(denied.status, denied.status === 401 ? "UNAUTHORIZED" : "ACCESS_UNAVAILABLE", error);
  }
  try {
    return await handle();
  } catch {
    return problem(503, "WORKSPACE_UNAVAILABLE", "Workspace data is unavailable. Check the server configuration.");
  }
}

export async function resource(id: string, kind: string, read: (id: string) => Promise<unknown>) {
  if (!z.uuid().safeParse(id).success) {
    return problem(400, "INVALID_ID", "Expected a UUID.");
  }
  const row = await read(id);
  return row ? json(row) : problem(404, "NOT_FOUND", `${kind} was not found.`);
}
