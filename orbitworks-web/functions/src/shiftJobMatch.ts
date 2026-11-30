// Scheduling V1 Step 6 (docs/scheduling-v1-plan.md, "Job on the timestamp"):
// a clock-in gets the shift it matches (shiftId) and that shift's job
// (scheduledJobId; null = the shift has no job = main job). Written ONLY
// here (Admin SDK); firestore.rules rejects any client change to them.
//
// Readers (Approve Hours, Reports, overtime, exports) resolve a session's
// job as: approved -> the approval's jobId (frozen at approval) -> main job;
// pending -> a job kept on the approval doc -> scheduledJobId -> main job.
//
// Approved hours never change: rematchClockIn reads the approval doc in the
// same transaction and leaves an approved session's clock-in untouched.
import * as admin from "firebase-admin";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { db } from "./shared";
import { isApproved } from "./approvalLock";
import { matchClockIn, MATCH_EARLY_MIN, type MatchShift } from "./shiftMatchModel";
import { shiftAddDays, zonedDayKey, zonedMs } from "./shiftTimeModel";
import { DEFAULT_OVERTIME_TIME_ZONE } from "./overtime";

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;
// Events are queried on the raw timestamp; an admin "Adjust time" can move
// the effective time away from it - same week of padding as
// correctClockEvent / reassignClockSession.
const RAW_PAD_MS = 7 * DAY_MS;

export type ShiftDocData = {
  employeeId?: unknown;
  siteId?: unknown;
  jobId?: unknown;
  day?: unknown;
  start?: unknown;
  end?: unknown;
};

export type MatchResult = { shiftId: string | null; scheduledJobId: string | null };

export async function companyTimeZone(companyId: string): Promise<string> {
  const snap = await db.collection("companies").doc(companyId).get();
  const tz = snap.data()?.timezone;
  return typeof tz === "string" && tz ? tz : DEFAULT_OVERTIME_TIME_ZONE;
}

// A shift doc -> its span in ms (company time zone, same zonedMs as the
// website). null for a doc missing its times.
export function shiftSpan(id: string, s: ShiftDocData, timeZone: string): (MatchShift & { jobId: string | null }) | null {
  if (typeof s.employeeId !== "string" || typeof s.day !== "string") return null;
  if (typeof s.start !== "number" || typeof s.end !== "number") return null;
  const startMs = zonedMs(s.day, s.start, timeZone);
  const endMs = zonedMs(s.day, s.end, timeZone);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return {
    id,
    employeeId: s.employeeId,
    siteId: typeof s.siteId === "string" ? s.siteId : "",
    startMs,
    endMs,
    jobId: typeof s.jobId === "string" && s.jobId ? s.jobId : null,
  };
}

// The shifts query the server match and the website's warnings both use
// (index: shifts employeeId ASC + day ASC). A shift is at most 24 h long and
// a clock-in matches from 60 min before its start, so a punch can only match
// a shift that starts the day before, that day, or the day after.
export function employeeShiftsQuery(companyId: string, employeeId: string, fromDay: string, toDay: string) {
  return db
    .collection("companies")
    .doc(companyId)
    .collection("shifts")
    .where("employeeId", "==", employeeId)
    .where("day", ">=", fromDay)
    .where("day", "<=", toDay);
}

export function pickShift(
  punch: { employeeId: string; siteId: string | null; ms: number },
  shifts: { id: string; data: ShiftDocData }[],
  timeZone: string
): MatchResult {
  const spans = shifts.map((s) => shiftSpan(s.id, s.data, timeZone)).filter((s): s is NonNullable<typeof s> => !!s);
  const best = matchClockIn(punch, spans);
  if (!best) return { shiftId: null, scheduledJobId: null };
  const span = spans.find((s) => s.id === best.id);
  return { shiftId: best.id, scheduledJobId: span?.jobId ?? null };
}

export type RematchOutcome = "updated" | "unchanged" | "approved" | "skipped";

