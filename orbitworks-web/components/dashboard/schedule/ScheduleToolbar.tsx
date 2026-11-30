"use client";

import { ChevronLeft, ChevronRight, Search, SlidersHorizontal } from "lucide-react";
import type { JobSite } from "@/lib/types";
import { ScheduleMoreMenu } from "./ScheduleMoreMenu";

// One row on normal widths (wraps only on narrow screens): prev / Today /
// next, week range, Week|Day, Job site, Search, Filters, "...".
export function ScheduleToolbar({
  weekLabel,
  onPrev,
  onToday,
  onNext,
  sites,
  siteId,
  onSiteChange,
  search,
  onSearchChange,
  filterCount,
  filtersOpen,
  onToggleFilters,
  canEdit,
  onCopyLastWeek,
}: {
  weekLabel: string;
  onPrev: () => void;
  onToday: () => void;
  onNext: () => void;
  sites: JobSite[];
  siteId: string | null;
  onSiteChange: (id: string | null) => void;
  search: string;
  onSearchChange: (v: string) => void;
  filterCount: number;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  canEdit: boolean;
  onCopyLastWeek: () => void;
}) {
  const box = "rounded-md border border-gray-200 text-sm hover:border-gray-300";
  // Active sites, plus the filtered one if it went inactive.
  const siteOptions = sites.filter((s) => s.active || s.id === siteId).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={onPrev} aria-label="Previous week" className={`${box} p-1.5 text-gray-600`}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button type="button" onClick={onToday} className={`${box} px-3 py-1.5 text-gray-600`}>
          Today
        </button>
        <button type="button" onClick={onNext} aria-label="Next week" className={`${box} p-1.5 text-gray-600`}>
          <ChevronRight className="h-4 w-4" />
        </button>
        <span className="whitespace-nowrap px-1 text-sm font-medium text-gray-950">{weekLabel}</span>
      </div>

      <div className="flex shrink-0 rounded-md border border-gray-200 p-0.5">
        <button type="button" className="rounded bg-accent px-3 py-1 text-sm font-medium text-white">
          Week
        </button>
        <button
          type="button"
          disabled
          title="Day view is coming next"
          className="cursor-not-allowed rounded px-3 py-1 text-sm font-medium text-gray-400"
        >
          Day
        </button>
      </div>

      <select
        value={siteId ?? ""}
        onChange={(e) => onSiteChange(e.target.value || null)}
        aria-label="Job site"
        className="w-48 shrink-0 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-950 focus:border-accent focus:outline-none"
      >
        <option value="">All job sites</option>
        {siteOptions.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>

      <label className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-md border border-gray-200 px-2.5 py-1.5 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent xl:max-w-xs">
        <Search className="h-4 w-4 shrink-0 text-gray-400" />
        <input
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search employee or role"
          aria-label="Search employee or role"
          className="w-full bg-transparent text-sm text-gray-950 outline-none"
        />
      </label>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleFilters}
          aria-expanded={filtersOpen}
          className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm ${
            filtersOpen || filterCount > 0 ? "border-accent text-accent" : "border-gray-200 text-gray-600 hover:border-gray-300"
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Filters{filterCount > 0 ? ` (${filterCount})` : ""}
        </button>
        <ScheduleMoreMenu canEdit={canEdit} onCopyLastWeek={onCopyLastWeek} />
      </div>
    </div>
  );
}
