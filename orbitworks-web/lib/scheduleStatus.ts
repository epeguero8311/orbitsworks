// Scheduling V1 Step 5 (docs/scheduling-v1-plan.md): worked sessions,
// shift status colors, worked hours and the Issues list. Pure (no React, no
// Firebase calls), so test/scheduling.test.mjs runs it under plain Node.
// No new hours math: sessions are paired by pairReportShifts (the Reports /
// Approve Hours pairing), closed sessions lose their break via
// applyAutoBreak (approved ones with the settings frozen on the approval,
// like Approve Hours), an open session counts live up to now via
// accumulateWorkedMs (like the Overview timer).
import type { ClockEvent } from "@/lib/types";
import { companyLocalToIso } from "@/lib/joinCodes/time";
import { addDays, nowInZone, shiftWarnings, type ShiftLike } from "@/lib/scheduling";
import { pairReportShifts } from "@/lib/reportOvertime";
import { applyAutoBreak } from "@/lib/autoBreak";
import { accumulateWorkedMs } from "@/lib/clockStatus";
import { overtimeDayKey } from "@/lib/overtime";
import { matchShifts, type MatchShift, type ShiftMatch } from "@/lib/shiftMatch";

const DAY_MIN = 1440;
const MIN_MS = 60_000;

// "No clock-in" = none by this many minutes after the start (the "No
// clock-in after" setting replaces it in Step 7).
export const NO_CLOCK_IN_AFTER_MIN = 15;

// ---- times ----

// A wall-clock time in the company time zone -> epoch ms. `minutes` may be
// >= 1440 (an overnight end = the next day). DST-safe (companyLocalToIso).
export function zonedMs(day: string, minutes: number, timeZone: string): number {
  const d = addDays(day, Math.floor(minutes / DAY_MIN));
  const m = ((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  const iso = companyLocalToIso(`${d}T${hh}:${mm}`, timeZone);
  return iso ? Date.parse(iso) : NaN;
}

export type ShiftSpan = MatchShift;

export function shiftSpans(shifts: (ShiftLike & { id: string })[], timeZone: string): ShiftSpan[] {
  return shifts.map((s) => ({
    id: s.id,
    employeeId: s.employeeId,
    siteId: s.siteId,
    startMs: zonedMs(s.day, s.start, timeZone),
    endMs: zonedMs(s.day, s.end, timeZone),
  }));
}

// ---- sessions ----

export type ScheduleClockEvent = Pick<
  ClockEvent,
  "id" | "employeeId" | "type" | "siteId" | "siteName" | "timestamp" | "adjustedTimestamp"
>;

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
    out.push({
      id: p.id,
      employeeId: p.employeeId,
      siteId: a && a.siteId !== undefined ? a.siteId : (ev?.siteId ?? null),
      siteName: a?.siteName || ev?.siteName || "",
      inMs: p.startMs,
      outMs: p.endMs,
      workedMs: Math.max(0, workedMs),
      day: overtimeDayKey(p.startMs, timeZone),
    });
  }
  return out;
}

// ---- status ----

export type ShiftStatusKind = "scheduled" | "working" | "late" | "noClockIn" | "done" | "hidden";

export type ShiftStatus = {
  kind: ShiftStatusKind;
  lateMin: number | null; // late only
  working: boolean; // its session is clocked in now
  session: WorkSession | null;
  hint?: string; // replaces the default label (site-limited "No clock-in")
};

// One shift at `nowMs`. Late = its own clock-in more than `graceMin` after
// the start (a session already running at the start is never late); late
// stays late while working and after. No clock-in = none by
// NO_CLOCK_IN_AFTER_MIN after the start.
export function shiftStatus(
  span: { startMs: number; endMs: number },
  match: { session: WorkSession; via: ShiftMatch["via"] } | null,
  nowMs: number,
  graceMin: number,
  noClockInMin: number = NO_CLOCK_IN_AFTER_MIN
): ShiftStatus {
  if (match) {
    const working = match.session.outMs === null;
    const lateBy = match.via === "clockIn" ? match.session.inMs - span.startMs : 0;
    if (lateBy > graceMin * MIN_MS) {
      return { kind: "late", lateMin: Math.floor(lateBy / MIN_MS), working, session: match.session };
    }
    return { kind: working ? "working" : "done", lateMin: null, working, session: match.session };
  }
  if (nowMs < span.startMs + noClockInMin * MIN_MS) return { kind: "scheduled", lateMin: null, working: false, session: null };
  return { kind: "noClockIn", lateMin: null, working: false, session: null };
}

export const HIDDEN_STATUS: ShiftStatus = { kind: "hidden", lateMin: null, working: false, session: null };

// Site-limited admins only get their sites' punches, so a red shift may
// have a clock-in at another site. (After Step 6, shiftReads can also send
// punches whose shiftId points to a shift at their sites - that fixes it.)
export const LIMITED_NO_CLOCK_IN = "No clock-in at your sites (they may have clocked in at another site)";

