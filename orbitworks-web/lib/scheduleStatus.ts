// Scheduling V1 Step 5 (docs/scheduling-v1-plan.md): worked sessions,
// shift status colors, worked hours and the Issues list. Pure (no React, no
// Firebase calls), so test/scheduling.test.mjs runs it under plain Node.
// No new hours math: sessions are paired by pairReportShifts (the Reports /
// Approve Hours pairing), closed sessions lose their break via
// applyAutoBreak (approved ones with the settings frozen on the approval,
// like Approve Hours), an open session counts live up to now via
// accumulateWorkedMs (like the Overview timer).
import type { ClockEvent } from "@/lib/types";
import { zonedMs } from "@/lib/shiftTime";
import { addDays, nowInZone, shiftWarnings, type ShiftLike } from "@/lib/scheduling";
import { pairReportShifts } from "@/lib/reportOvertime";
import { applyAutoBreak } from "@/lib/autoBreak";
import { accumulateWorkedMs } from "@/lib/clockStatus";
import { overtimeDayKey } from "@/lib/overtime";
import { matchShifts, shiftLastOut, type MatchShift, type ShiftMatch } from "@/lib/shiftMatch";
import { formatDurationMin } from "@/lib/durationText";
import { isSystemClockOut } from "@/lib/systemClockOut";

const MIN_MS = 60_000;

// ---- times ----

// A wall-clock time in the company time zone -> epoch ms. `minutes` may be
// >= 1440 (an overnight end = the next day). DST-safe. Step 6: lives in
// lib/shiftTime.ts so the server's punch -> shift match uses the same math
// (functions/src/shiftTimeModel.ts is its copy).
export { zonedMs };

export type ShiftSpan = MatchShift;

export function shiftSpans(shifts: (ShiftLike & { id: string })[], timeZone: string): ShiftSpan[] {
  return shifts.map((s) => ({
    id: s.id,
    employeeId: s.employeeId,
    siteId: s.siteId,
    startMs: zonedMs(s.day, s.start, timeZone),
    endMs: zonedMs(s.day, s.end, timeZone),
    dayStartMs: zonedMs(s.day, 0, timeZone),
  }));
}

// ---- sessions ----

export type ScheduleClockEvent = Pick<
  ClockEvent,
  "id" | "employeeId" | "type" | "siteId" | "siteName" | "timestamp" | "adjustedTimestamp"
> &
  Partial<Pick<ClockEvent, "source" | "note">> & {
    // Other-site sessions from getShiftData "schedule" (no note sent): the
    // server already worked out whether this clock-out is a system one.
    systemOut?: boolean;
  };

export type ScheduleApproval = {
  status: "pending" | "approved";
  siteId?: string | null;
  siteName?: string;
  autoBreakMinutesApplied?: number;
  autoBreakMinShiftHoursApplied?: number;
};

export type AutoBreakSettings = { minutes: number; minShiftHours: number };

export type WorkSession = {
  id: string; // clock-in event id
  employeeId: string;
  siteId: string | null; // the approval's site, else the clock-in's (same rule as shiftReads)
  siteName: string;
  inMs: number;
  outMs: number | null; // null = clocked in now
  workedMs: number; // net of breaks (live up to now when open)
  day: string; // clock-in day, company time zone
  outSource: string | null; // the clock-out's source; null = open / unknown
  // Auto clock-out, deactivation or stale close (lib/systemClockOut.ts):
  // never "Left late".
  outSystem: boolean;
};

const effMs = (e: ScheduleClockEvent) => (e.adjustedTimestamp ?? e.timestamp)?.toMillis() ?? 0;

