// Approved = locked (Emilio, Nov 29): once a session is approved nothing
// that changes its hours or pay can be written - times, employee, job site,
// a manual timestamp inside it, delete, tips, the job - until it is set back
// to Pending (setApprovalStatus "pending"). Every callable checks it.
export const APPROVED_SESSION_MESSAGE =
  "This session is approved. Set it to Pending on Timesheet Approvals before changing it.";

export function isApproved(data: { status?: unknown } | undefined | null): boolean {
  return data?.status === "approved";
}
