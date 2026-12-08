// Approved = locked (Emilio, Nov 29): the wording shown on Timesheet
// Approvals. The server enforces the lock (functions/src/approvalLock.ts).
export const APPROVED_LOCKED_HEADER = "Approved shifts are locked - set one back to Pending to edit it.";
export const APPROVED_LOCKED_INFO =
  "Approved shifts are locked. To change times, employee, job site, job or tips, click Set to Pending, make the change, then approve it again.";
export const APPROVED_LOCKED_TITLE = "Approved - set to Pending to change this";

export function formatTrailWhen(d: Date | null): string {
  if (!d) return "";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
// Declined (12/08, revised): editable like Pending, but never deleted.
export const DECLINED_LOCKED_TITLE = "Declined - set to Pending to delete it";
