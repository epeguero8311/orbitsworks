// Scheduling V1 Step 6 (decision 4): which job a work session is paid at.
// One rule for every reader (Approve Hours, Reports, overtime, payroll
// CSV / Excel, Site Costs):
//   - approved: the job on the approval doc (frozen at approval - it is the
//     scheduled job unless the admin picked another; null = main job)
//   - pending:  a job kept on the approval doc (picked at an earlier
//     approval, survives a Pending toggle; null = main job) -> the clock-in's
//     scheduledJobId (its matched shift's job, written by the server) ->
//     the employee's main job
// A job that no longer exists falls back to the main job (as before).
// The server freezes the same job at approval (functions/src/
// timesheetApprovals.ts resolveJobFields + overtimeFreeze.ts).
// Pure, no imports - plain-Node unit tests load it directly.

export type SessionJobApproval = { status?: string | null; jobId?: string | null } | null | undefined;

// The job before the "does it exist" check: string = a job id, null = main.
export function pickedSessionJobId(approval: SessionJobApproval, scheduledJobId: string | null | undefined): string | null {
  if (approval && approval.status === "approved") return approval.jobId ?? null;
  if (approval && approval.jobId !== undefined) return approval.jobId ?? null;
  return scheduledJobId ?? null;
}

export function resolveSessionJobId(
  approval: SessionJobApproval,
  scheduledJobId: string | null | undefined,
  mainJobId: string | null | undefined,
  jobExists: (id: string) => boolean
): string | null {
  const picked = pickedSessionJobId(approval, scheduledJobId);
  if (picked && jobExists(picked)) return picked;
  return mainJobId && jobExists(mainJobId) ? mainJobId : null;
}

// Fills jobIdByClockInId (clock-in id -> picked job id; absent = main job)
// for every clock-in, the shape lib/reportOvertime.ts resolveJob and
// lib/siteCostsOvertime.ts jobFor read. Used by useReports + useSiteCosts.
export function fillSessionJobIds(
  jobIdByClockInId: Map<string, string | null>,
  clockIns: { id: string; type?: string; scheduledJobId?: string | null }[],
  approvalById: Map<string, { status?: string | null; jobId?: string | null }>
): void {
  for (const e of clockIns) {
    if (e.type !== "in") continue;
    const picked = pickedSessionJobId(approvalById.get(e.id), e.scheduledJobId);
    if (picked) jobIdByClockInId.set(e.id, picked);
    else jobIdByClockInId.delete(e.id);
  }
}
