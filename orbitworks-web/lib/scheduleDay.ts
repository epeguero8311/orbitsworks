// Scheduling V1 Step 4 (docs/scheduling-v1-plan.md): pure Day view logic -
// which shifts land on a day (incl. overnight "(cont.)"), columns + order,
// side-by-side lanes, click position -> minutes. No React, no Firebase, so
// test/scheduling.test.mjs runs it under plain Node.
import { addDays, scheduledMinutes, weekdayOf } from "@/lib/scheduling";
import { groupOf, hasItemFilter, itemMatches, type RowFilters, type StatusFilterKey, type WeekEmployee, type WeekShift } from "@/lib/scheduleWeek";
import { isDeletedShift } from "@/lib/scheduleStatus";

const DAY_MIN = 1440;

// The Day view's opening scroll for the "Day view opens at" setting; a little
// above, so that hour's label stays in view.
export function openScrollTop(openAtMin: number, hourPx: number): number {
  return Math.max(0, (openAtMin / 60) * hourPx - 12);
}

// Fallback length for a clicked-spot add when the person has no shifts.
export const FALLBACK_SHIFT_LENGTH_MIN = 8 * 60;

// Week -> Day: today if it's in the shown week, else the week's first day.
export function dayForWeek(weekStart: string, today: string): string {
  return today >= weekStart && today <= addDays(weekStart, 6) ? today : weekStart;
}