export function buildWorkSessions(
  events: ScheduleClockEvent[],
  approvals: Map<string, ScheduleApproval>,
  autoBreak: AutoBreakSettings,
  timeZone: string,
  nowMs: number
): WorkSession[] {
  const byId = new Map(events.map((e) => [e.id, e]));
  const pairs = pairReportShifts(
    events.map((e) => ({ id: e.id, employeeId: e.employeeId, type: e.type, ms: effMs(e) })).filter((e) => e.ms > 0)
  );
  // Only an employee's LAST session can be open "now"; an earlier open one
  // (a second clock-in before a clock-out) is dropped, like Approve Hours.
  const lastStart = new Map<string, number>();
  for (const p of pairs) lastStart.set(p.employeeId, Math.max(lastStart.get(p.employeeId) ?? 0, p.startMs));

  const out: WorkSession[] = [];
  for (const p of pairs) {
    const ev = byId.get(p.id);
    const a = approvals.get(p.id);
    let workedMs: number;
    if (p.endMs === null) {
      if (p.startMs !== lastStart.get(p.employeeId)) continue;
      const mine = events
        .filter((e) => e.employeeId === p.employeeId && effMs(e) >= p.startMs)
        .sort((x, y) => effMs(x) - effMs(y));
      workedMs = accumulateWorkedMs(mine as ClockEvent[], nowMs);
    } else {
      const approved = a?.status === "approved";
      const minutes = approved ? (a?.autoBreakMinutesApplied ?? 0) : autoBreak.minutes;
      const minShift = approved ? (a?.autoBreakMinShiftHoursApplied ?? 0) : autoBreak.minShiftHours;
      workedMs = applyAutoBreak(p.endMs - p.startMs, p.breakMs, true, minutes, minShift).netMs;
    }
    const outEv =
      p.endMs === null ? undefined : events.find((e) => e.employeeId === p.employeeId && e.type === "out" && effMs(e) === p.endMs);
    out.push({
      id: p.id,
      employeeId: p.employeeId,
      siteId: a && a.siteId !== undefined ? a.siteId : (ev?.siteId ?? null),
      siteName: a?.siteName || ev?.siteName || "",
      inMs: p.startMs,
      outMs: p.endMs,
      workedMs: Math.max(0, workedMs),
      day: overtimeDayKey(p.startMs, timeZone),
      outSource: typeof outEv?.source === "string" ? outEv.source : null,
      outSystem: !!outEv && (outEv.systemOut === true || isSystemClockOut(outEv)),
    });
  }
  return out;
}

// ---- status ----

export type ShiftStatusKind =
  | "scheduled"
  | "working"
  | "earlyIn"
  | "late"
  | "leftLate"
  | "noClockIn"
  | "notCompleted"
  | "done"
  | "hidden"
  | "deleted";

// Soft delete (Dec 2): a shift with deletedAt set. Shown on the grid
// (striped), counts for nothing else.
// deletedBy too: right after a delete, the local snapshot shows the
// pending server deletedAt as null.
export function isDeletedShift(s: object | null | undefined): boolean {
  if (!s) return false;
  const { deletedAt, deletedBy } = s as { deletedAt?: unknown; deletedBy?: unknown };
  return (deletedAt !== undefined && deletedAt !== null) || (typeof deletedBy === "string" && deletedBy !== "");
}

// "Deleted by Sam · Dec 2, 3:15 PM" (company time zone); a just-written
// delete has no server time yet.
export function deletedText(
  s: { deletedAt?: { toMillis(): number } | null; deletedByName?: string | null },
  timeZone: string
): string {
  const by = s.deletedByName ? ` by ${s.deletedByName}` : "";
  const ms = s.deletedAt?.toMillis?.();
  if (typeof ms !== "number") return `Deleted${by}`;
  const when = new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
  return `Deleted${by} · ${when}`;
}

export type ShiftStatus = {
  kind: ShiftStatusKind;
  lateMin: number | null; // clocked in this many min after the start (over Late after)
  earlyInMin: number | null; // clocked in this many min before the start (Early after or more)
  earlyOutMin: number | null; // Not completed: clocked out this many min before the end
  leftLateMin: number | null; // real last clock-out this many min after the end (Left late after or more)
  working: boolean; // its session is clocked in now
  session: WorkSession | null;
};

export type LastOut = { outMs: number | null; open: boolean; system?: boolean };

const EMPTY = { lateMin: null, earlyInMin: null, earlyOutMin: null, leftLateMin: null } as const;

