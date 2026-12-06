import { getPunchDb, runPunchWrite } from "./punchQueueDb";
import { notifyPunchQueue } from "./punchQueueEvents";

// RC1 follow-up - the phone's queue of "the employee removed an unsent punch
// / comment" reports (removed_report_queue in employee_punches.db). Sent by
// lib/removedReportSync.js; decisions in lib/removedReportLogic.js.
// Punch capture fix (12/06): nothing can be removed any more, so no new
// report is ever saved - this only sends the ones an older build left.

function toRow(r) {
  return {
    requestId: r.requestId,
    companyId: r.companyId,
    employeeId: r.employeeId,
    kind: r.kind,
    action: r.action ?? null,
    madeAtMs: r.madeAtMs,
    removedAtMs: r.removedAtMs,
    failMessage: r.failMessage ?? null,
    clockEventId: r.clockEventId ?? null,
    note: r.note ?? null,
    status: r.status,
    attempts: r.attempts,
    createdAt: r.createdAt,
  };
}

export async function listRemovedReports() {
  const db = await getPunchDb();
  const rows = await db.getAllAsync("SELECT * FROM removed_report_queue");
  return rows.map(toRow);
}

async function setStatus(requestId, sql, params = []) {
  const db = await getPunchDb();
  await runPunchWrite(() => db.runAsync(`UPDATE removed_report_queue SET ${sql} WHERE requestId = ?`, [...params, requestId]));
  notifyPunchQueue();
}

export const markReportSyncing = (requestId) => setStatus(requestId, "status = 'syncing', attempts = attempts + 1");
export const markReportWaiting = (requestId) => setStatus(requestId, "status = 'waiting'");
export const markReportRefused = (requestId) => setStatus(requestId, "status = 'failed'");

// The server has it: nothing more to keep.
export async function deleteReport(requestId) {
  const db = await getPunchDb();
  await runPunchWrite(() => db.runAsync("DELETE FROM removed_report_queue WHERE requestId = ?", [requestId]));
  notifyPunchQueue();
}

// Startup: a report left "syncing" by a killed app goes back to waiting.
export async function resetSyncingReports() {
  const db = await getPunchDb();
  await runPunchWrite(() => db.runAsync("UPDATE removed_report_queue SET status = 'waiting' WHERE status = 'syncing'"));
}
