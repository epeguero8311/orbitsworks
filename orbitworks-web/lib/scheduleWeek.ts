// Scheduling V1 Step 3 (docs/scheduling-v1-plan.md): pure week-view logic -
// rows, groups, most common times, Copy last week. No React, no Firebase,
// so test/scheduling.test.mjs runs it under plain Node.
import { addDays, weekdayOf } from "@/lib/scheduling";
import { isDeletedShift } from "@/lib/scheduleStatus";

const DAY_MIN = 1440;

// The employee fields the week view needs.
export type WeekEmployee = {
  id: string;
  name: string;
  active: boolean;
  assignedSiteIds: string[];
  jobId?: string | null;
  jobTitle?: string;
};

// The shift fields the week view needs.
export type WeekShift = {
  employeeId: string;
  siteId: string;
  jobId: string | null;
  day: string;
  start: number;
  end: number;
  breakMin: number;
};

// ---- titles + groups ----

export const OTHER_GROUP = "Other";

// Main job title, same as the Employees table: the linked job's name (falls
// back to the stored jobTitle if the job is gone), else the typed jobTitle,
// else null (= "Other").
export function mainTitle(e: Pick<WeekEmployee, "jobId" | "jobTitle">, jobName: (id: string) => string | undefined): string | null {
  if (e.jobId) return jobName(e.jobId) ?? (e.jobTitle?.trim() || null);
  return e.jobTitle?.trim() || null;
}

export function groupOf(title: string | null): string {
  return title ?? OTHER_GROUP;
}

// Groups alphabetical (case-insensitive), "Other" always last.
export function compareGroups(a: string, b: string): number {
  if (a === b) return 0;
  if (a === OTHER_GROUP) return 1;
  if (b === OTHER_GROUP) return -1;
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}

export type RowGroup<E> = { name: string; employees: E[] };

// Rows grouped by main job title; inside a group, by name.
export function groupRows<E extends WeekEmployee>(rows: E[], titleOf: (e: E) => string | null): RowGroup<E>[] {
  const map = new Map<string, E[]>();
  for (const e of rows) {
    const g = groupOf(titleOf(e));
    if (!map.has(g)) map.set(g, []);
    map.get(g)!.push(e);
  }
  return [...map.entries()]
    .sort(([a], [b]) => compareGroups(a, b))
    .map(([name, list]) => ({ name, employees: [...list].sort((x, y) => x.name.localeCompare(y.name)) }));
}

// "as {Job}" when a shift isn't on their main job (chips + PDFs); else null.
export function otherJobLabel(
  s: Pick<WeekShift, "jobId">,
  e: Pick<WeekEmployee, "jobId">,
  jobName: (id: string) => string | undefined
): string | null {
  if ((s.jobId ?? null) === (e.jobId ?? null)) return null;
  return s.jobId ? (jobName(s.jobId) ?? "Unknown job") : "Custom rate";
}

// ---- rows ----

// 12/02 multi-select: inside one filter = OR, across filters = AND, an
// empty list = no filter. Statuses use the legend's keys (+ "worked" for
// the dashed worked-with-no-shift item).
export type StatusFilterKey =
  | "scheduled"
  | "working"
  | "earlyIn"
  | "late"
  | "leftLate"
  | "noClockIn"
  | "notCompleted"
  | "done"
  | "worked"
  | "deleted";
export const STATUS_FILTER_KEYS: StatusFilterKey[] = [
  "scheduled",
  "working",
  "earlyIn",
  "late",
  "leftLate",
  "noClockIn",
  "notCompleted",
  "done",
  "worked",
  "deleted",
];

export type RowFilters = {
  siteIds: string[]; // [] = All job sites
  groups: string[]; // role filter = group names (title or "Other"); [] = all
  statuses: StatusFilterKey[]; // [] = every status
  // "Working on" (Week view only): weekdays 0 = Sun .. 6 = Sat, so the
  // pick survives changing weeks. [] = off.
  weekdays: number[];
  search: string;
  onlyWithShifts: boolean;
  onlyEmployeeIds: string[]; // "Show only {people}" (row / column clicks); [] = everyone
};

