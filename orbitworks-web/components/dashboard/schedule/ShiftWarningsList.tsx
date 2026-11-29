"use client";

import type { ShiftWarning } from "@/lib/scheduling";

// Scheduling V1: the live warnings in the shift modal. Warn, never block -
// the save button turns into "Save anyway" while any are shown.
export function ShiftWarningsList({ warnings, checking }: { warnings: ShiftWarning[]; checking: boolean }) {
  if (checking) return <p className="text-xs text-gray-600">Checking this employee&apos;s other shifts...</p>;
  if (warnings.length === 0) return null;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
      <ul className="space-y-1">
        {warnings.map((w) => (
          <li key={`${w.kind}|${w.day ?? ""}`} className="text-xs text-amber-700">
            {w.text}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-amber-700">Warnings only - you can still save.</p>
    </div>
  );
}
