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
// - A clock-in matches a shift if it is from 60 min before the start up to
//   the shift's end.
// - Several shifts match one clock-in -> the one at the punch's site, else
//   the earlier start.
// - One session that covers back-to-back shifts counts for every shift it
//   is running at the start of (the second is not "no clock-in").

export const MATCH_EARLY_MIN = 60;
const MIN_MS = 60_000;

export type MatchShift = { id: string; employeeId: string; siteId: string; startMs: number; endMs: number };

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
    if (punch.ms < s.startMs - MATCH_EARLY_MIN * MIN_MS || punch.ms > s.endMs) continue;
    if (!best) {
      best = s;
      continue;
    }
    const sSite = !!punch.siteId && s.siteId === punch.siteId;
    const bSite = !!punch.siteId && best.siteId === punch.siteId;
    if (sSite !== bSite) {
      if (sSite) best = s;
      continue;
    }
    if (s.startMs < best.startMs || (s.startMs === best.startMs && s.id < best.id)) best = s;
  }
  return best;
}

export type ShiftMatch = { sessionId: string; via: "clockIn" | "covered" };

// Every shift -> the session that worked it: first, each session's
// clock-in picks its shift (matchClockIn; when two clock-ins pick the same
// shift, the earlier one keeps it). Then a shift still without one gets a
// session that was already running at its start ("covered"). Sessions that
// match no shift = worked with no shift.
export function matchShifts(
  sessions: MatchSession[],
  shifts: MatchShift[]
): { byShift: Map<string, ShiftMatch>; unmatchedSessionIds: string[] } {
  const byShift = new Map<string, ShiftMatch>();
  const used = new Set<string>();
  const ordered = [...sessions].sort((a, b) => a.inMs - b.inMs || (a.id < b.id ? -1 : 1));
  for (const se of ordered) {
    const s = matchClockIn({ employeeId: se.employeeId, siteId: se.siteId, ms: se.inMs }, shifts);
    if (!s) continue;
    used.add(se.id);
    if (!byShift.has(s.id)) byShift.set(s.id, { sessionId: se.id, via: "clockIn" });
  }
  const orderedShifts = [...shifts].sort((a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : 1));
  for (const s of orderedShifts) {
    if (byShift.has(s.id)) continue;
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
