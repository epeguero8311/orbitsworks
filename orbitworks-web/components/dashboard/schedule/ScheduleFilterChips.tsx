"use client";

import { X } from "lucide-react";

// swatch: a status filter's legend color (12/02).
export type FilterChip = { key: string; label: string; onRemove: () => void; swatch?: string };

// Active filters as small removable chips under the toolbar - one per
// picked value - plus "Clear all".
export function ScheduleFilterChips({ chips, onClearAll }: { chips: FilterChip[]; onClearAll?: () => void }) {
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex items-center gap-1 rounded-full bg-gray-100 py-0.5 pl-2.5 pr-1 text-xs font-medium text-gray-700"
        >
          {c.swatch && <span className={`h-3 w-4 shrink-0 rounded-sm border ${c.swatch}`} />}
          {c.label}
          <button
            type="button"
            onClick={c.onRemove}
            aria-label={`Remove filter: ${c.label}`}
            className="rounded-full p-0.5 text-gray-500 hover:bg-gray-200 hover:text-gray-950"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      {onClearAll && (
        <button type="button" onClick={onClearAll} className="text-xs font-medium text-gray-600 hover:text-gray-950">
          Clear all
        </button>
      )}
    </div>
  );
}
