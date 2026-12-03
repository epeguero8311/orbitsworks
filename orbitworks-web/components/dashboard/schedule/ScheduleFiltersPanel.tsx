"use client";

import type { JobSite } from "@/lib/types";
import type { StatusFilterKey } from "@/lib/scheduleWeek";
import { MultiSelectFilter } from "./MultiSelectFilter";
import { STATUS_FILTER_OPTIONS } from "./statusFilterOptions";

// Schedule -> Filters: Job site + Role (main job title group) + Status
// (legend colors) + Working on (weekdays, Week view only) - each a
// multi-select (12/02: inside one = OR, across = AND, nothing picked =
// all) - + "Only people with shifts" (week view only - hidden in Day view,
// where everyone shown is scheduled). Same look as
// the Employees / Timesheet Approvals filter panels.
export function ScheduleFiltersPanel({
  sites,
  siteIds,
  onSitesChange,
  groups,
  selectedGroups,
  onGroupsChange,
  statuses,
  onStatusesChange,
  weekdayOptions,
  weekdays,
  onWeekdaysChange,
  onlyWithShifts,
  onOnlyWithShiftsChange,
  showOnlyWithShifts,
  onClear,
}: {
  sites: JobSite[]; // the options (siteFilterOptions)
  siteIds: string[];
  onSitesChange: (ids: string[]) => void;
  groups: string[];
  selectedGroups: string[];
  onGroupsChange: (g: string[]) => void;
  statuses: StatusFilterKey[];
  onStatusesChange: (s: StatusFilterKey[]) => void;
  weekdayOptions: { weekday: number; label: string }[]; // the week on screen, in order
  weekdays: number[];
  onWeekdaysChange: (w: number[]) => void;
  onlyWithShifts: boolean;
  onOnlyWithShiftsChange: (v: boolean) => void;
  showOnlyWithShifts: boolean;
  onClear: () => void;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 px-6 py-3">
      <div className="flex flex-wrap items-end gap-6">
        <MultiSelectFilter
          label="Job site"
          allLabel="All job sites"
          options={sites.map((s) => ({ value: s.id, label: s.name }))}
          selected={siteIds}
          onChange={onSitesChange}
        />
        <MultiSelectFilter
          label="Role"
          allLabel="All roles"
          options={groups.map((g) => ({ value: g, label: g }))}
          selected={selectedGroups}
          onChange={onGroupsChange}
        />
        <MultiSelectFilter
          label="Status"
          allLabel="All statuses"
          options={STATUS_FILTER_OPTIONS.map((o) => ({ value: o.key, label: o.label, swatch: o.swatch }))}
          selected={statuses}
          onChange={(next) => onStatusesChange(next as StatusFilterKey[])}
        />
        {showOnlyWithShifts && (
          <MultiSelectFilter
            label="Working on"
            allLabel="Any day"
            options={weekdayOptions.map((o) => ({ value: String(o.weekday), label: o.label }))}
            selected={weekdays.map(String)}
            onChange={(next) => onWeekdaysChange(next.map(Number))}
          />
        )}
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