// One shift at `nowMs`. Late = its own clock-in more than `graceMin` after
// the start (a session already running at the start is never late); late
// stays late while working and after. Early = its own clock-in `earlyInMin`
// or more before the start (a covered shift is never early); stays early
// for the whole shift. No clock-in = none by `noClockInMin` (the "No
// clock-in after" setting) after the start.
// A shift that hasn't started can only be Scheduled - unless a real
// clock-in already matched it (same day, however early).
// 12/02 Not completed: clocked out (the shift's LAST clock-out - see
// shiftLastOut - when `end` is given) more than `end.earlyOutMin` (the
// "Early clock-out after" setting) before the shift's end.
// Left late: that last clock-out `leftLateMin` or more after the end, and
// not a system clock-out (auto clock-out, deactivation, stale close).
// Color priority: Not completed > Left late > Late > Early > Working/Done.
// Every minutes value is kept whatever the color (the card lists them all).
export function shiftStatus(
  span: { startMs: number; endMs: number },
  match: { session: WorkSession; via: ShiftMatch["via"] } | null,
  nowMs: number,
  graceMin: number,
  noClockInMin: number,
  end?: { earlyOutMin: number; lastOut?: LastOut },
  more?: { earlyInMin?: number; leftLateMin?: number }
): ShiftStatus {
  if (match && match.via === "covered" && nowMs < span.startMs) match = null;
  if (match) {
    const working = end?.lastOut ? end.lastOut.open : match.session.outMs === null;
    const viaIn = match.via === "clockIn";
    const lateBy = viaIn ? match.session.inMs - span.startMs : 0;
    const lateMin = lateBy > graceMin * MIN_MS ? Math.floor(lateBy / MIN_MS) : null;
    const earlyBy = viaIn ? Math.floor((span.startMs - match.session.inMs) / MIN_MS) : 0;
    const earlyInMin =
      typeof more?.earlyInMin === "number" && earlyBy > 0 && earlyBy >= more.earlyInMin ? earlyBy : null;
    const outMs = end?.lastOut ? end.lastOut.outMs : match.session.outMs;
    const system = end?.lastOut ? end.lastOut.system === true : match.session.outSystem;
    let earlyOutMin: number | null = null;
    let leftLateMin: number | null = null;
    if (!working && outMs !== null) {
      if (end && outMs < span.endMs - end.earlyOutMin * MIN_MS) earlyOutMin = Math.floor((span.endMs - outMs) / MIN_MS);
      const lateOut = Math.floor((outMs - span.endMs) / MIN_MS);
      if (typeof more?.leftLateMin === "number" && !system && lateOut > 0 && lateOut >= more.leftLateMin) leftLateMin = lateOut;
    }
    const mins = { lateMin, earlyInMin, earlyOutMin, leftLateMin };
    const kind: ShiftStatusKind =
      earlyOutMin !== null
        ? "notCompleted"
        : leftLateMin !== null
          ? "leftLate"
          : lateMin !== null
            ? "late"
            : earlyInMin !== null
              ? "earlyIn"
              : working
                ? "working"
                : "done";
    return { kind, ...mins, working, session: match.session };
  }
  if (nowMs < span.startMs + noClockInMin * MIN_MS) return { kind: "scheduled", ...EMPTY, working: false, session: null };
  return { kind: "noClockIn", ...EMPTY, working: false, session: null };
}

export const HIDDEN_STATUS: ShiftStatus = { kind: "hidden", ...EMPTY, working: false, session: null };
export const DELETED_STATUS: ShiftStatus = { kind: "deleted", ...EMPTY, working: false, session: null };

// The minutes lines shown ON the card (and in the tooltip / modal), in
// time order: the clock-in first, then the clock-out. No clock-in = none.
export function statusMinuteLines(s: ShiftStatus): string[] {
  // typeof checks: a missing field (older callers) = no line.
  const n = (v: number | null | undefined): v is number => typeof v === "number";
  const out: string[] = [];
  if (n(s.earlyInMin)) out.push(`Early by ${formatDurationMin(s.earlyInMin)}`);
  if (n(s.lateMin)) out.push(`Late by ${formatDurationMin(s.lateMin)}`);
  if (n(s.earlyOutMin)) out.push(`Left early by ${formatDurationMin(s.earlyOutMin)}`);
  if (n(s.leftLateMin)) out.push(`Left late by ${formatDurationMin(s.leftLateMin)}`);
  return out;
}

// The card's one minutes line: "Early by 10 min - Left late by 20 min".
export function statusMinutesText(s: ShiftStatus | null | undefined): string {
  return s ? statusMinuteLines(s).join(" - ") : "";
}

const KIND_LABEL: Record<ShiftStatusKind, string> = {
  scheduled: "Scheduled",
  working: "Working now",
  earlyIn: "Early clock-in",
  late: "Late",
  leftLate: "Left late",
  noClockIn: "No clock-in",
  notCompleted: "Not completed",
  done: "Done",
  hidden: "Status not shown (other site)",
  deleted: "Deleted",
};

// Tooltip text. Late / Early / Left late: the minutes say it all ("Late by
// 6 min - working now"); the others: the status name first ("Not completed
// - Left early by 16 min").
const SELF_NAMED: ReadonlySet<ShiftStatusKind> = new Set<ShiftStatusKind>(["late", "earlyIn", "leftLate"]);
export function statusLabel(s: ShiftStatus): string {
  const lines = statusMinuteLines(s);
  const parts = SELF_NAMED.has(s.kind) && lines.length ? [...lines] : [KIND_LABEL[s.kind], ...lines];
  if (s.kind === "late" || s.kind === "earlyIn") parts.push(s.working ? "working now" : "done");
  return parts.join(" - ");
}

