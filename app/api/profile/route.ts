import { z } from "zod";
import { getDatabasePool } from "@/lib/db";
import { profileSchema } from "@/lib/profile/schema";
import { checkAccess } from "@/lib/profile/access";
import { readProfile, saveProfile } from "@/lib/profile/store";
export const runtime = "nodejs";
export const maxDuration = 30;
const failure = () =>
  Response.json(
    {
      error:
        "Profile storage is unavailable. Check the database connection and migrations.",
    },
    { status: 503 },
  );
export async function GET(req: Request) {
  const denied = checkAccess(req);
  if (denied) return denied;
  try {
    const client = await getDatabasePool().connect();
    try {
      return Response.json(await readProfile(client, "default"), {
        headers: { "Cache-Control": "private, no-store" },
      });
    } finally {
      client.release();
    }
  } catch {
    return failure();
  }
}
export async function PATCH(req: Request) {
  const denied = checkAccess(req);
  if (denied) return denied;
  const data = z
    .object({ profile: profileSchema, revision: z.int().nonnegative() })
    .safeParse(await req.json().catch(() => null));
  if (!data.success)
    return Response.json(
      {
        error: data.error.issues
          .map((i) => i.path.join(".") + " — " + i.message)
          .join("\n"),
      },
      { status: 400 },
    );
  try {
    const client = await getDatabasePool().connect();
    try {
      await client.query("BEGIN");
      const revision = await saveProfile(
        client,
        "default",
        data.data.profile,
        data.data.revision,
      );
      await client.query("COMMIT");
      return Response.json({ revision });
    } catch (e) {
      await client.query("ROLLBACK");
      if (e instanceof Error && e.message === "REVISION_CONFLICT")
        return Response.json(
          {
            error: "This profile changed in another tab. Reload before saving.",
          },
          { status: 409 },
        );
      if (e instanceof Error && e.message === "WORKSPACE_MISSING")
        return Response.json(
          { error: "Run npm run seed to initialize the default workspace." },
          { status: 503 },
        );
      return failure();
    } finally {
      client.release();
    }
  } catch {
    return failure();
  }
}
