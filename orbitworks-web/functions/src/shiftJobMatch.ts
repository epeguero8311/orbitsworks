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
import { isLocked } from "./approvalLock";
import { clockOutShift, matchClockIn, matchWindowStart, type MatchSession, type MatchShift } from "./shiftMatchModel";
import { shiftAddDays, zonedDayKey, zonedMs } from "./shiftTimeModel";
import { DEFAULT_OVERTIME_TIME_ZONE } from "./overtime";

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
  deletedAt?: unknown; // soft delete: set = removed (kept for the audit trail)
};

// Soft-deleted shifts stay in Firestore but count for nothing: no match, no
// alerts, no reads.
export function isDeletedShift(s: { deletedAt?: unknown } | undefined | null): boolean {
  return !!s && s.deletedAt !== undefined && s.deletedAt !== null;
}

export type MatchResult = { shiftId: string | null; scheduledJobId: string | null };

// 12/02 attendance flags: what Approvals needs to flag a clock-in (early /
// wrong site / late / no shift), saved on the clock-in next to shiftId:
//   { kind: "shift", startMs, endMs, siteId } = matched this shift
//   { kind: "none" } = no shift, but the company schedules around then
//   null = the company has no shifts within SCHEDULING_IN_USE_DAYS (it
//          doesn't use the Schedule): no flag
// Absent (older clock-ins) = never checked: no flag either.
export type ShiftCheck = { kind: "shift"; startMs: number; endMs: number; siteId: string | null } | { kind: "none" } | null;
export const SCHEDULING_IN_USE_DAYS = 7;

export function shiftCheckFor(span: MatchShift | null, schedulingInUse: boolean): ShiftCheck {
  if (span) return { kind: "shift", startMs: span.startMs, endMs: span.endMs, siteId: span.siteId || null };
  return schedulingInUse ? { kind: "none" } : null;
}

function sameShiftCheck(a: unknown, b: ShiftCheck): boolean {
  // Not scheduling (null) = the same as never checked (absent): no write.
  if (b === null) return a === null || a === undefined;
  if (a === undefined || a === null) return false;
  const x = a as Record<string, unknown>;
  if (x.kind !== b.kind) return false;
  if (b.kind === "none") return true;
  return x.startMs === b.startMs && x.endMs === b.endMs && (x.siteId ?? null) === b.siteId;
}

export async function companyTimeZone(companyId: string): Promise<string> {
  const snap = await db.collection("companies").doc(companyId).get();
  const tz = snap.data()?.timezone;
  return typeof tz === "string" && tz ? tz : DEFAULT_OVERTIME_TIME_ZONE;
}

// A shift doc -> its span in ms (company time zone, same zonedMs as the
// website). null for a doc missing its times, or soft-deleted.
export function shiftSpan(id: string, s: ShiftDocData, timeZone: string): (MatchShift & { jobId: string | null }) | null {
  if (isDeletedShift(s)) return null;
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
    dayStartMs: zonedMs(s.day, 0, timeZone),
    jobId: typeof s.jobId === "string" && s.jobId ? s.jobId : null,
  };
}

// The shifts query the server match and the website's warnings both use
// (index: shifts employeeId ASC + day ASC). A shift is at most 24 h long and
// a clock-in matches from 60 min before its start, so a punch can only match
// a shift that starts the day before, that day, or the day after (a punch
// matches a shift of its own day, or one it is inside of).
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
): MatchResult & { span: MatchShift | null } {
  const spans = shifts.map((s) => shiftSpan(s.id, s.data, timeZone)).filter((s): s is NonNullable<typeof s> => !!s);
  const best = matchClockIn(punch, spans);
  if (!best) return { shiftId: null, scheduledJobId: null, span: null };
  const span = spans.find((s) => s.id === best.id) ?? null;
  return { shiftId: best.id, scheduledJobId: span?.jobId ?? null, span };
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
    // Declined (12/08): locked like approved - never rematched.
    if (isLocked(approvalSnap.data())) return "approved";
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
    // No match: does the company use the Schedule around this day? (Any
    // live shift, anyone, within SCHEDULING_IN_USE_DAYS.) Only then is
    // "no shift" a flag.
    let inUse = !!next.span;
    if (!inUse) {
      const around = await tx.get(
        companyRef
          .collection("shifts")
          .where("day", ">=", shiftAddDays(day, -SCHEDULING_IN_USE_DAYS))
          .where("day", "<=", shiftAddDays(day, SCHEDULING_IN_USE_DAYS))
          .limit(50)
      );
      inUse = around.docs.some((d) => !isDeletedShift(d.data()));
    }
    const check = shiftCheckFor(next.span, inUse);
    const curShift = typeof data.shiftId === "string" && data.shiftId ? data.shiftId : null;
    const curJob = typeof data.scheduledJobId === "string" && data.scheduledJobId ? data.scheduledJobId : null;
    if (curShift === next.shiftId && curJob === next.scheduledJobId && sameShiftCheck(data.shiftCheck, check)) return "unchanged";
    tx.update(inRef, { shiftId: next.shiftId, scheduledJobId: next.scheduledJobId, shiftCheck: check });
    return "updated";
  });
}

// Never throws - a failed match must not fail the punch / callable that
// called it (the clock-in then just keeps its old match, = main job if none).
// 12/02: then re-checks the clock-outs around it (stampClockOuts).
export async function rematchClockInSafe(
  companyId: string,
  clockInId: string,
  opts: { timeZone?: string; siteId?: string | null } = {}
): Promise<RematchOutcome | "failed"> {
  let out: RematchOutcome | "failed";
  try {
    out = await rematchClockIn(companyId, clockInId, opts);
  } catch (err) {
    console.error("Shift match failed", { companyId, clockInId, error: String(err) });
    out = "failed";
  }
  await stampClockOutsForEventSafe(companyId, clockInId, { timeZone: opts.timeZone });
  return out;
}

