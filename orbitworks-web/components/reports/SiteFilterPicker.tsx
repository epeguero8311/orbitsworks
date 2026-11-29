"use client";

import { useEffect, useRef, useState } from "react";
import { singleSiteLabel, type ReportSiteOption } from "@/lib/reportSiteFilter";

// Task 8: the Reports job site picker (next to End date). Only the admin's
// own options are ever listed (lib/reportSiteFilter.ts reportSiteOptions);
// the server re-checks a restricted admin's picks against their access.
// selected: null = every option checked (the default). Each change re-runs
// the report straight away (A1). One option = a plain "Site: A" label.
export default function SiteFilterPicker({
  options,
  selected,
  onChange,
}: {
  options: ReportSiteOption[];
  selected: string[] | null;
  onChange: (next: string[] | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (options.length === 0) return null;
  const single = singleSiteLabel(options);
  if (single) {
    return (
      <div>
        <span className="mb-1.5 block text-sm font-medium text-gray-950">Job site</span>
        <p className="py-2 text-sm text-gray-950">{single}</p>
      </div>
    );
  }

  const checked = new Set(selected ?? options.map((o) => o.value));
  const picked = options.filter((o) => checked.has(o.value));
  const summary =
    picked.length === options.length
      ? `All sites (${options.length})`
      : picked.length === 1
        ? picked[0].label
        : `${picked.length} of ${options.length} sites`;

  function toggle(value: string) {
    const next = new Set(checked);
    if (next.has(value)) {
      // Never zero sites: the last checked one stays.
      if (next.size === 1) return;
      next.delete(value);
    } else {
      next.add(value);
    }
    onChange(next.size === options.length ? null : options.filter((o) => next.has(o.value)).map((o) => o.value));
  }

  return (
    <div ref={boxRef} className="relative">
      <span id="reportSitesLabel" className="mb-1.5 block text-sm font-medium text-gray-950">
        Job sites
      </span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby="reportSitesLabel"
        onClick={() => setOpen((v) => !v)}
        className="flex min-w-[11rem] items-center justify-between gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-left text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
      >
        <span className="truncate">{summary}</span>
        <span aria-hidden className="text-gray-500">▾</span>
      </button>
      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="absolute left-0 z-20 mt-1 max-h-72 w-64 overflow-y-auto rounded-md border border-gray-200 bg-white py-1 shadow-lg"
        >
          <button
            type="button"
            disabled={picked.length === options.length}
            onClick={() => onChange(null)}
            className="block w-full px-3 py-1.5 text-left text-xs font-medium text-accent hover:bg-gray-50 disabled:text-gray-400 disabled:hover:bg-white"
          >
            Select all
          </button>
          {options.map((o) => (
            <label
              key={o.value}
              className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-gray-950 hover:bg-gray-50"
            >
              <input
                type="checkbox"
                checked={checked.has(o.value)}
                onChange={() => toggle(o.value)}
                className="h-4 w-4 accent-accent"
              />
              <span className="truncate">{o.label}</span>
              {o.inactive && <span className="ml-auto shrink-0 text-xs text-gray-500">Inactive</span>}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