export const EMPTY_ROW_FILTERS: RowFilters = {
  siteIds: [],
  groups: [],
  statuses: [],
  weekdays: [],
  search: "",
  onlyWithShifts: false,
  onlyEmployeeIds: [],
};

// Add or remove one value of a multi-select.
export function toggleValue<T>(list: readonly T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

type ItemFilters = Pick<RowFilters, "siteIds" | "statuses"> & { weekdays?: number[] };

// A shift / worked item passes the Job site AND Status AND Working on
// filters (each: any of its picked values). statusKey: its status (null =
// not known yet or not shown, e.g. another site's shift for a site-limited
// admin). Working on: the item's day is a picked weekday, and a deleted
// shift never counts (unless the Status filter asks for Deleted).
export function itemMatches(
  item: { siteId: string | null; day?: string },
  filters: ItemFilters,
  statusKey?: StatusFilterKey | null
): boolean {
  if (filters.siteIds.length > 0 && !(item.siteId && filters.siteIds.includes(item.siteId))) return false;
  if (filters.statuses.length > 0 && !(statusKey && filters.statuses.includes(statusKey))) return false;
  const weekdays = filters.weekdays ?? [];
  if (weekdays.length > 0) {
    if (!item.day || !weekdays.includes(weekdayOf(item.day))) return false;
    if (isDeletedShift(item) && !filters.statuses.includes("deleted")) return false;
  }
  return true;
}

export function hasItemFilter(f: ItemFilters): boolean {
  return f.siteIds.length > 0 || f.statuses.length > 0 || (f.weekdays ?? []).length > 0;
}

// Day view: no "Working on" (it is already one day).
export function filtersForView(f: RowFilters, view: "week" | "day"): RowFilters {
  return view === "day" && f.weekdays.length > 0 ? { ...f, weekdays: [] } : f;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// 4 -> "Thu".
export function weekdayLabel(weekday: number): string {
  return WEEKDAY_SHORT[weekday] ?? "";
}

// The Filters panel (Job site, Role, Status, Working on, "Only people
// with shifts"): one per picked value. The last two have no effect in Day
// view: not counted there, and Clear filters keeps them. Search and "Show only
// {people}" have their own controls.
export function activeFilterCount(f: RowFilters, view: "week" | "day"): number {
  const week = view === "week";
  return f.siteIds.length + f.groups.length + f.statuses.length + (week ? f.weekdays.length : 0) + (f.onlyWithShifts && week ? 1 : 0);
}

export function clearPanelFilters(f: RowFilters, view: "week" | "day"): RowFilters {
  const week = view === "week";
  return { ...f, siteIds: [], groups: [], statuses: [], weekdays: week ? [] : f.weekdays, onlyWithShifts: week ? false : f.onlyWithShifts };
}

// The chips' "Clear all": the panel filters + Show only (search keeps its box).
export function clearAllFilters(f: RowFilters, view: "week" | "day"): RowFilters {
  return { ...clearPanelFilters(f, view), onlyEmployeeIds: [] };
}

// Job site options, A-Z: active sites, plus filtered ones that went inactive.
export function siteFilterOptions<S extends { id: string; name: string; active: boolean }>(sites: S[], siteIds: string[]): S[] {
  return sites.filter((s) => s.active || siteIds.includes(s.id)).sort((a, b) => a.name.localeCompare(b.name));
}

// Who gets a row this week. Base: active employees + anyone with a shift
// this week. Status / Working on filter: someone with a shift (or worked
// item) matching it (and the other item filters). Job site filter alone: a shift there, or
// assigned to one of the sites. Then role, search (name or title) and
// "Only people with shifts" (matching ones when a site / status filter is
// on). "Show only {people}" overrides the rest.
export function visibleEmployees<E extends WeekEmployee, I extends Pick<WeekShift, "employeeId" | "siteId" | "day">>(
  employees: E[],
  weekShifts: I[], // shifts (+ Step 5: worked-no-shift sessions)
  filters: RowFilters,
  titleOf: (e: E) => string | null,
  statusOf: (item: I) => StatusFilterKey | null = () => null
): E[] {
  if (filters.onlyEmployeeIds.length > 0) return employees.filter((e) => filters.onlyEmployeeIds.includes(e.id));
  const anyShift = new Set<string>();
  const matching = new Set<string>();
  const itemFilter = hasItemFilter(filters);
  for (const s of weekShifts) {
    anyShift.add(s.employeeId);
    if (itemFilter && itemMatches(s, filters, filters.statuses.length ? statusOf(s) : null)) matching.add(s.employeeId);
  }
  const q = filters.search.trim().toLowerCase();
  return employees.filter((e) => {
    if (!e.active && !anyShift.has(e.id)) return false;
    if (filters.statuses.length > 0 || filters.weekdays.length > 0) {
      if (!matching.has(e.id)) return false;
    } else if (filters.siteIds.length > 0) {
      if (!e.assignedSiteIds.some((id) => filters.siteIds.includes(id)) && !matching.has(e.id)) return false;
    }
    const title = titleOf(e);
    if (filters.groups.length > 0 && !filters.groups.includes(groupOf(title))) return false;
    if (q && !`${e.name} ${title ?? ""}`.toLowerCase().includes(q)) return false;
    if (filters.onlyWithShifts && !(itemFilter ? matching : anyShift).has(e.id)) return false;
    return true;
  });
}

// Day header count: shifts that day of the shown rows, only the ones
// matching the Job site / Status filters (faded ones don't count).
export function dayShiftCounts<S extends WeekShift>(
  days: string[],
  shifts: S[],
  rowIds: Set<string>,
  filters: ItemFilters,
  statusOf: (s: S) => StatusFilterKey | null = () => null
): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(days.map((d) => [d, 0]));
  for (const s of shifts) {
    if (!(s.day in out) || !rowIds.has(s.employeeId)) continue;
    if (!itemMatches(s, filters, filters.statuses.length ? statusOf(s) : null)) continue;
    out[s.day]++;
  }
  return out;
}

// ---- names + times ----

// "Nov 30 - Dec 6, 2026".
export function weekRangeLabel(from: string, to: string): string {
  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", {
      ...opts,
      timeZone: "UTC",
    });
  return `${fmt(from, { month: "short", day: "numeric" })} - ${fmt(to, { month: "short", day: "numeric", year: "numeric" })}`;
}

