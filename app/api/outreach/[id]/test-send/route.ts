import { json } from "@/lib/directory/http";
import { outreachRequest, parseBody, withOutreachId } from "@/lib/outreach/http";
import { sendInput } from "@/lib/outreach/schema";
import { deliveryPreview, testSend } from "@/lib/outreach/test-send";
import { readOutreach } from "@/lib/outreach/store";

export const runtime = "nodejs";
export const maxDuration = 30;

export function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return outreachRequest(req, async () => {
    const { id } = await params;
    return withOutreachId(id, async () => {
      const { idempotencyKey, revision, confirmUnknownRetry } = await parseBody(req, sendInput);
      const attempt = await testSend(id, idempotencyKey, revision, confirmUnknownRetry);
      if (attempt.status === "PENDING") return json(attempt, 202);
      const draft = await readOutreach(id);
      return json({ ...attempt, draft: draft ? { ...draft, testDelivery: deliveryPreview() } : null });
    });
  });
}
