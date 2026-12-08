import { z } from "zod";

// Declined (12/08): the Decline modal's reason and the restore note. Mirrors
// functions/src/approvalStatusValidators.ts - keep in sync by hand.
export const MAX_DECLINE_REASON = 500;
export const MAX_RESTORE_NOTE = 500;

export const declineReasonSchema = z
  .string()
  .trim()
  .min(1, "Enter a reason.")
  .max(MAX_DECLINE_REASON, `Keep it under ${MAX_DECLINE_REASON} characters.`);

export const restoreNoteSchema = z
  .string()
  .trim()
  .max(MAX_RESTORE_NOTE, `Keep it under ${MAX_RESTORE_NOTE} characters.`);