// shiftLastOut + whether that last clock-out is a system one (the session
// it closed says so).
export function lastOutOf(span: ShiftSpan, sessions: WorkSession[]): LastOut {
  const last = shiftLastOut(span, sessions);
  if (last.open || last.outMs === null) return last;
  const closed = sessions.find((se) => se.employeeId === span.employeeId && se.outMs === last.outMs);
  return { ...last, system: closed?.outSystem === true };
}

// Every loaded shift's status + the sessions that matched no shift.
// Site-limited admins (siteVisible): shifts at other sites get "hidden";
// their sessions only come back for their own sites (shiftReads), plus
// (Step 6, getShiftData "schedule") other-site sessions whose clock-in
// matched a shift at their sites - so that shift isn't "No clock-in".
// Matching still runs against every shift, so a visible session that
// worked an other-site shift is not "worked, no shift".
export function scheduleStatuses(args: {
  spans: ShiftSpan[];
  sessions: WorkSession[];
  nowMs: number;
  graceMin: number;
  noClockInMin: number;
  // "Early clock-out after" (12/02). Absent = no Not completed.
  earlyOutMin?: number;
  // "Early after" / "Left late after". Absent = no Early / Left late.
  earlyInMin?: number;
  leftLateMin?: number;
  siteVisible: (siteId: string | null) => boolean;
}): { byShift: Map<string, ShiftStatus>; unmatched: WorkSession[] } {
  const { byShift: matches, unmatchedSessionIds } = matchShifts(args.sessions, args.spans, args.nowMs);
  const sessionById = new Map(args.sessions.map((s) => [s.id, s]));
  const byShift = new Map<string, ShiftStatus>();
  for (const span of args.spans) {
    if (!args.siteVisible(span.siteId)) {
      byShift.set(span.id, HIDDEN_STATUS);
      continue;
    }
    const m = matches.get(span.id);
    const session = m ? sessionById.get(m.sessionId) : undefined;
    const end = typeof args.earlyOutMin === "number" ? { earlyOutMin: args.earlyOutMin, lastOut: lastOutOf(span, args.sessions) } : undefined;
    const st = shiftStatus(span, m && session ? { session, via: m.via } : null, args.nowMs, args.graceMin, args.noClockInMin, end, {
      earlyInMin: args.earlyInMin,
      leftLateMin: args.leftLateMin,
    });
    byShift.set(span.id, st);
  }
  const unmatched = unmatchedSessionIds
    .map((id) => sessionById.get(id)!)
    .filter((s) => args.siteVisible(s.siteId));
  return { byShift, unmatched };
}

// ---- worked hours ----

// Net worked ms per `${employeeId}|${day}` (clock-in day, company time zone).
export function workedByDay(sessions: WorkSession[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sessions) {
    const k = `${s.employeeId}|${s.day}`;
    out.set(k, (out.get(k) ?? 0) + s.workedMs);
  }
  return out;
}

export function workedMinutesIn(byDay: Map<string, number>, employeeId: string, days: string[]): number {
  let ms = 0;
  for (const d of days) ms += byDay.get(`${employeeId}|${d}`) ?? 0;
  return ms / MIN_MS;
}

// A session that matched no shift, shaped like a shift so the week cells
// and the Day view (incl. overnight "(cont.)") place it the same way.
export type WorkedItem = {
  id: string;
  employeeId: string;
  siteId: string;
  jobId: null;
  day: string;
  start: number;
  end: number;
  breakMin: 0;
  worked: true;
  session: WorkSession;
};

export function workedItems(sessions: WorkSession[], timeZone: string, nowMs: number): WorkedItem[] {
  return sessions.map((s) => {
    const start = nowInZone(s.inMs, timeZone).minutes;
    const len = Math.max(1, Math.round(((s.outMs ?? nowMs) - s.inMs) / MIN_MS));
    return {
      id: `worked-${s.id}`,
      employeeId: s.employeeId,
      siteId: s.siteId ?? "",
      jobId: null,
      day: s.day,
      start,
      end: start + len,
      breakMin: 0,
      worked: true,
      session: s,
    };
  });
}

// ---- issues ----

// 12/02: Issues = scheduling problems only (overlaps, hours limits,
// overtime, rest gaps, inactive people still scheduled). Attendance (late,
// early, wrong site, no clock-in, worked with no shift) is the shift's
// color here and a flag in Approvals (lib/sessionWarnings.ts).
export type IssueKind =
  | "doubleBooked"
  | "otherSite"
  | "shortRest"
  | "overDayMax"
  | "overtime"
  | "inactive";

