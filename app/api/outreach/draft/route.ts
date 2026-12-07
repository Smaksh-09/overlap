import { json } from "@/lib/directory/http";
import { outreachRequest, parseBody } from "@/lib/outreach/http";
import { draftInput } from "@/lib/outreach/schema";
import { createDraft } from "@/lib/outreach/store";
import { deliveryPreview } from "@/lib/outreach/test-send";

export const runtime = "nodejs";
export const maxDuration = 40;

export function POST(req: Request) {
  return outreachRequest(req, async () => {
    const draft = await createDraft(await parseBody(req, draftInput));
    return json({ ...draft, testDelivery: deliveryPreview() }, 201);
  });
}
