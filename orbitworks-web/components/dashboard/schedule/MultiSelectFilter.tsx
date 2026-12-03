"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

export type MultiOption = { value: string; label: string; swatch?: string };

// Schedule -> Filters: one multi-select (12/02). A button that opens a
// checkbox list; nothing checked = all. Same open/close behavior as the
// Colors popover (outside click / Escape).
export function MultiSelectFilter({
  label,
  allLabel,
  options,
  selected,
  onChange,
}: {
  label: string;
  allLabel: string; // shown when nothing is picked
  options: MultiOption[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const picked = options.filter((o) => selected.includes(o.value));
  const summary = picked.length === 0 ? allLabel : picked.length === 1 ? picked[0].label : `${picked.length} selected`;

  function toggle(v: string) {
    onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  }

  return (
    <div className="relative block w-56" ref={ref}>
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex w-full items-center justify-between gap-2 rounded-md border border-gray-200 bg-white px-2 py-1.5 text-left text-sm text-gray-950 focus:border-accent focus:outline-none"
      >
        <span className="truncate">{summary}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-gray-500" />
      </button>
      {open && (
        <div role="listbox" aria-multiselectable="true" className="absolute left-0 z-40 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
          {options.length === 0 && <p className="px-3 py-1.5 text-xs text-gray-500">Nothing to pick</p>}
          {options.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm text-gray-950 hover:bg-gray-50">
              <input
                type="checkbox"
                checked={selected.includes(o.value)}
                onChange={() => toggle(o.value)}
                className="h-4 w-4 shrink-0 rounded border-gray-300 accent-accent"
              />
              {o.swatch && <span className={`h-3.5 w-5 shrink-0 rounded border ${o.swatch}`} />}
              <span className="truncate">{o.label}</span>
            </label>
          ))}
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="mt-1 w-full border-t border-gray-100 px-3 pt-1.5 text-left text-xs font-medium text-gray-600 hover:text-gray-950"
            >
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}