// "Ana Reyes" -> "Ana R."; one word stays as is.
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}

// Compact chip time: 540 -> "9a", 570 -> "9:30a", 1500 -> "1a".
export function formatCompactMinutes(min: number): string {
  const w = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const h = Math.floor(w / 60);
  const m = w % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "a" : "p"}`;
}

export function formatCompactRange(s: { start: number; end: number }): string {
  return `${formatCompactMinutes(s.start)}-${formatCompactMinutes(s.end)}`;
}

// "HH:MM" business hours -> { start, end } minutes (end > start; close at
// or before open = next day). null if missing or unreadable.
export function businessHoursMinutes(bh: { open?: string; close?: string } | null | undefined): { start: number; end: number } | null {
  const parse = (v?: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(v ?? "");
    if (!m) return null;
    const h = Number(m[1]);
    const mm = Number(m[2]);
    return h < 24 && mm < 60 ? h * 60 + mm : null;
  };
  const start = parse(bh?.open);
  const close = parse(bh?.close);
  if (start === null || close === null) return null;
  return { start, end: close > start ? close : close + DAY_MIN };
}

export const FALLBACK_TIMES = { start: 9 * 60, end: 17 * 60 } as const;

// That person's most common start/end among the given shifts; ties go to
// the earlier start, then the earlier end. None -> fallback.
export function mostCommonTimes(
  shifts: { start: number; end: number }[],
  fallback: { start: number; end: number }
): { start: number; end: number } {
  const counts = new Map<string, { start: number; end: number; n: number }>();
  for (const s of shifts) {
    const k = `${s.start}-${s.end}`;
    const c = counts.get(k);
    if (c) c.n++;
    else counts.set(k, { start: s.start, end: s.end, n: 1 });
  }
  let best: { start: number; end: number; n: number } | null = null;
  for (const c of counts.values()) {
    if (!best || c.n > best.n || (c.n === best.n && (c.start < best.start || (c.start === best.start && c.end < best.end)))) best = c;
  }
  return best ? { start: best.start, end: best.end } : { ...fallback };
}

// ---- Copy last week ----

export type CopyInput = Omit<WeekShift, "breakMin"> & { breakMin: number };

export type CopyPlan = {
  toCopy: CopyInput[];
  already: number; // a duplicate is already in the shown week
  inactive: number; // inactive employee or inactive site
  past: number; // target day is before today
  skipped: number;
};

// Duplicate = same employee, site, day, start and end (break, job ignored).
const dupKey = (s: Pick<WeekShift, "employeeId" | "siteId" | "day" | "start" | "end">) =>
  `${s.employeeId}|${s.siteId}|${s.day}|${s.start}|${s.end}`;

// Previous week's shifts (respecting the site filter) -> the shown week,
// same weekday (+7 days). Skips, in this order: already there, inactive
// employee/site, day already in the past (company time zone `today`).
// Copies get no repeatGroupId.
export function planCopyLastWeek(args: {
  weekStart: string; // shown week's first day
  shifts: WeekShift[]; // anything loaded; filtered to the two weeks here
  siteIds: string[]; // the Job site filter ([] = all sites)
  today: string;
  isActiveEmployee: (id: string) => boolean;
  isActiveSite: (id: string) => boolean;
}): CopyPlan {
  const prevStart = addDays(args.weekStart, -7);
  const prevEnd = addDays(args.weekStart, -1);
  const weekEnd = addDays(args.weekStart, 6);
  const existing = new Set(args.shifts.filter((s) => s.day >= args.weekStart && s.day <= weekEnd).map(dupKey));
  const sources = args.shifts
    .filter((s) => s.day >= prevStart && s.day <= prevEnd && (args.siteIds.length === 0 || args.siteIds.includes(s.siteId)))
    .sort((a, b) => (a.day === b.day ? a.start - b.start : a.day < b.day ? -1 : 1));
  const plan: CopyPlan = { toCopy: [], already: 0, inactive: 0, past: 0, skipped: 0 };
  for (const s of sources) {
    const target: CopyInput = {
      employeeId: s.employeeId,
      siteId: s.siteId,
      jobId: s.jobId,
      day: addDays(s.day, 7),
      start: s.start,
      end: s.end,
      breakMin: s.breakMin,
    };
    const k = dupKey(target);
    if (existing.has(k)) plan.already++;
    else if (!args.isActiveEmployee(s.employeeId) || !args.isActiveSite(s.siteId)) plan.inactive++;
    else if (target.day < args.today) plan.past++;
    else {
      existing.add(k); // two identical shifts last week -> copy once
      plan.toCopy.push(target);
    }
  }
  plan.skipped = plan.already + plan.inactive + plan.past;
  return plan;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const NOTHING_TO_COPY = "Nothing new to copy from last week.";

// "Copy N shifts from last week? M skipped (X already there, Y inactive,
// Z in the past)." - the skipped part only when M > 0, listing only the
// reasons that apply.
export function copyConfirmText(plan: CopyPlan): string {
  const head = `Copy ${plural(plan.toCopy.length, "shift")} from last week?`;
  if (plan.skipped === 0) return head;
  const why = [
    plan.already ? `${plan.already} already there` : "",
    plan.inactive ? `${plan.inactive} inactive` : "",
    plan.past ? `${plan.past} in the past` : "",
  ].filter(Boolean);
  return `${head} ${plan.skipped} skipped (${why.join(", ")}).`;
}

export function copyResultText(copied: number, skipped: number): string {
  return `Copied ${plural(copied, "shift")} from last week${skipped ? `, ${skipped} skipped` : ""}.`;
}

// Firestore allows 500 writes per batch.
export const BATCH_LIMIT = 500;

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