// The header "Add shift" date: the shown day (Day view), else the same day
// Week -> Day opens on, so a new shift always lands in the shown week.
export function headerAddDay(view: "week" | "day", day: string, weekStart: string, today: string): string {
  return view === "day" ? day : dayForWeek(weekStart, today);
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-12-01" -> "Tue, Dec 1, 2026".
export function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${WEEKDAY[weekdayOf(day)]}, ${MONTH[m - 1]} ${d}, ${y}`;
}

// ---- segments ----

// The part of a shift shown on `day`, in minutes from that day's midnight
// (0..1440). `cont` = an overnight shift from the night before (12 AM to
// its end); `endsNextDay` = starts on `day` and runs past midnight
// (clipped at the bottom).
export type DaySegment<S> = {
  shift: S;
  top: number;
  bottom: number;
  cont: boolean;
  endsNextDay: boolean;
};

export function daySegments<S extends WeekShift>(shifts: S[], day: string): DaySegment<S>[] {
  const prev = addDays(day, -1);
  const out: DaySegment<S>[] = [];
  for (const s of shifts) {
    if (s.day === day) {
      out.push({ shift: s, top: s.start, bottom: Math.min(s.end, DAY_MIN), cont: false, endsNextDay: s.end > DAY_MIN });
    } else if (s.day === prev && s.end > DAY_MIN) {
      out.push({ shift: s, top: 0, bottom: Math.min(s.end - DAY_MIN, DAY_MIN), cont: true, endsNextDay: false });
    }
  }
  return out.sort((a, b) => a.top - b.top || a.bottom - b.bottom);
}

// ---- lanes ----

// Overlapping blocks in one column sit side by side. Blocks that overlap
// (directly or through a chain) form a cluster; each gets the first free
// lane, and every block in the cluster gets the cluster's lane count.
// Touching (one ends when the next starts) is not overlapping.
export function assignLanes(segs: { top: number; bottom: number }[]): { lane: number; lanes: number }[] {
  const order = segs.map((_, i) => i).sort((a, b) => segs[a].top - segs[b].top || segs[a].bottom - segs[b].bottom);
  const out: { lane: number; lanes: number }[] = segs.map(() => ({ lane: 0, lanes: 1 }));
  let cluster: number[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;
  const close = () => {
    for (const i of cluster) out[i].lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
  };
  for (const i of order) {
    const s = segs[i];
    if (cluster.length && s.top >= clusterEnd) close();
    let lane = laneEnds.findIndex((end) => end <= s.top);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(s.bottom);
    } else laneEnds[lane] = s.bottom;
    out[i].lane = lane;
    cluster.push(i);
    clusterEnd = cluster.length === 1 ? s.bottom : Math.max(clusterEnd, s.bottom);
  }
  if (cluster.length) close();
  return out;
}

// ---- columns ----

export type DayColumn<E, S> = {
  employee: E;
  segments: DaySegment<S>[];
  fromLastNight: boolean; // their only shift(s) that day started the night before
  firstStart: number | null; // earliest start that day (null = last night only)
  minutes: number; // scheduled minutes that belong to this day (start-day rule)
};

// One column per person scheduled that day (a shift starting that day, or
// an overnight one from the night before). Job site / Status filters: a
// shift (or worked item) that day matching them. Then role + search (name
// or title), same as week view; "Show only {people}" overrides them. "Only people with shifts" has no
// effect here. Order: first start, then name; last-night-only people go
// last, by name. `keepIds`: people who keep their column even with nothing
// left that day (their last shift was just deleted, so it can be added
// again right away); empty columns go after the ones with a start.
export function dayColumns<E extends WeekEmployee, S extends WeekShift>(
  employees: E[],
  shifts: S[],
  day: string,
  filters: RowFilters,
  titleOf: (e: E) => string | null,
  keepIds?: ReadonlySet<string>,
  statusOf: (s: S) => StatusFilterKey | null = () => null
): DayColumn<E, S>[] {
  const byEmp = new Map<string, S[]>();
  for (const s of shifts) {
    if (!byEmp.has(s.employeeId)) byEmp.set(s.employeeId, []);
    byEmp.get(s.employeeId)!.push(s);
  }
  const q = filters.search.trim().toLowerCase();
  const cols: DayColumn<E, S>[] = [];
  for (const e of employees) {
    const segments = daySegments(byEmp.get(e.id) ?? [], day);
    const kept = !!keepIds?.has(e.id);
    if (segments.length === 0 && !kept) continue;
    if (filters.onlyEmployeeIds.length > 0) {
      if (!filters.onlyEmployeeIds.includes(e.id)) continue;
    } else {
      if (hasItemFilter(filters) && !kept && !segments.some((g) => itemMatches(g.shift, filters, filters.statuses.length ? statusOf(g.shift) : null))) {
        continue;
      }
      const title = titleOf(e);
      if (filters.groups.length > 0 && !filters.groups.includes(groupOf(title))) continue;
      if (q && !`${e.name} ${title ?? ""}`.toLowerCase().includes(q)) continue;
    }
    const starting = segments.filter((g) => !g.cont);
    cols.push({
      employee: e,
      segments,
      fromLastNight: segments.length > 0 && starting.length === 0,
      firstStart: starting.length ? Math.min(...starting.map((g) => g.top)) : null,
      // Worked-with-no-shift items (Step 5) place like shifts but add no
      // scheduled hours.
      // Soft-deleted shifts show but add nothing either.
      minutes: scheduledMinutes(starting.map((g) => g.shift).filter((s) => !("worked" in s) && !isDeletedShift(s))),
    });
  }
  return cols.sort((a, b) => {
    if (a.fromLastNight !== b.fromLastNight) return a.fromLastNight ? 1 : -1;
    if (a.firstStart !== b.firstStart) return (a.firstStart ?? DAY_MIN) - (b.firstStart ?? DAY_MIN);
    return a.employee.name.localeCompare(b.employee.name);
  });
}

// ---- clicks + add prefill ----

// A click `offsetPx` from the top of a column (hourPx per hour) -> minutes
// from midnight, snapped down to 15 minutes, within the day.
export function minutesAtOffset(offsetPx: number, hourPx: number): number {
  const raw = Math.floor(((offsetPx / hourPx) * 60) / 15) * 15;
  return Math.max(0, Math.min(DAY_MIN - 15, raw));
}

// That person's most common shift length (end - start, minutes); ties go
// to the shorter one. None -> fallback (8h).
export function mostCommonLength(shifts: { start: number; end: number }[], fallback = FALLBACK_SHIFT_LENGTH_MIN): number {
  const counts = new Map<number, number>();
  for (const s of shifts) {
    const len = s.end - s.start;
    if (len > 0) counts.set(len, (counts.get(len) ?? 0) + 1);
  }
  let best: { len: number; n: number } | null = null;
  for (const [len, n] of counts) {
    if (!best || n > best.n || (n === best.n && len < best.len)) best = { len, n };
  }
  return best ? best.len : fallback;
}
