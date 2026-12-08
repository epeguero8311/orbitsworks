// Timesheet Approvals -> Filter. Pure, so test/approvalsFilters.test.mjs
// runs it under plain Node.
//
// Always offered: Site, Company, Status, Worked over / under X hours.
// The rest follow the company's Columns (lib/approvalsColumns.ts): a filter
// is offered only while its column is showing, and a filter whose column was
// hidden since stops applying (the rows it would hide are visible again).
// Option lists come from the rows themselves, so an admin limited to some
// sites only ever sees their own sites / companies / jobs in the lists.

import { clockDeviceLabel, clockTypeLabel } from "@/lib/approvalsClockInfo";
import { hasCustomRate } from "@/lib/jobLabels";

export type YesNo = "" | "yes" | "no";

export type ApprovalsFilters = {
  siteId: string; // "" any, "__none__" = no site
  company: string; // "" any, else the company name shown in the row
  // Declined (12/08): "" and Pending/Approved never show declined rows.
  status: "" | "pending" | "approved" | "declined";
  overHours: string; // worked strictly more than this many hours ("" off)
  underHours: string; // worked strictly less than this many hours ("" off)
  jobId: string; // "" any, NO_JOB = Not specified, CUSTOM_JOB = Customized (column: job)
  hasBreak: YesNo; // column: break
  hasOvertime: YesNo; // column: overtimeHours
  hasTips: YesNo; // column: tips
  clockInType: string; // columns: clockInType ... clockOutDevice (labels)
  clockOutType: string;
  clockInDevice: string;
  clockOutDevice: string;
};

export const EMPTY_APPROVALS_FILTERS: ApprovalsFilters = {
  siteId: "",
  company: "",
  status: "",
  overHours: "",
  underHours: "",
  jobId: "",
  hasBreak: "",
  hasOvertime: "",
  hasTips: "",
  clockInType: "",
  clockOutType: "",
  clockInDevice: "",
  clockOutDevice: "",
};

export const NO_SITE = "__none__";
// No job on the shift or the employee (lib/jobLabels.ts): Customized =
// the employee has a set rate, Not specified = no rate either.
export const NO_JOB = "__none__";
export const CUSTOM_JOB = "__custom__";

// Which filter field belongs to which (optional) column.
export const COLUMN_FILTERS = {
  jobId: "job",
  hasBreak: "break",
  hasOvertime: "overtimeHours",
  hasTips: "tips",
  clockInType: "clockInType",
  clockOutType: "clockOutType",
  clockInDevice: "clockInDevice",
  clockOutDevice: "clockOutDevice",
} as const;

type ColumnFilterField = keyof typeof COLUMN_FILTERS;

type Stamp = { toMillis: () => number } | null | undefined;
type ClockInfo = { source?: string; deviceId?: string | null; deviceNameSnapshot?: string | null };

export type FilterableApprovalRow = {
  siteId: string | null;
  siteName: string;
  companyName: string;
  status: "pending" | "approved" | "declined";
  hours: number | null;
  breakHours: number | null;
  overtimeHours: number | null;
  tipCents: number;
  jobId: string | null;
  defaultJobId: string | null;
  // The employee's own rate when they have no job (Customized).
  defaultCustomRate?: number | null;
  clockInEvent: ClockInfo & { timestamp?: Stamp };
  clockOutEvent: ClockInfo & { timestamp?: Stamp };
};

