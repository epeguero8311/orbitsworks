// Approved = locked (Emilio, Nov 29): once a session is approved nothing
// that changes its hours or pay can be written - times, employee, job site,
// a manual timestamp inside it, delete, tips, the job - until it is set back
// to Pending (setApprovalStatus "pending"). Every callable checks it.
export const APPROVED_SESSION_MESSAGE =
  "This session is approved. Set it to Pending on Timesheet Approvals before changing it.";

export function isApproved(data: { status?: unknown } | undefined | null): boolean {
  return data?.status === "approved";
}

// Declined (12/08, revised): a declined session edits like Pending (times,
// job, site, employee, tips, job rematch) - only DELETE is refused, like
// Approved. Its edits still count nowhere while it stays declined.
export const DECLINED_DELETE_MESSAGE =
  "This shift is declined and can't be deleted. Set it to Pending on Timesheet Approvals first.";

export function isDeclined(data: { status?: unknown } | undefined | null): boolean {
  return data?.status === "declined";
}

// deleteTimesheetSession only: approved and declined shifts are never deleted.
export function blocksDelete(data: { status?: unknown } | undefined | null): boolean {
  return isApproved(data) || isDeclined(data);
}

export function deleteBlockedMessage(data: { status?: unknown } | undefined | null): string {
  return isDeclined(data) ? DECLINED_DELETE_MESSAGE : APPROVED_SESSION_MESSAGE;
}
