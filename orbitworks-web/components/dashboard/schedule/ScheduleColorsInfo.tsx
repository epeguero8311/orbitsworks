"use client";

import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { formatDurationMin } from "@/lib/durationText";
import { STATUS_CHIP, WORKED_CHIP } from "./shiftColors";

// Toolbar "Colors" info icon: a small popover with the status legend (no
// legend row - plan). Same open/close behavior as the "..." menu.
export function ScheduleColorsInfo({
  graceMin,
  noClockInMin,
  earlyOutMin,
  earlyInMin,
  leftLateMin,
}: {
  graceMin: number;
  noClockInMin: number;
  earlyOutMin: number;
  earlyInMin: number;
  leftLateMin: number;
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

  const rows: { cls: string; label: string; hint: string }[] = [
    { cls: STATUS_CHIP.scheduled, label: "Scheduled", hint: "Not started yet" },
    { cls: STATUS_CHIP.working, label: "Working now", hint: "Clocked in" },
    { cls: STATUS_CHIP.done, label: "Done", hint: "Worked and clocked out" },
    { cls: STATUS_CHIP.earlyIn, label: "Early clock-in", hint: `Clocked in ${formatDurationMin(earlyInMin)}+ before the start` },
    { cls: STATUS_CHIP.late, label: "Late", hint: `Clocked in over ${formatDurationMin(graceMin)} after the start` },
    { cls: STATUS_CHIP.leftLate, label: "Left late", hint: `Clocked out ${formatDurationMin(leftLateMin)}+ after the end` },
    { cls: STATUS_CHIP.noClockIn, label: "No clock-in", hint: `None ${formatDurationMin(noClockInMin)} after the start` },
    { cls: STATUS_CHIP.notCompleted, label: "Not completed", hint: `Clocked out over ${formatDurationMin(earlyOutMin)} before the end` },
    { cls: WORKED_CHIP, label: "Worked, no shift", hint: "A clock-in that matches no shift" },
    { cls: STATUS_CHIP.deleted, label: "Deleted", hint: "Shift was removed" },
  ];

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:border-gray-300"
      >
        <Info className="h-3.5 w-3.5" />
        Colors
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-72 rounded-lg border border-gray-200 bg-white p-3 shadow-lg">
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.label} className="flex items-center gap-2.5">
                <span className={`h-4 w-6 shrink-0 rounded border ${r.cls}`} />
                <span className="text-sm text-gray-950">{r.label}</span>
                <span className="ml-auto text-right text-xs text-gray-500">{r.hint}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-gray-100 pt-2 text-xs text-gray-500">
            Solid = good, striped = needs a look. Late or Early with a pulsing dot = still working. When a shift has two,
            the color goes Not completed, then Left late, then Late, then Early - the card lists every one with its
            minutes. A punch matches that day&apos;s shift however early, up to its end. Deleted shifts stay on the
            grid but don&apos;t count in hours or Issues.
          </p>
        </div>
      )}
    </div>
  );
}
