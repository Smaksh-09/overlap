import { createHash, timingSafeEqual } from "node:crypto";
export function checkAccess(req: Request) {
  const secret = process.env.APP_ACCESS_SECRET;
  const host = new URL(req.url).hostname;
  if (
    !secret &&
    !process.env.VERCEL &&
    ["localhost", "127.0.0.1", "[::1]"].includes(host)
  )
    return;
  if (!secret)
    return Response.json(
      { error: "Configure APP_ACCESS_SECRET to open this workspace." },
      { status: 503 },
    );
  const digest = (s: string) => createHash("sha256").update(s).digest();
  if (
    !timingSafeEqual(
      digest(req.headers.get("authorization") ?? ""),
      digest("Bearer " + secret),
    )
  )
    return Response.json(
      { error: "Enter the workspace password." },
      { status: 401 },
    );
}
