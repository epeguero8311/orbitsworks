"use client";

import { Plus, TriangleAlert } from "lucide-react";

// "Schedule" title like the other pages; Issues (count badge, filled in
// Step 5) + Add shift (Scheduling permission only).
export function ScheduleHeader({
  issueCount,
  canEdit,
  onIssues,
  onAdd,
}: {
  issueCount: number;
  canEdit: boolean;
  onIssues: () => void;
  onAdd: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-gray-950">Schedule</h1>
        <p className="mt-1 text-sm text-gray-600">Plan who works where and when.</p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onIssues}
          className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-950 hover:border-gray-300"
        >
          <TriangleAlert className="h-4 w-4 text-gray-600" />
          Issues
          {issueCount > 0 && (
            <span className="rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white">{issueCount}</span>
          )}
        </button>
        {canEdit && (
          <button
            type="button"
            onClick={onAdd}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-4 w-4" />
            Add shift
          </button>
        )}
      </div>
    </div>
  );
}
