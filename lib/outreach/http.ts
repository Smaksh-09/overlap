import { z } from "zod";
import { json, problem, workspaceRequest } from "@/lib/directory/http";
import { OutreachError } from "./store";

export function outreachRequest(req: Request, handle: () => Promise<Response>) {
  return workspaceRequest(req, async () => {
    try {
      return await handle();
    } catch (error) {
      if (error instanceof OutreachError) {
        return json({ error: { code: error.code, message: error.message, details: error.details } }, error.status);
      }
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      console.error("Outreach request failed", typeof code === "string" ? code : "UNEXPECTED_ERROR");
      throw error;
    }
  });
}

export function withOutreachId(id: string, handle: () => Promise<Response>) {
  return z.uuid().safeParse(id).success ? handle() : problem(400, "INVALID_ID", "Expected a UUID.");
}

export async function parseBody<T>(req: Request, schema: z.ZodType<T>) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new OutreachError(400, "INVALID_BODY", "Check the request fields.", parsed.error.issues.map(({ path, message }) =>
      ({ field: path.join("."), message })));
  }
  return parsed.data;
}
