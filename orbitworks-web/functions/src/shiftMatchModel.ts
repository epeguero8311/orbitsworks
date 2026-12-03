// GENERATED COPY of lib/shiftMatch.ts (website) - keep the two identical.
// test/shiftMatch.test.mjs checks they match. Edit both together.
// Scheduling V1 Step 6: the server's punch -> shift matcher.
// Scheduling V1 (docs/scheduling-v1-plan.md): punch -> shift matching.
// NO imports on purpose: Step 6 copies this file unchanged into
// functions/src/shiftMatchModel.ts (same pattern as lib/adminAccess.ts ->
// functions/src/adminAccessModel.ts) and test/shiftMatch.test.mjs checks
// both copies give the same answers. All times are epoch ms.
//
// Rules (Emilio, Step 5):
// - Match by employee + time, NOT site.
// - A clock-in matches a shift of that same day (the shift's `day`, company
//   time zone: dayStartMs) if it is before the shift's end, however early
//   (12/02: never block or lose an early punch - it gets an "Early clock-in"
//   flag in Approvals instead). Also always from 60 min before the start
//   (the old window: a 12:15 AM shift still takes an 11:30 PM punch).
// - Several shifts match one clock-in -> one it is inside of (current)
//   beats one still to come; among current ones the punch's site wins, else
//   the earlier start; among upcoming ones the nearest start wins (then the
//   punch's site).
// - One session that covers back-to-back shifts counts for every shift it
//   is running at the start of (the second is not "no clock-in").

export const MATCH_EARLY_MIN = 60;
const MIN_MS = 60_000;

// dayStartMs: midnight that starts the shift's `day` (company time zone).
// Absent = only the 60-min-early window.
export type MatchShift = { id: string; employeeId: string; siteId: string; startMs: number; endMs: number; dayStartMs?: number };

// Earliest punch that can match this shift.
export function matchWindowStart(s: MatchShift): number {
  const early = s.startMs - MATCH_EARLY_MIN * MIN_MS;
  return typeof s.dayStartMs === "number" && Number.isFinite(s.dayStartMs) ? Math.min(early, s.dayStartMs) : early;
}

export type MatchSession = {
  id: string; // clock-in event id
  employeeId: string;
  siteId: string | null;
  inMs: number;
  outMs: number | null; // null = still clocked in
};

export type MatchPunch = { employeeId: string; siteId: string | null; ms: number };

// One clock-in -> one shift (Step 6 saves this shift on the clock-in).
export function matchClockIn(punch: MatchPunch, shifts: MatchShift[]): MatchShift | null {
  let best: MatchShift | null = null;
  for (const s of shifts) {
    if (s.employeeId !== punch.employeeId) continue;
    if (punch.ms < matchWindowStart(s) || punch.ms > s.endMs) continue;
    if (!best || better(s, best, punch)) best = s;
  }
  return best;
}

// Is shift a a better match than b for this punch?
function better(a: MatchShift, b: MatchShift, punch: MatchPunch): boolean {
  const aNow = a.startMs <= punch.ms;
  const bNow = b.startMs <= punch.ms;
  if (aNow !== bNow) return aNow;
  const aSite = !!punch.siteId && a.siteId === punch.siteId;
  const bSite = !!punch.siteId && b.siteId === punch.siteId;
  if (aNow) {
    if (aSite !== bSite) return aSite;
  } else if (a.startMs !== b.startMs) {
    return a.startMs < b.startMs; // upcoming: the nearest start
  } else if (aSite !== bSite) {
    return aSite;
  }
  return a.startMs < b.startMs || (a.startMs === b.startMs && a.id < b.id);
}

export type ShiftMatch = { sessionId: string; via: "clockIn" | "covered" };

// Every shift -> the session that worked it: first, each session's
// clock-in picks its shift (matchClockIn, among shifts it is still running
// at the start of, or that started before it; when two clock-ins pick the same
// shift, the earlier one keeps it). Then a shift still without one gets a
// session that was already running at its start ("covered"). Sessions that
// match no shift = worked with no shift.
// `nowMs` (default: no limit): "covered" only for a shift that has started
// by then - an open session (outMs null) must never cover a future shift
// (it would show "Working now" days ahead). A real clock-in still matches
// early (matchClockIn).
export function matchShifts(
  sessions: MatchSession[],
  shifts: MatchShift[],
  nowMs: number = Number.POSITIVE_INFINITY
): { byShift: Map<string, ShiftMatch>; unmatchedSessionIds: string[] } {
  const byShift = new Map<string, ShiftMatch>();
  const used = new Set<string>();
  const ordered = [...sessions].sort((a, b) => a.inMs - b.inMs || (a.id < b.id ? -1 : 1));
  for (const se of ordered) {
    // A session already over by a shift's start never worked it (6-7 AM
    // for a 9 AM shift = worked with no shift + that shift a no-show).
    const open = shifts.filter((sh) => se.outMs === null || se.outMs > sh.startMs);
    const s = matchClockIn({ employeeId: se.employeeId, siteId: se.siteId, ms: se.inMs }, open);
    if (!s) continue;
    used.add(se.id);
    if (!byShift.has(s.id)) byShift.set(s.id, { sessionId: se.id, via: "clockIn" });
  }
  const orderedShifts = [...shifts].sort((a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : 1));
  for (const s of orderedShifts) {
    if (byShift.has(s.id) || s.startMs > nowMs) continue;
    const running = ordered.find(
      (se) => se.employeeId === s.employeeId && se.inMs < s.startMs && (se.outMs === null || se.outMs > s.startMs)
    );
    if (running) {
      byShift.set(s.id, { sessionId: running.id, via: "covered" });
      used.add(running.id);
    }
  }
  return { byShift, unmatchedSessionIds: ordered.filter((se) => !used.has(se.id)).map((se) => se.id) };
}

// 12/02 "Not completed": when the person stopped working a shift = the
// latest clock-out among their sessions that overlap it (a lunch
// clock-out followed by a new clock-in is not the end). open = one of
// them is still clocked in; null outMs = no session overlaps it.
export function shiftLastOut(shift: MatchShift, sessions: MatchSession[]): { outMs: number | null; open: boolean } {
  let outMs: number | null = null;
  for (const se of sessions) {
    if (se.employeeId !== shift.employeeId || se.inMs >= shift.endMs) continue;
    if (se.outMs === null) return { outMs: null, open: true };
    if (se.outMs <= shift.startMs) continue;
    if (outMs === null || se.outMs > outMs) outMs = se.outMs;
  }
  return { outMs, open: false };
}

// The shift a session's clock-out ended (the server saves it on the
// clock-out for the Approvals "Clocked out early" flag): a shift the
// session overlaps whose last clock-out is this one; several -> the one
// ending last. null = the clock-out ended no shift (still open, a later
// session came back, or the session overlaps none).
export function clockOutShift(session: MatchSession, sessions: MatchSession[], shifts: MatchShift[]): MatchShift | null {
  if (session.outMs === null) return null;
  let best: MatchShift | null = null;
  for (const s of shifts) {
    if (s.employeeId !== session.employeeId) continue;
    if (session.inMs >= s.endMs || session.outMs <= s.startMs) continue;
    const last = shiftLastOut(s, sessions);
    if (last.open || last.outMs !== session.outMs) continue;
    if (!best || s.endMs > best.endMs || (s.endMs === best.endMs && s.id < best.id)) best = s;
  }
  return best;
}
