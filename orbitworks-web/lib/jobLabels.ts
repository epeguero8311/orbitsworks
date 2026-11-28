// What to call an employee's job when they have no job assigned, used the
// same way on every page and export (Employees, Approve Hours, Reports,
// Excel/CSV, Time Tracking timesheet):
//   Customized    = no job, but a set hourly rate on the employee's profile
//   Not specified = no job and no rate
// Pure (no imports), so plain-Node tests can load it.

export const CUSTOMIZED_JOB_LABEL = "Customized";
export const NOT_SPECIFIED_JOB_LABEL = "Not specified";

export function hasCustomRate(rate: number | null | undefined): boolean {
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0;
}

// Label for "no job": Customized when there is a set rate, else Not specified.
export function noJobLabel(customRate: number | null | undefined): string {
  return hasCustomRate(customRate) ? CUSTOMIZED_JOB_LABEL : NOT_SPECIFIED_JOB_LABEL;
}

// The job's name, or the no-job label.
export function jobOrNoJobLabel(jobName: string | null | undefined, customRate: number | null | undefined): string {
  return jobName || noJobLabel(customRate);
}

// Excel: a Job cell that means "use this row's default rate" (blank, or
// one of the two no-job labels). `cell` is a reference like C5.
export function excelNoJobTest(cell: string): string {
  return `OR(${cell}="",${cell}="${CUSTOMIZED_JOB_LABEL}",${cell}="${NOT_SPECIFIED_JOB_LABEL}")`;
}