// (Re)match one clock-in and save shiftId + scheduledJobId - only when the
// session isn't approved and only when something changed (no write
// otherwise, so re-running is harmless). siteId: the clock-in's final site
// when the caller already knows it (onClockEventCreated, before its own
// update is visible); otherwise the doc's siteId.
export async function rematchClockIn(
  companyId: string,
  clockInId: string,
  opts: { timeZone?: string; siteId?: string | null } = {}
): Promise<RematchOutcome> {
  const timeZone = opts.timeZone ?? (await companyTimeZone(companyId));
  const companyRef = db.collection("companies").doc(companyId);
  const inRef = companyRef.collection("clockEvents").doc(clockInId);
  const approvalRef = companyRef.collection("timesheetApprovals").doc(clockInId);
  return db.runTransaction(async (tx) => {
    const [inSnap, approvalSnap] = await Promise.all([tx.get(inRef), tx.get(approvalRef)]);
    const data = inSnap.data();
    if (!data || data.type !== "in" || typeof data.employeeId !== "string" || !data.employeeId) return "skipped";
    if (isApproved(approvalSnap.data())) return "approved";
    const ts = (data.adjustedTimestamp ?? data.timestamp) as admin.firestore.Timestamp | undefined;
    if (!ts || typeof ts.toMillis !== "function") return "skipped";
    const ms = ts.toMillis();
    const day = zonedDayKey(ms, timeZone);
    const shiftsSnap = await tx.get(employeeShiftsQuery(companyId, data.employeeId, shiftAddDays(day, -1), shiftAddDays(day, 1)));
    const siteId = opts.siteId !== undefined ? opts.siteId : typeof data.siteId === "string" && data.siteId ? data.siteId : null;
    const next = pickShift(
      { employeeId: data.employeeId, siteId, ms },
      shiftsSnap.docs.map((d) => ({ id: d.id, data: d.data() as ShiftDocData })),
      timeZone
    );
    const curShift = typeof data.shiftId === "string" && data.shiftId ? data.shiftId : null;
    const curJob = typeof data.scheduledJobId === "string" && data.scheduledJobId ? data.scheduledJobId : null;
    if (curShift === next.shiftId && curJob === next.scheduledJobId) return "unchanged";
    tx.update(inRef, { shiftId: next.shiftId, scheduledJobId: next.scheduledJobId });
    return "updated";
  });
}

// Never throws - a failed match must not fail the punch / callable that
// called it (the clock-in then just keeps its old match, = main job if none).
export async function rematchClockInSafe(
  companyId: string,
  clockInId: string,
  opts: { timeZone?: string; siteId?: string | null } = {}
): Promise<RematchOutcome | "failed"> {
  try {
    return await rematchClockIn(companyId, clockInId, opts);
  } catch (err) {
    console.error("Shift match failed", { companyId, clockInId, error: String(err) });
    return "failed";
  }
}

const MATCH_FIELDS = ["employeeId", "siteId", "jobId", "day", "start", "end"] as const;

export function shiftMatchFieldsChanged(before: ShiftDocData | undefined, after: ShiftDocData | undefined): boolean {
  if (!before || !after) return true;
  return MATCH_FIELDS.some((f) => (before[f] ?? null) !== (after[f] ?? null));
}

// The clock-ins a shift write can affect: the ones that matched it before
// (moved, deleted, other employee, other job) + the (new) employee's
// clock-ins inside its new match window (-60 min .. end).
export async function clockInsAffectedByShift(
  companyId: string,
  shiftId: string,
  after: ShiftDocData | undefined,
  timeZone: string
): Promise<string[]> {
  const eventsCol = db.collection("companies").doc(companyId).collection("clockEvents");
  const ids = new Set<string>();
  const matched = await eventsCol.where("shiftId", "==", shiftId).get();
  matched.docs.forEach((d) => ids.add(d.id));
  const span = after ? shiftSpan(shiftId, after, timeZone) : null;
  if (span) {
    const lo = span.startMs - MATCH_EARLY_MIN * MIN_MS;
    const hi = span.endMs;
    const snap = await eventsCol
      .where("employeeId", "==", span.employeeId)
      .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(lo - RAW_PAD_MS))
      .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(hi + RAW_PAD_MS))
      .orderBy("timestamp", "asc")
      .get();
    for (const d of snap.docs) {
      const data = d.data();
      if (data.type !== "in") continue;
      const ts = (data.adjustedTimestamp ?? data.timestamp) as admin.firestore.Timestamp | undefined;
      const ms = ts?.toMillis?.();
      if (typeof ms === "number" && ms >= lo && ms <= hi) ids.add(d.id);
    }
  }
  return [...ids];
}

// A shift added / edited / deleted -> re-match the clock-ins it can affect
// (pending ones only - rematchClockIn skips approved sessions). Writes only
// clockEvents shiftId / scheduledJobId, never shifts, so it can't loop; an
// edit that doesn't touch employee / site / job / day / start / end (e.g.
// only the planned break) does nothing.
export const onShiftWritten = onDocumentWritten("companies/{companyId}/shifts/{shiftId}", async (event) => {
  const before = event.data?.before.data() as ShiftDocData | undefined;
  const after = event.data?.after.data() as ShiftDocData | undefined;
  if (!shiftMatchFieldsChanged(before, after)) return;
  const { companyId, shiftId } = event.params;
  const timeZone = await companyTimeZone(companyId);
  const ids = await clockInsAffectedByShift(companyId, shiftId, after, timeZone);
  for (const id of ids) {
    await rematchClockInSafe(companyId, id, { timeZone });
  }
});
