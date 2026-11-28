"use client";

import type { ReactNode } from "react";
import type { Employee, Job, JobSite, Subcontractor } from "@/lib/types";
import { ROLE_TAGS } from "@/components/dashboard/employees/EmployeeRoleTag";
import {
  CUSTOM_JOB,
  EMPTY_EMPLOYEE_FILTERS,
  MAIN_COMPANY,
  NO_JOB,
  NO_SITE,
  NO_TAG,
  type EmployeeFilters,
} from "@/lib/employeeFilters";
import { CUSTOMIZED_JOB_LABEL, NOT_SPECIFIED_JOB_LABEL } from "@/lib/jobLabels";

// Employees -> Filter (opens under the table's toolbar): Tag, Job, Company,
// Status, Job site. Same look as the Timesheet Approvals filter.

const inputClass =
  "w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-950 focus:border-accent focus:outline-none";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
      {children}
    </label>
  );
}

export function EmployeesFilterPanel({
  filters,
  onChange,
  employees,
  jobs,
  sites,
  subcontractors,
  companyName,
}: {
  filters: EmployeeFilters;
  onChange: (next: EmployeeFilters) => void;
  employees: Employee[];
  jobs: Job[];
  sites: JobSite[];
  subcontractors: Subcontractor[];
  companyName: string;
}) {
  const set = (patch: Partial<EmployeeFilters>) => onChange({ ...filters, ...patch });
  // Active jobs, plus any inactive job an employee is still on.
  const usedJobIds = new Set(employees.map((e) => e.jobId).filter(Boolean));
  const jobOptions = jobs
    .filter((j) => j.active || usedJobIds.has(j.id) || j.id === filters.jobId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const siteOptions = [...sites].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="border-b border-gray-200 bg-gray-50 px-6 py-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        <Field label="Tag">
          <select
            className={inputClass}
            value={filters.tag}
            onChange={(e) => set({ tag: e.target.value as EmployeeFilters["tag"] })}
          >
            <option value="">Any</option>
            <option value="admin">{ROLE_TAGS.admin.label}</option>
            <option value="supervisor">{ROLE_TAGS.supervisor.label}</option>
            <option value="employee">{ROLE_TAGS.employee.label} (app)</option>
            <option value="kiosk">{ROLE_TAGS.kiosk.label}</option>
            <option value={NO_TAG}>No tag</option>
          </select>
        </Field>
        <Field label="Job">
          <select className={inputClass} value={filters.jobId} onChange={(e) => set({ jobId: e.target.value })}>
            <option value="">All jobs</option>
            {jobOptions.map((j) => (
              <option key={j.id} value={j.id}>{j.name}</option>
            ))}
            <option value={CUSTOM_JOB}>{CUSTOMIZED_JOB_LABEL}</option>
            <option value={NO_JOB}>{NOT_SPECIFIED_JOB_LABEL}</option>
          </select>
        </Field>
        <Field label="Company">
          <select className={inputClass} value={filters.company} onChange={(e) => set({ company: e.target.value })}>
            <option value="">All companies</option>
            <option value={MAIN_COMPANY}>{companyName}</option>
            {subcontractors.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select
            className={inputClass}
            value={filters.status}
            onChange={(e) => set({ status: e.target.value as EmployeeFilters["status"] })}
          >
            <option value="">Any</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </Field>
        <Field label="Job site">
          <select className={inputClass} value={filters.siteId} onChange={(e) => set({ siteId: e.target.value })}>
            <option value="">All sites</option>
            {siteOptions.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
            <option value={NO_SITE}>No site</option>
          </select>
        </Field>
      </div>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={() => onChange(EMPTY_EMPLOYEE_FILTERS)}
          className="text-xs font-medium text-gray-600 hover:text-gray-950"
        >
          Clear filters
        </button>
      </div>
    </div>
  );
}
