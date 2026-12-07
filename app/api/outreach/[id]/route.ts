import { json, problem } from "@/lib/directory/http";
import { outreachRequest, parseBody, withOutreachId } from "@/lib/outreach/http";
import { editInput } from "@/lib/outreach/schema";
import { readOutreach, updateOutreach } from "@/lib/outreach/store";
import { deliveryPreview } from "@/lib/outreach/test-send";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export function GET(req: Request, { params }: Context) {
  return outreachRequest(req, async () => {
    const { id } = await params;
    return withOutreachId(id, async () => {
      const record = await readOutreach(id);
      return record ? json({ ...record, testDelivery: deliveryPreview() }) : problem(404, "NOT_FOUND", "Outreach record was not found.");
    });
  });
}

export function PATCH(req: Request, { params }: Context) {
  return outreachRequest(req, async () => {
    const { id } = await params;
    return withOutreachId(id, async () => {
      const record = await updateOutreach(id, await parseBody(req, editInput));
      return json({ ...record, testDelivery: deliveryPreview() });
    });
  });
}
