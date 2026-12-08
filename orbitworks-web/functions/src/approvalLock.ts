// Approved = locked (Emilio, Nov 29): once a session is approved nothing
// that changes its hours or pay can be written - times, employee, job site,
// a manual timestamp inside it, delete, tips, the job - until it is set back
// to Pending (setApprovalStatus "pending"). Every callable checks it.
export const APPROVED_SESSION_MESSAGE =
  "This session is approved. Set it to Pending on Timesheet Approvals before changing it.";

export function isApproved(data: { status?: unknown } | undefined | null): boolean {
  return data?.status === "approved";
}

// Declined (12/08): a declined session is locked exactly like an approved
// one until it is set back to Pending or Approved.
export const DECLINED_SESSION_MESSAGE =
  "This session is declined. Set it to Pending on Timesheet Approvals before changing it.";

export function isDeclined(data: { status?: unknown } | undefined | null): boolean {
  return data?.status === "declined";
}

export function isLocked(data: { status?: unknown } | undefined | null): boolean {
  return isApproved(data) || isDeclined(data);
}

export function lockedMessage(data: { status?: unknown } | undefined | null): string {
  return isDeclined(data) ? DECLINED_SESSION_MESSAGE : APPROVED_SESSION_MESSAGE;
}
