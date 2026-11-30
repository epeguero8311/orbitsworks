"use client";

import { X } from "lucide-react";

// One-line dismissible note under the toolbar (Copy last week result).
export function ScheduleNotice({ text, tone, onClose }: { text: string; tone: "info" | "error"; onClose: () => void }) {
  return (
    <div
      role="status"
      className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2 text-sm ${
        tone === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-gray-200 bg-white text-gray-950"
      }`}
    >
      <span>{text}</span>
      <button type="button" onClick={onClose} aria-label="Dismiss" className="rounded p-0.5 opacity-70 hover:opacity-100">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
