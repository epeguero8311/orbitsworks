// Scheduling V1 (docs/scheduling-v1-plan.md): pure shift math - no React, no
// Firebase, so tests run it under plain Node. Days are YYYY-MM-DD in the
// company time zone; start/end are wall-clock minutes from midnight of `day`
// (end > 1440 = ends next day). A shift belongs to the day it starts.
import { overtimeDayKey, overtimeWeekKey } from "@/lib/overtime";
import type { ShiftBreakMinutes } from "@/lib/types";

const DAY_MIN = 1440;
const DAY_MS = 86_400_000;

// "Very long shift" = one shift over 16 h (Step 2 answer 7).
export const VERY_LONG_SHIFT_MINUTES = 16 * 60;

// The fields the math needs (a saved Shift or a not-yet-saved candidate).
export type ShiftLike = {
  id?: string;
  employeeId: string;
  siteId: string;
  day: string;
  start: number;
  end: number;
  breakMin: number;
};

// ---- days ----

function dayIndex(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

// 0 = Sunday ... 6 = Saturday.
export function weekdayOf(day: string): number {
  return new Date(dayIndex(day) * DAY_MS).getUTCDay();
}

export function weekStartOf(day: string, weekStartsOn: number): string {
  return overtimeWeekKey(day, weekStartsOn);
}

export function weekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

// The 7 weekdays (0-6) in week-start order, e.g. Mon..Sun for weekStartsOn 1.
export function weekdayOrder(weekStartsOn: number): number[] {
  return Array.from({ length: 7 }, (_, i) => (weekStartsOn + i) % 7);
}

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatDay(day: string): string {
  return new Date(dayIndex(day) * DAY_MS).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// "Now" in the company time zone: today's day key + minutes from midnight.
export function nowInZone(ms: number, timeZone: string): { day: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return { day: overtimeDayKey(ms, timeZone), minutes: h * 60 + m };
}

// ---- times ----

// 540 -> "9:00 AM"; 1500 (next day 1:00 AM) -> "1:00 AM".
export function formatMinutes(min: number): string {
  const wrapped = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function formatShiftTime(s: { start: number; end: number }): string {
  return `${formatMinutes(s.start)} - ${formatMinutes(s.end)}${s.end > DAY_MIN ? " (next day)" : ""}`;
}

// 15-minute steps for the start/end pickers (answer 11): 0, 15, ... 1425.
export const QUARTER_HOURS: number[] = Array.from({ length: 96 }, (_, i) => i * 15);

export function formatHours(minutes: number): string {
  const h = Math.round((minutes / 60) * 100) / 100;
  return `${Number.isInteger(h) ? h : h.toFixed(2).replace(/0$/, "")} h`;
}

export const BREAK_LABELS: Record<ShiftBreakMinutes, string> = {
  0: "None",
  15: "15m",
  30: "30m",
  45: "45m",
  60: "1h",
  90: "1.5h",
  120: "2h",
};

// ---- hours ----

type Interval = [number, number];

function absInterval(s: ShiftLike): Interval {
  const base = dayIndex(s.day) * DAY_MIN;
  return [base + s.start, base + s.end];
}

function unionMinutes(intervals: Interval[]): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: Interval | null = null;
  for (const [a, b] of sorted) {
    if (!cur || a > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    } else if (b > cur[1]) cur[1] = b;
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

// Scheduled minutes = time covered by the shifts (overlaps counted once)
// minus their planned breaks, never below 0.
export function scheduledMinutes(shifts: ShiftLike[]): number {
  const covered = unionMinutes(shifts.map(absInterval));
  const breaks = shifts.reduce((sum, s) => sum + s.breakMin, 0);
  return Math.max(0, covered - breaks);
}

export function shiftMinutes(s: ShiftLike): number {
  return Math.max(0, s.end - s.start - s.breakMin);
}

// ---- repeat ----

// Answer 5: the shift's date is the first; every ticked weekday in the date's
// week and the following (weeks - 1) weeks, only on or after the date.
export function repeatDays(firstDay: string, weekdays: number[], weeks: number, weekStartsOn: number): string[] {
  const set = new Set(weekdays);
  const start = weekStartOf(firstDay, weekStartsOn);
  const out: string[] = [];
  for (let i = 0; i < weeks * 7; i++) {
    const day = addDays(start, i);
    if (day >= firstDay && set.has(weekdayOf(day))) out.push(day);
  }
  return out;
}

// Which weekdays Repeat has ticked: the date's own weekday (it follows the
// date when the date changes) plus every weekday the admin ticked or unticked
// by hand, which wins. No date yet = only the hand-ticked ones.
export function repeatWeekdays(day: string, ticks: Readonly<Record<number, boolean>>): number[] {
  const own = day ? weekdayOf(day) : -1;
  return [0, 1, 2, 3, 4, 5, 6].filter((wd) => ticks[wd] ?? wd === own);
}

// A new date: its weekday is ticked again even if it was unticked before;
// weekdays ticked by hand stay.
export function ticksForNewDate(ticks: Readonly<Record<number, boolean>>): Record<number, boolean> {
  return Object.fromEntries(Object.entries(ticks).filter(([, on]) => on));
}

// "This and following": the group's shifts on or after this shift's day.
export function followingInGroup<T extends { day: string; repeatGroupId?: string | null }>(
  group: T[],
  from: { day: string; repeatGroupId?: string | null }
): T[] {
  if (!from.repeatGroupId) return [];
  return group.filter((s) => s.repeatGroupId === from.repeatGroupId && s.day >= from.day).sort((a, b) => (a.day < b.day ? -1 : 1));
}

// The day range the modal reads that employee's shifts for: 1 day before the
// first candidate to 1 day after the last (overnight + rest), widened to whole
// weeks so weekly hours see every shift of every week a candidate lands in.
export function warningReadRange(candidateDays: string[], weekStartsOn: number): { from: string; to: string } {
  const sorted = [...candidateDays].sort();
  const first = addDays(sorted[0], -1);
  const last = addDays(sorted[sorted.length - 1], 1);
  return { from: weekStartOf(first, weekStartsOn), to: addDays(weekStartOf(last, weekStartsOn), 6) };
}

// ---- warnings (never block a save) ----

export type ShiftWarningKind =
  | "inactive"
  | "notAssigned"
  | "endsNextDay"
  | "veryLong"
  | "inPast"
  | "doubleBooked"
  | "otherSite"
  | "shortRest"
  | "overDayMax"
  | "overWeekly";

export type ShiftWarning = { kind: ShiftWarningKind; day: string | null; text: string };

export type WarningContext = {
  candidates: ShiftLike[]; // the shift(s) about to be saved
  // That employee's OTHER saved shifts (already without the ones being
  // edited) - must cover warningReadRange(candidates).
  others: ShiftLike[];
  employee: { active: boolean; assignedSiteIds?: string[] } | null;
  siteName: (siteId: string) => string;
  weeklyOvertimeHours: number;
  weekStartsOn: number;
  minRestHours: number;
  maxDayHours: number;
  now: { day: string; minutes: number }; // company time zone
  checkPast: boolean; // answer 9: on add, or when date/start changed
};

const overlaps = (a: Interval, b: Interval) => a[0] < b[1] && b[0] < a[1];

export function shiftWarnings(ctx: WarningContext): ShiftWarning[] {
  const out: ShiftWarning[] = [];
  const seen = new Set<string>();
  const push = (kind: ShiftWarningKind, day: string | null, text: string) => {
    const key = `${kind}|${day ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, day, text });
  };
  const multi = ctx.candidates.length > 1;
  const on = (day: string) => (multi ? ` (${formatDay(day)})` : "");

  if (ctx.employee && !ctx.employee.active) push("inactive", null, "This employee is inactive.");

  const all = [...ctx.others, ...ctx.candidates];
  for (const c of ctx.candidates) {
    const ci = absInterval(c);
    const assigned = ctx.employee?.assignedSiteIds ?? [];
    // Same rule as isSiteMismatch: no assigned sites = no warning.
    if (assigned.length > 0 && !assigned.includes(c.siteId)) {
      push("notAssigned", null, `Not assigned to ${ctx.siteName(c.siteId)}.`);
    }
    if (c.end > DAY_MIN) push("endsNextDay", null, "Ends the next day.");
    if (c.end - c.start > VERY_LONG_SHIFT_MINUTES) push("veryLong", null, `Very long shift (${formatHours(c.end - c.start)}).`);
    if (ctx.checkPast && (c.day < ctx.now.day || (c.day === ctx.now.day && c.start < ctx.now.minutes))) {
      push("inPast", c.day, `Starts in the past${on(c.day)}.`);
    }

    // Against every other shift of this employee (saved ones and the other
    // candidates of the same repeat). Rest is only checked between shifts on
    // different days: two shifts that start on the same day = a split shift.
    let restGap: number | null = null;
    for (const o of all) {
      if (o === c) continue;
      const oi = absInterval(o);
      if (overlaps(ci, oi)) {
        if (o.siteId === c.siteId) push("doubleBooked", c.day, `Double-booked at ${ctx.siteName(c.siteId)}${on(c.day)}.`);
        else push("otherSite", c.day, `Also at ${ctx.siteName(o.siteId)} at the same time${on(c.day)} - allowed, hours counted once.`);
      } else if (o.day !== c.day) {
        const gap = oi[0] >= ci[1] ? oi[0] - ci[1] : ci[0] - oi[1];
        if (restGap === null || gap < restGap) restGap = gap;
      }
    }
    if (restGap !== null && restGap < ctx.minRestHours * 60) {
      push("shortRest", c.day, `Only ${formatHours(restGap)} rest between shifts${on(c.day)} (min ${ctx.minRestHours} h).`);
    }

    const dayTotal = scheduledMinutes(all.filter((s) => s.day === c.day));
    if (dayTotal > ctx.maxDayHours * 60) {
      push("overDayMax", c.day, `${formatHours(dayTotal)} scheduled on ${formatDay(c.day)} (max ${ctx.maxDayHours} h a day).`);
    }

    const ws = weekStartOf(c.day, ctx.weekStartsOn);
    const we = addDays(ws, 6);
    const weekTotal = scheduledMinutes(all.filter((s) => s.day >= ws && s.day <= we));
    if (weekTotal > ctx.weeklyOvertimeHours * 60) {
      push(
        "overWeekly",
        ws,
        `${formatHours(weekTotal)} scheduled the week of ${formatDay(ws)} - over ${ctx.weeklyOvertimeHours} h (overtime).`
      );
    }
  }
  return out;
}
