// Task 9 (A1): turns the server's Overview values (getShiftData "overview",
// Admin limited to some sites) into the shapes the Overview page already
// uses, so the page keeps one hook + one set of components (D2). Pure, no
// Firebase - test/overviewSummary.test.mjs.

// A clocked-in entry built from the server's values (not a real clock
// event - no photo, no location, no notes). Ids start with this.
export const OVERVIEW_ONLY_PREFIX = "overview:";

type ActiveLike = {
  employeeId: string;
  employeeName: string;
  status: "working" | "break";
  siteId: string | null;
  siteName: string;
  sinceMs: number;
};

// One event-like entry per clocked-in employee: their latest event's type
// (in = working, breakStart = on break), site and time. Added next to the
// caller's own-site clock events; the newest per employee wins, so for
// someone on another site right now this is what Overview shows.
export function activeAsEvents<T>(active: ActiveLike[], makeTimestamp: (ms: number) => T) {
  return active.map((a) => ({
    id: `${OVERVIEW_ONLY_PREFIX}${a.employeeId}`,
    employeeId: a.employeeId,
    employeeName: a.employeeName,
    type: a.status === "break" ? ("breakStart" as const) : ("in" as const),
    siteId: a.siteId,
    siteName: a.siteName,
    timestamp: makeTimestamp(a.sinceMs),
  }));
}

// Weekly attendance: the server counts per company-time-zone day; the chart
// asks per local day (the same calendar day for the company's own admins).
export function attendanceForDays(attendance: { dayKey: string; count: number }[], days: Date[]): number[] {
  const byKey = new Map(attendance.map((a) => [a.dayKey, a.count]));
  return days.map((d) => byKey.get(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`) ?? 0);
}
