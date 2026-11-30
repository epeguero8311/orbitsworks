"use client";

import { X } from "lucide-react";

// Side panel for this week's issues. Step 5 fills it (double-booked, short
// rest, late, no clock-in, overtime, ...); Step 3 only opens and closes.
export function IssuesPanel({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/10" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Schedule issues"
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 right-0 flex w-full max-w-sm flex-col border-l border-gray-200 bg-white shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <h2 className="text-base font-semibold text-gray-950">Issues this week</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-gray-600 hover:bg-gray-100 hover:text-gray-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="px-5 py-6 text-sm text-gray-600">
          Issues (double-booked, short rest, late, no clock-in, overtime) are coming in the next update.
        </p>
      </aside>
    </div>
  );
}