export function statusLabel(s: ShiftStatus): string {
  if (s.hint) return s.hint;
  switch (s.kind) {
    case "scheduled":
      return "Scheduled";
    case "working":
      return "Working now";
    case "late":
      return `Late ${s.lateMin} min · ${s.working ? "working now" : "done"}`;
    case "noClockIn":
      return "No clock-in";
    case "done":
      return "Done";
    case "hidden":
      return "Status not shown (other site)";
  }
}

// Every loaded shift's status + the sessions that matched no shift.
// Site-limited admins (siteVisible): shifts at other sites get "hidden";
// their sessions only come back for their own sites anyway (shiftReads).
// Matching still runs against every shift, so a visible session that
// worked an other-site shift is not "worked, no shift".
export function scheduleStatuses(args: {
  spans: ShiftSpan[];
  sessions: WorkSession[];
  nowMs: number;
  graceMin: number;
  siteVisible: (siteId: string | null) => boolean;
  limited?: boolean; // site-limited admin (server reads)
}): { byShift: Map<string, ShiftStatus>; unmatched: WorkSession[] } {
  const { byShift: matches, unmatchedSessionIds } = matchShifts(args.sessions, args.spans);
  const sessionById = new Map(args.sessions.map((s) => [s.id, s]));
  const byShift = new Map<string, ShiftStatus>();
  for (const span of args.spans) {
    if (!args.siteVisible(span.siteId)) {
      byShift.set(span.id, HIDDEN_STATUS);
      continue;
    }
    const m = matches.get(span.id);
    const session = m ? sessionById.get(m.sessionId) : undefined;
    const st = shiftStatus(span, m && session ? { session, via: m.via } : null, args.nowMs, args.graceMin);
    byShift.set(span.id, args.limited && st.kind === "noClockIn" ? { ...st, hint: LIMITED_NO_CLOCK_IN } : st);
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

export type IssueKind =
  | "noClockIn"
  | "late"
  | "doubleBooked"
  | "otherSite"
  | "shortRest"
  | "overDayMax"
  | "overtime"
  | "inactive"
  | "workedNoShift";

export const ISSUE_ORDER: IssueKind[] = [
  "noClockIn",
  "late",
  "doubleBooked",
  "shortRest",
  "overDayMax",
  "overtime",
  "inactive",
  "workedNoShift",
  "otherSite",
];

export const ISSUE_TITLES: Record<IssueKind, string> = {
  noClockIn: "No clock-in",
  late: "Late",
  doubleBooked: "Double-booked same site",
  shortRest: "Short rest",
  overDayMax: "Over max hours in a day",
  overtime: "Overtime",
  inactive: "Inactive employee still scheduled",
  workedNoShift: "Worked, no shift",
  otherSite: "At two locations at once (allowed)",
};

// Answer 3: the row's warning tag. Late / no clock-in are colors only.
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
  statuses: Map<string, ShiftStatus>;
  unmatched: WorkSession[];
  siteName: (siteId: string) => string;
  weeklyOvertimeHours: number;
  weekStartsOn: number;
  minRestHours: number;
  maxDayHours: number;
  timeLabel: (ms: number) => string;
  rangeLabel: (s: { start: number; end: number }) => string;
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
      const st = args.statuses.get(c.id);
      if (st?.kind === "late") {
        out.push({ kind: "late", employeeId: id, day: c.day, siteId: c.siteId, text: `${args.rangeLabel(c)} · clocked in ${st.lateMin} min late.` });
      } else if (st?.kind === "noClockIn") {
        out.push({ kind: "noClockIn", employeeId: id, day: c.day, siteId: c.siteId, text: `${args.rangeLabel(c)} · no clock-in.` });
      }
    }
    for (const s of args.unmatched) {
      if (s.employeeId !== id || !inWeek(s.day)) continue;
      const until = s.outMs === null ? "now" : args.timeLabel(s.outMs);
      out.push({
        kind: "workedNoShift",
        employeeId: id,
        day: s.day,
        siteId: s.siteId,
        text: `Worked ${args.timeLabel(s.inMs)} - ${until}${s.siteName ? ` at ${s.siteName}` : ""} with no shift.`,
      });
    }
  }
  return out;
}

// The Issues panel / badge: narrowed by the Job site filter (site-bound
// items only at that site), one item per kind + person + day.
export function visibleIssues(issues: Issue[], siteId: string | null): Issue[] {
  const seen = new Set<string>();
  const out: Issue[] = [];
  for (const i of issues) {
    if (siteId && i.siteId !== null && i.siteId !== siteId) continue;
    const k = `${i.kind}|${i.employeeId}|${i.day ?? ""}|${i.kind === "workedNoShift" || i.kind === "late" || i.kind === "noClockIn" ? i.text : ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(i);
  }
  return out;
}

// Not counted in the Issues badge (still listed, at the bottom, collapsed).
export const INFO_KINDS: ReadonlySet<IssueKind> = new Set<IssueKind>(["workedNoShift", "otherSite"]);

export function actionableCount(issues: Issue[]): number {
  return issues.filter((i) => !INFO_KINDS.has(i.kind)).length;
}

// Warning tag: any tag-kind issue for this person this week (any site).
export function hasWarningTag(issues: Issue[], employeeId: string): boolean {
  return issues.some((i) => i.employeeId === employeeId && TAG_KINDS.has(i.kind));
}
