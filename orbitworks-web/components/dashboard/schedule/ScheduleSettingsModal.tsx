"use client";

import { useState } from "react";
import { SchedulingFields } from "@/components/dashboard/settings/SchedulingFields";
import { useSaveScheduleSettings } from "@/lib/hooks/useSaveScheduleSettings";
import { toastIfPermissionDenied } from "@/lib/permissionErrors";
import type { SchedulingValues } from "@/lib/schedulingSettings";

// Schedule "..." > Schedule settings (Scheduling permission only). Only
// what was changed here is written.
export function ScheduleSettingsModal({
  values,
  canEditShared,
  onClose,
}: {
  values: SchedulingValues;
  canEditShared: boolean; // Settings permission: Late after + Overtime after
  onClose: () => void;
}) {
  const [original] = useState(values); // what it opened with
  const [current, setCurrent] = useState(values);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = useSaveScheduleSettings();

  async function handleSave() {
    setBusy(true);
    setError("");
    try {
      const invalid = await save(current, original, canEditShared);
      if (invalid) setError(invalid);
      else onClose();
    } catch (err) {
      console.error("Couldn't save the schedule settings:", err);
      if (toastIfPermissionDenied(err, { action: "change schedule settings", permission: "scheduling" })) return;
      setError("Couldn't save the settings. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const btn = "rounded-lg px-5 py-2.5 text-sm font-medium disabled:opacity-60";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-settings-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-gray-200 bg-white p-6 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <h2 id="schedule-settings-title" className="text-xl font-semibold text-gray-950">
            Schedule settings
          </h2>
          <button onClick={onClose} disabled={busy} className="text-sm text-gray-600 hover:text-gray-950" aria-label="Close">
            Close
          </button>
        </div>
        <p className="mb-5 mt-1 text-xs text-gray-600">Applies to the whole company.</p>

        <SchedulingFields
          values={current}
          onChange={(patch) => setCurrent((v) => ({ ...v, ...patch }))}
          canEditShared={canEditShared}
        />

        {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
        <div className="mt-5 flex gap-3">
          <button onClick={onClose} disabled={busy} className={`${btn} border border-gray-200 text-gray-950 hover:border-gray-300`}>
            Cancel
          </button>
          <button onClick={handleSave} disabled={busy} className={`${btn} bg-accent text-white transition-colors hover:bg-accent-hover`}>
            {busy ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
