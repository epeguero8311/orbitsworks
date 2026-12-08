"use client";

import type { ReactNode } from "react";
import type { Job } from "@/lib/types";
import { useSites } from "@/lib/hooks/useSites";
import {
  EMPTY_APPROVALS_FILTERS,
  NO_JOB,
  CUSTOM_JOB,
  NO_SITE,
  type ApprovalsFilters,
  type YesNo,
  approvalsFilterOptions,
} from "@/lib/approvalsFilters";
import { CUSTOMIZED_JOB_LABEL, NOT_SPECIFIED_JOB_LABEL } from "@/lib/jobLabels";

// Timesheet Approvals -> Filter (opens under the table's toolbar). Site,
// Company, Status and the worked-hours range are always here; the other
// fields show only while their column is on (Columns button).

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

function YesNoSelect({ value, onChange, yes, no }: { value: YesNo; onChange: (v: YesNo) => void; yes: string; no: string }) {
  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value as YesNo)}>
      <option value="">Any</option>
      <option value="yes">{yes}</option>
      <option value="no">{no}</option>
    </select>
  );
}

// A value picked earlier stays in its list even when the rows now in range
// don't have it (an empty day) - otherwise the box would read "Any" while
// the filter is still on.
function withValue(list: string[], value: string): string[] {
  return value && !list.includes(value) ? [...list, value] : list;
}

function LabelSelect({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Any</option>
      {withValue(options, value).map((o) => (
        <option key={o} value={o}>{o}</option>
      ))}
    </select>
  );
}

export function ApprovalsFilterPanel({
  filters,
  onChange,
  options,
  columns,
  jobs,
}: {
  filters: ApprovalsFilters;
  onChange: (next: ApprovalsFilters) => void;
  options: ReturnType<typeof approvalsFilterOptions>;
  columns: readonly string[];
  jobs: Job[];
}) {
  const set = (patch: Partial<ApprovalsFilters>) => onChange({ ...filters, ...patch });
  const has = (col: string) => columns.includes(col);
  const jobName = (id: string) => jobs.find((j) => j.id === id)?.name ?? "Removed job";
  const { sites } = useSites();
  const siteOptions =
    filters.siteId && filters.siteId !== NO_SITE && !options.sites.some((s) => s.id === filters.siteId)
      ? [...options.sites, { id: filters.siteId, name: sites.find((s) => s.id === filters.siteId)?.name ?? "Selected site" }]
      : options.sites;

  return (
    <div className="border-b border-gray-200 bg-gray-50 px-6 py-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        <Field label="Site">
          <select className={inputClass} value={filters.siteId} onChange={(e) => set({ siteId: e.target.value })}>
            <option value="">All sites</option>
            {siteOptions.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
            {(options.anyNoSite || filters.siteId === NO_SITE) && <option value={NO_SITE}>Not specified</option>}
          </select>
        </Field>
        <Field label="Company">
          <select className={inputClass} value={filters.company} onChange={(e) => set({ company: e.target.value })}>
            <option value="">All companies</option>
            {withValue(options.companies, filters.company).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select
            className={inputClass}
            value={filters.status}
            onChange={(e) => set({ status: e.target.value as ApprovalsFilters["status"] })}
          >
            <option value="">Any</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="declined">Declined</option>
          </select>
        </Field>
        <Field label="Worked over (hours)">
          <input
            type="number"
            min={0}
            step={0.5}
            inputMode="decimal"
            placeholder="e.g. 8"
            value={filters.overHours}
            onChange={(e) => set({ overHours: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Worked under (hours)">
          <input
            type="number"
            min={0}
            step={0.5}
            inputMode="decimal"
            placeholder="e.g. 4"
            value={filters.underHours}
            onChange={(e) => set({ underHours: e.target.value })}
            className={inputClass}
          />
        </Field>

        {has("job") && (
          <Field label="Job">
            <select className={inputClass} value={filters.jobId} onChange={(e) => set({ jobId: e.target.value })}>
              <option value="">All jobs</option>
              {withValue(options.jobIds, filters.jobId === NO_JOB || filters.jobId === CUSTOM_JOB ? "" : filters.jobId).filter(Boolean).map((id) => (
                <option key={id} value={id}>{jobName(id)}</option>
              ))}
              {(options.anyCustomized || filters.jobId === CUSTOM_JOB) && <option value={CUSTOM_JOB}>{CUSTOMIZED_JOB_LABEL}</option>}
              {(options.anyNotSpecified || filters.jobId === NO_JOB) && <option value={NO_JOB}>{NOT_SPECIFIED_JOB_LABEL}</option>}
            </select>
          </Field>
        )}
        {has("break") && (
          <Field label="Break">
            <YesNoSelect value={filters.hasBreak} onChange={(v) => set({ hasBreak: v })} yes="Took a break" no="No break" />
          </Field>
        )}
        {has("overtimeHours") && (
          <Field label="Overtime">
            <YesNoSelect value={filters.hasOvertime} onChange={(v) => set({ hasOvertime: v })} yes="Has overtime" no="No overtime" />
          </Field>
        )}
        {has("tips") && (
          <Field label="Tips">
            <YesNoSelect value={filters.hasTips} onChange={(v) => set({ hasTips: v })} yes="Has tips" no="No tips" />
          </Field>
        )}
        {has("clockInType") && (
          <Field label="Clock-in Type">
            <LabelSelect value={filters.clockInType} onChange={(v) => set({ clockInType: v })} options={options.clockInTypes} />
          </Field>
        )}
        {has("clockOutType") && (
          <Field label="Clock-out Type">
            <LabelSelect value={filters.clockOutType} onChange={(v) => set({ clockOutType: v })} options={options.clockOutTypes} />
          </Field>
        )}
        {has("clockInDevice") && (
          <Field label="Clock-in Device">
            <LabelSelect value={filters.clockInDevice} onChange={(v) => set({ clockInDevice: v })} options={options.clockInDevices} />
          </Field>
        )}
        {has("clockOutDevice") && (
          <Field label="Clock-out Device">
            <LabelSelect value={filters.clockOutDevice} onChange={(v) => set({ clockOutDevice: v })} options={options.clockOutDevices} />
          </Field>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="text-xs text-gray-500">More filters appear for the columns you turn on in Columns.</p>
        <button
          type="button"
          onClick={() => onChange(EMPTY_APPROVALS_FILTERS)}
          className="text-xs font-medium text-gray-600 hover:text-gray-950"
        >
          Clear filters
        </button>
      </div>
    </div>
  );
}
