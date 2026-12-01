"use client";

import type { JobSite } from "@/lib/types";

// Schedule -> Filters: Job site + Role (main job title group) + "Only people with
// shifts" (week view only - hidden in Day view, where everyone shown is
// scheduled). Same look as the Employees / Timesheet Approvals filter panels.
export function ScheduleFiltersPanel({
  sites,
  siteId,
  onSiteChange,
  groups,
  group,
  onGroupChange,
  onlyWithShifts,
  onOnlyWithShiftsChange,
  showOnlyWithShifts,
  onClear,
}: {
  sites: JobSite[]; // the options (siteFilterOptions)
  siteId: string | null;
  onSiteChange: (id: string | null) => void;
  groups: string[];
  group: string | null;
  onGroupChange: (g: string | null) => void;
  onlyWithShifts: boolean;
  onOnlyWithShiftsChange: (v: boolean) => void;
  showOnlyWithShifts: boolean;
  onClear: () => void;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 px-6 py-3">
      <div className="flex flex-wrap items-end gap-6">
        <label className="block w-56">
          <span className="mb-1 block text-xs font-medium text-gray-600">Job site</span>
          <select
            value={siteId ?? ""}
            onChange={(e) => onSiteChange(e.target.value || null)}
            className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-950 focus:border-accent focus:outline-none"
          >
            <option value="">All job sites</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block w-56">
          <span className="mb-1 block text-xs font-medium text-gray-600">Role</span>
          <select
            value={group ?? ""}
            onChange={(e) => onGroupChange(e.target.value || null)}
            className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-950 focus:border-accent focus:outline-none"
          >
            <option value="">All roles</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
        {showOnlyWithShifts && (
          <label className="flex items-center gap-2 pb-1.5 text-sm text-gray-950">
            <input
              type="checkbox"
              checked={onlyWithShifts}
              onChange={(e) => onOnlyWithShiftsChange(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 accent-accent"
            />
            Only people with shifts
          </label>
        )}
        <button type="button" onClick={onClear} className="ml-auto pb-1.5 text-xs font-medium text-gray-600 hover:text-gray-950">
          Clear filters
        </button>
      </div>
    </div>
  );
}
