// Scheduling V1 Step 3 (docs/scheduling-v1-plan.md): pure week-view logic -
// rows, groups, most common times, Copy last week. No React, no Firebase,
// so test/scheduling.test.mjs runs it under plain Node.
import { addDays } from "@/lib/scheduling";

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

export type RowFilters = {
  siteId: string | null; // null = All job sites
  group: string | null; // role filter = a group name (title or "Other")
  search: string;
  onlyWithShifts: boolean;
  onlyEmployeeId: string | null; // "Show only {person}"
};

export const EMPTY_ROW_FILTERS: RowFilters = { siteId: null, group: null, search: "", onlyWithShifts: false, onlyEmployeeId: null };

// The Filters panel (Job site, Role, "Only people with shifts"). The last one
// has no effect in Day view: not counted there, and Clear filters keeps it.
// Search and "Show only {person}" have their own controls.
export function activeFilterCount(f: RowFilters, view: "week" | "day"): number {
  return (f.siteId ? 1 : 0) + (f.group ? 1 : 0) + (f.onlyWithShifts && view === "week" ? 1 : 0);
}

export function clearPanelFilters(f: RowFilters, view: "week" | "day"): RowFilters {
  return { ...f, siteId: null, group: null, onlyWithShifts: view === "week" ? false : f.onlyWithShifts };
}

// Job site options, A-Z: active sites, plus the filtered one if it went inactive.
export function siteFilterOptions<S extends { id: string; name: string; active: boolean }>(sites: S[], siteId: string | null): S[] {
  return sites.filter((s) => s.active || s.id === siteId).sort((a, b) => a.name.localeCompare(b.name));
}

// Who gets a row this week. Base: active employees + anyone with a shift
// this week. Site filter: assigned to that site or with a shift there.
// Then role, search (name or title) and "Only people with shifts" (at the
// filtered site when one is on). "Show only {person}" overrides the rest.
export function visibleEmployees<E extends WeekEmployee>(
  employees: E[],
  weekShifts: Pick<WeekShift, "employeeId" | "siteId">[], // shifts (+ Step 5: worked-no-shift sessions)
  filters: RowFilters,
  titleOf: (e: E) => string | null
): E[] {
  if (filters.onlyEmployeeId) return employees.filter((e) => e.id === filters.onlyEmployeeId);
  const anyShift = new Set<string>();
  const siteShift = new Set<string>();
  for (const s of weekShifts) {
    anyShift.add(s.employeeId);
    if (filters.siteId && s.siteId === filters.siteId) siteShift.add(s.employeeId);
  }
  const q = filters.search.trim().toLowerCase();
  return employees.filter((e) => {
    if (!e.active && !anyShift.has(e.id)) return false;
    if (filters.siteId && !e.assignedSiteIds.includes(filters.siteId) && !siteShift.has(e.id)) return false;
    const title = titleOf(e);
    if (filters.group && groupOf(title) !== filters.group) return false;
    if (q && !`${e.name} ${title ?? ""}`.toLowerCase().includes(q)) return false;
    if (filters.onlyWithShifts && !(filters.siteId ? siteShift : anyShift).has(e.id)) return false;
    return true;
  });
}

// Day header count: shifts that day of the shown rows, only at the
// filtered site when a site filter is on (faded ones don't count).
export function dayShiftCounts(days: string[], shifts: WeekShift[], rowIds: Set<string>, siteId: string | null): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(days.map((d) => [d, 0]));
  for (const s of shifts) {
    if (!(s.day in out) || !rowIds.has(s.employeeId)) continue;
    if (siteId && s.siteId !== siteId) continue;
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
  siteId: string | null;
  today: string;
  isActiveEmployee: (id: string) => boolean;
  isActiveSite: (id: string) => boolean;
}): CopyPlan {
  const prevStart = addDays(args.weekStart, -7);
  const prevEnd = addDays(args.weekStart, -1);
  const weekEnd = addDays(args.weekStart, 6);
  const existing = new Set(args.shifts.filter((s) => s.day >= args.weekStart && s.day <= weekEnd).map(dupKey));
  const sources = args.shifts
    .filter((s) => s.day >= prevStart && s.day <= prevEnd && (!args.siteId || s.siteId === args.siteId))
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