export const ISSUE_ORDER: IssueKind[] = [
  "doubleBooked",
  "shortRest",
  "overDayMax",
  "overtime",
  "inactive",
  "otherSite",
];

export const ISSUE_TITLES: Record<IssueKind, string> = {
  doubleBooked: "Double-booked same site",
  shortRest: "Short rest",
  overDayMax: "Over max hours in a day",
  overtime: "Overtime",
  inactive: "Inactive employee still scheduled",
  otherSite: "At two locations at once (allowed)",
};

// Answer 3: the row's warning tag.
export const TAG_KINDS: ReadonlySet<IssueKind> = new Set<IssueKind>(["doubleBooked", "shortRest", "overDayMax", "inactive"]);

export type Issue = {
  kind: IssueKind;
  employeeId: string;
  day: string | null; // null = the whole week (overtime, inactive)
  siteId: string | null; // the shift's / session's site; null = not site-bound
  text: string;
};

export type IssueShift = ShiftLike & { id: string };

// Every issue of the shown week for the given people (already the shown
// rows, so role / search / show only are respected). Not yet narrowed by
// the site filter: visibleIssues() does that.
export function weekIssues(args: {
  weekStart: string;
  employeeIds: string[];
  employee: (id: string) => { active: boolean; assignedSiteIds?: string[] } | null;
  shifts: IssueShift[]; // everything loaded (previous week too: short rest)
  siteName: (siteId: string) => string;
  weeklyOvertimeHours: number;
  weekStartsOn: number;
  minRestHours: number;
  maxDayHours: number;
}): Issue[] {
  const weekEnd = addDays(args.weekStart, 6);
  const inWeek = (d: string) => d >= args.weekStart && d <= weekEnd;
  const byEmp = new Map<string, IssueShift[]>();
  for (const s of args.shifts) {
    if (!byEmp.has(s.employeeId)) byEmp.set(s.employeeId, []);
    byEmp.get(s.employeeId)!.push(s);
  }
  const out: Issue[] = [];
  for (const id of args.employeeIds) {
    const mine = byEmp.get(id) ?? [];
    const emp = args.employee(id);
    for (const c of mine.filter((s) => inWeek(s.day)).sort((a, b) => (a.day === b.day ? a.start - b.start : a.day < b.day ? -1 : 1))) {
      const warnings = shiftWarnings({
        candidates: [c],
        others: mine.filter((o) => o !== c),
        employee: emp,
        siteName: args.siteName,
        weeklyOvertimeHours: args.weeklyOvertimeHours,
        weekStartsOn: args.weekStartsOn,
        minRestHours: args.minRestHours,
        maxDayHours: args.maxDayHours,
        now: { day: "", minutes: 0 },
        checkPast: false,
      });
      for (const w of warnings) {
        if (w.kind === "doubleBooked" || w.kind === "otherSite" || w.kind === "shortRest" || w.kind === "overDayMax") {
          out.push({ kind: w.kind, employeeId: id, day: c.day, siteId: c.siteId, text: w.text });
        } else if (w.kind === "overWeekly") {
          out.push({ kind: "overtime", employeeId: id, day: null, siteId: null, text: w.text });
        } else if (w.kind === "inactive") {
          out.push({ kind: "inactive", employeeId: id, day: null, siteId: null, text: "Inactive but still scheduled this week." });
        }
      }
    }
  }
  return out;
}

// The Issues panel / badge: narrowed by the Job site filter (site-bound
// items only at that site), one item per kind + person + day.
export function visibleIssues(issues: Issue[], siteIds: string[]): Issue[] {
  const seen = new Set<string>();
  const out: Issue[] = [];
  for (const i of issues) {
    if (siteIds.length > 0 && i.siteId !== null && !siteIds.includes(i.siteId)) continue;
    const k = `${i.kind}|${i.employeeId}|${i.day ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(i);
  }
  return out;
}

// Not counted in the Issues badge (still listed, at the bottom, collapsed).
export const INFO_KINDS: ReadonlySet<IssueKind> = new Set<IssueKind>(["otherSite"]);

export function actionableCount(issues: Issue[]): number {
  return issues.filter((i) => !INFO_KINDS.has(i.kind)).length;
}

// Warning tag: any tag-kind issue for this person this week (any site).
export function hasWarningTag(issues: Issue[], employeeId: string): boolean {
  return issues.some((i) => i.employeeId === employeeId && TAG_KINDS.has(i.kind));
}