function parseHours(s: string): number | null {
  if (s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// The job the row's Job dropdown shows: the saved one, else the employee's default.
export function rowJobId(row: FilterableApprovalRow): string {
  return row.jobId ?? row.defaultJobId ?? "";
}

// The Job filter's value for a row: its job id, else CUSTOM_JOB / NO_JOB.
export function rowJobKey(row: FilterableApprovalRow): string {
  const j = rowJobId(row);
  if (j) return j;
  return hasCustomRate(row.defaultCustomRate) ? CUSTOM_JOB : NO_JOB;
}

export function workedHours(row: FilterableApprovalRow): number | null {
  return row.hours == null ? null : row.hours - (row.breakHours ?? 0);
}

function columnOn(field: ColumnFilterField, columns: readonly string[]) {
  return columns.includes(COLUMN_FILTERS[field]);
}

const yesNo = (want: YesNo, has: boolean) => want === "" || (want === "yes") === has;

export function filterApprovalRows<T extends FilterableApprovalRow>(
  rows: T[],
  f: ApprovalsFilters,
  columns: readonly string[]
): T[] {
  const over = parseHours(f.overHours);
  const under = parseHours(f.underHours);
  const on = (field: ColumnFilterField) => columnOn(field, columns);
  return rows.filter((r) => {
    if (f.siteId && (f.siteId === NO_SITE ? !!r.siteId : r.siteId !== f.siteId)) return false;
    if (f.company && r.companyName !== f.company) return false;
    if (f.status ? r.status !== f.status : r.status === "declined") return false;
    if (over != null || under != null) {
      // A shift still clocked in has no worked hours yet - it never matches.
      const w = workedHours(r);
      if (w == null) return false;
      if (over != null && !(w > over)) return false;
      if (under != null && !(w < under)) return false;
    }
    if (f.jobId && on("jobId")) {
      if (rowJobKey(r) !== f.jobId) return false;
    }
    if (on("hasBreak") && !yesNo(f.hasBreak, (r.breakHours ?? 0) > 0)) return false;
    if (on("hasOvertime") && !yesNo(f.hasOvertime, (r.overtimeHours ?? 0) > 0)) return false;
    if (on("hasTips") && !yesNo(f.hasTips, r.tipCents > 0)) return false;
    if (f.clockInType && on("clockInType") && clockTypeLabel(r.clockInEvent) !== f.clockInType) return false;
    if (f.clockOutType && on("clockOutType") && clockTypeLabel(r.clockOutEvent) !== f.clockOutType) return false;
    if (f.clockInDevice && on("clockInDevice") && clockDeviceLabel(r.clockInEvent) !== f.clockInDevice) return false;
    if (f.clockOutDevice && on("clockOutDevice") && clockDeviceLabel(r.clockOutEvent) !== f.clockOutDevice) return false;
    return true;
  });
}

// How many filters are on (hours over/under count as one). Filters whose
// column is hidden don't count - they aren't applied.
export function activeApprovalsFilterCount(f: ApprovalsFilters, columns: readonly string[]): number {
  let n = 0;
  if (f.siteId) n++;
  if (f.company) n++;
  if (f.status) n++;
  if (parseHours(f.overHours) != null || parseHours(f.underHours) != null) n++;
  for (const field of Object.keys(COLUMN_FILTERS) as ColumnFilterField[]) {
    if (f[field] && columnOn(field, columns)) n++;
  }
  return n;
}

const uniqSorted = (values: string[]) =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b));

// Dropdown choices, from the rows in range.
export function approvalsFilterOptions(rows: FilterableApprovalRow[]) {
  const sites = new Map<string, string>();
  let anyNoSite = false;
  for (const r of rows) {
    if (r.siteId) sites.set(r.siteId, r.siteName || "Removed site");
    else anyNoSite = true;
  }
  return {
    sites: [...sites]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    anyNoSite,
    companies: uniqSorted(rows.map((r) => r.companyName).filter(Boolean)),
    jobIds: uniqSorted(rows.map(rowJobId).filter(Boolean)),
    anyCustomized: rows.some((r) => rowJobKey(r) === CUSTOM_JOB),
    anyNotSpecified: rows.some((r) => rowJobKey(r) === NO_JOB),
    clockInTypes: uniqSorted(rows.map((r) => clockTypeLabel(r.clockInEvent))),
    clockOutTypes: uniqSorted(rows.map((r) => clockTypeLabel(r.clockOutEvent))),
    clockInDevices: uniqSorted(rows.map((r) => clockDeviceLabel(r.clockInEvent))),
    clockOutDevices: uniqSorted(rows.map((r) => clockDeviceLabel(r.clockOutEvent))),
  };
}
