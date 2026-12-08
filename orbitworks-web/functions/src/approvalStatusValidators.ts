import { z } from "zod";

// Declined (12/08): setApprovalStatus payload. Same shape as the website's
// lib/validators/approvalStatus.ts - keep in sync by hand.
// Declining needs a reason; a restore from Declined can carry a note.
export const MAX_DECLINE_REASON = 500;
export const MAX_RESTORE_NOTE = 500;

const status = z.enum(["pending", "approved", "declined"]);

export const setApprovalStatusSchema = z
  .object({
    eventId: z.string().trim().min(1).max(200),
    status,
    jobId: z.string().nullable().optional(),
    reason: z.string().trim().max(MAX_DECLINE_REASON).optional(),
    note: z.string().trim().max(MAX_RESTORE_NOTE).optional(),
  })
  .refine((d) => d.status !== "declined" || (d.reason ?? "").length > 0, {
    message: "A reason is required to decline a shift.",
    path: ["reason"],
  });

export type SetApprovalStatusInput = z.infer<typeof setApprovalStatusSchema>;
