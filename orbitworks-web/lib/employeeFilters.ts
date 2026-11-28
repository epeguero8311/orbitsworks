// Employees -> Filter. Pure, so test/employeeFilters.test.mjs runs it under
// plain Node. Same shape as lib/approvalsFilters.ts.
//
// Tag: the pill next to the name (lib/employeeRoleTag.ts) - Admin,
// Supervisor, Employee (app login), Kiosk, or No tag (website-only employee).
// Job: the employee's job, or Customized = no job but a set hourly rate,
// or Not specified = no job and no rate (lib/jobLabels.ts). Status: Active / Inactive (picks which list shows).

import { hasCustomRate } from "@/lib/jobLabels";
import { employeeRoleTag, type EmployeeRoleFlags, type EmployeeRoleTagKind } from "@/lib/employeeRoleTag";

export const NO_TAG = "__none__";
export const NO_JOB = "__none__";
export const CUSTOM_JOB = "__custom__";
export const NO_SITE = "__none__";
export const MAIN_COMPANY = "__main__";

export type EmployeeFilters = {
  tag: "" | EmployeeRoleTagKind | typeof NO_TAG;
  jobId: string; // "" any, job id, CUSTOM_JOB, NO_JOB
  company: string; // "" any, MAIN_COMPANY, subcontractor id
  status: "" | "active" | "inactive";
  siteId: string; // "" any, site id, NO_SITE
};

export const EMPTY_EMPLOYEE_FILTERS: EmployeeFilters = {
  tag: "",
  jobId: "",
  company: "",
  status: "",
  siteId: "",
};

export type FilterableEmployee = EmployeeRoleFlags & {
  active?: boolean;
  jobId?: string | null;
  hourlyRate?: number;
  subcontractorId?: string | null;
  assignedSiteIds?: string[];
};

function jobMatches(e: FilterableEmployee, want: string): boolean {
  if (want === NO_JOB) return !e.jobId && !hasCustomRate(e.hourlyRate);
  if (want === CUSTOM_JOB) return !e.jobId && hasCustomRate(e.hourlyRate);
  return e.jobId === want;
}

export function filterEmployees<T extends FilterableEmployee>(employees: T[], f: EmployeeFilters): T[] {
  return employees.filter((e) => {
    if (f.tag) {
      const tag = employeeRoleTag(e);
      if (f.tag === NO_TAG ? tag !== null : tag !== f.tag) return false;
    }
    if (f.jobId && !jobMatches(e, f.jobId)) return false;
    if (f.company) {
      if (f.company === MAIN_COMPANY ? !!e.subcontractorId : e.subcontractorId !== f.company) return false;
    }
    if (f.status && (f.status === "active") !== !!e.active) return false;
    if (f.siteId) {
      const ids = e.assignedSiteIds ?? [];
      if (f.siteId === NO_SITE ? ids.length > 0 : !ids.includes(f.siteId)) return false;
    }
    return true;
  });
}

export function activeEmployeeFilterCount(f: EmployeeFilters): number {
  return (Object.keys(f) as (keyof EmployeeFilters)[]).filter((k) => f[k] !== "").length;
}