// ---- 12/02: the clock-out check (Approvals "Clocked out early" flag) ----

export type Session = MatchSession & { outId: string | null };
type Data = FirebaseFirestore.DocumentData;

const effMs = (d: Data): number | null => (d.adjustedTimestamp ?? d.timestamp)?.toMillis?.() ?? null;

// Clock events -> sessions. A clock-in with no clock-out before the next
// clock-in ends at that next clock-in.
export function pairSessions(events: { id: string; data: Data }[]): Session[] {
  const list: { id: string; data: Data; ms: number }[] = [];
  for (const e of events) {
    const ms = effMs(e.data);
    if (ms !== null && (e.data.type === "in" || e.data.type === "out")) list.push({ ...e, ms });
  }
  // Same moment: a clock-out comes before a clock-in.
  list.sort((a, b) => a.ms - b.ms || Number(a.data.type === "in") - Number(b.data.type === "in") || (a.id < b.id ? -1 : 1));
  const out: Session[] = [];
  let open: Session | null = null;
  for (const e of list) {
    if (e.data.type === "in") {
      if (open) open.outMs = e.ms;
      open = {
        id: e.id,
        employeeId: e.data.employeeId,
        siteId: typeof e.data.siteId === "string" && e.data.siteId ? e.data.siteId : null,
        inMs: e.ms,
        outMs: null,
        outId: null,
      };
      out.push(open);
    } else if (open) {
      open.outMs = e.ms;
      open.outId = e.id;
      open = null;
    }
  }
  return out;
}


// Saved on a clock-out (shiftCheck, same shape as on a clock-in): the
// shift this clock-out ended (clockOutShift: its LAST clock-out - a lunch
// clock-out followed by a new clock-in gets nothing), or null. The website
// flags it when it is more than "Early clock-out after" before the end.
// Approved sessions are never changed.
export async function stampClockOuts(
  companyId: string,
  employeeId: string,
  aroundMs: number,
  timeZone: string
): Promise<number> {
  const companyRef = db.collection("companies").doc(companyId);
  const snap = await companyRef
    .collection("clockEvents")
    .where("employeeId", "==", employeeId)
    .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(aroundMs - RAW_PAD_MS))
    .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(aroundMs + RAW_PAD_MS))
    .orderBy("timestamp", "asc")
    .get();
  const dataById = new Map(snap.docs.map((d) => [d.id, d.data()]));
  const sessions = pairSessions(snap.docs.map((d) => ({ id: d.id, data: d.data() })));
  const near = sessions.filter((se) => se.outId && Math.abs(se.inMs - aroundMs) <= DAY_MS);
  if (near.length === 0) return 0;
  const day = zonedDayKey(aroundMs, timeZone);
  const shiftsSnap = await employeeShiftsQuery(companyId, employeeId, shiftAddDays(day, -2), shiftAddDays(day, 2)).get();
  const spans = shiftsSnap.docs
    .map((d) => shiftSpan(d.id, d.data() as ShiftDocData, timeZone))
    .filter((s): s is NonNullable<typeof s> => !!s);
  const approvals = await db.getAll(...near.map((se) => companyRef.collection("timesheetApprovals").doc(se.id)));
  let writes = 0;
  for (let i = 0; i < near.length; i++) {
    const se = near[i];
    const outId = se.outId as string;
    if (isLocked(approvals[i].data())) continue;
    const span = clockOutShift(se, sessions, spans);
    const check: ShiftCheck = span ? shiftCheckFor(span, true) : null;
    if (sameShiftCheck(dataById.get(outId)?.shiftCheck, check)) continue;
    await companyRef.collection("clockEvents").doc(outId).update({ shiftCheck: check });
    writes++;
  }
  return writes;
}

// Any clock event -> re-check its employee's clock-outs around it. Never
// throws.
export async function stampClockOutsForEventSafe(
  companyId: string,
  eventId: string,
  opts: { timeZone?: string } = {}
): Promise<void> {
  try {
    const data = (await db.collection("companies").doc(companyId).collection("clockEvents").doc(eventId).get()).data();
    if (!data || typeof data.employeeId !== "string" || !data.employeeId) return;
    const ms = ((data.adjustedTimestamp ?? data.timestamp) as admin.firestore.Timestamp | undefined)?.toMillis?.();
    if (typeof ms !== "number") return;
    const timeZone = opts.timeZone ?? (await companyTimeZone(companyId));
    await stampClockOuts(companyId, data.employeeId, ms, timeZone);
  } catch (err) {
    console.error("Clock-out check failed", { companyId, eventId, error: String(err) });
  }
}

const MATCH_FIELDS = ["employeeId", "siteId", "jobId", "day", "start", "end"] as const;

export function shiftMatchFieldsChanged(before: ShiftDocData | undefined, after: ShiftDocData | undefined): boolean {
  if (!before || !after) return true;
  // A soft delete = a delete for matching.
  if (isDeletedShift(before) !== isDeletedShift(after)) return true;
  return MATCH_FIELDS.some((f) => (before[f] ?? null) !== (after[f] ?? null));
}

// The clock-ins a shift write can affect: the ones that matched it before
// (moved, deleted, other employee, other job) + the (new) employee's
// clock-ins inside its new match window (its day's midnight .. end).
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
  const span = after ? shiftSpan(shiftId, after, timeZone) : null; // null when soft-deleted
  if (span) {
    const lo = matchWindowStart(span);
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
