import { z } from "zod";
import { channels, statuses } from "./tracker.ts";

export const subject = z.string().max(200).regex(/^[^\r\n\x00]+$/).trim().min(1);
export const body = z.string().trim().min(1).max(12_000);
export const draftInput = z.strictObject({
  contactId: z.uuid(),
  channel: z.enum(channels).default("EMAIL"),
  templateId: z.uuid().optional(),
  selectedProjectId: z.uuid().optional(),
  aiEnabled: z.boolean().optional(),
  allowDuplicate: z.boolean().default(false),
  draftId: z.uuid().optional(),
  revision: z.int().positive().optional(),
}).refine(({ draftId, revision }) => Boolean(draftId) === Boolean(revision), "Draft regeneration requires its saved revision.");
export const editInput = z.strictObject({
  revision: z.int().positive(),
  subject: subject.nullable().optional(),
  body: body.optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  nextFollowUpAt: z.iso.datetime({ offset: true }).nullable().optional(),
  status: z.enum(statuses).optional(),
  approve: z.boolean().optional(),
  confirmContacted: z.boolean().optional(),
  correctionReason: z.string().trim().min(1).max(500).optional(),
});
export const sendInput = z.object({
  idempotencyKey: z.string().trim().min(1).max(128),
  revision: z.int().positive().optional(),
  confirmUnknownRetry: z.boolean().optional(),
});
export const listFilters = z.object({
  channel: z.enum(channels).optional(),
  status: z.enum(statuses).optional(),
  due: z.enum(["true", "false"]).optional(),
});
