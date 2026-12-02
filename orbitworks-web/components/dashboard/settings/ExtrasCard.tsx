"use client";

import { Toggle } from "@/components/dashboard/settings/Toggle";

// Settings > General > Extras: optional add-ons, each off unless the company
// turns it on. Add a new one as another row below (wrapper div id = its
// lib/settingsSearchIndex.ts entry id), with its state in useSettingsPage.
export function ExtrasCard({
  holidayUiEnabled,
  onHolidayUiEnabledChange,
}: {
  holidayUiEnabled: boolean;
  onHolidayUiEnabledChange: (value: boolean) => void;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6">
      <h2 className="text-base font-semibold text-gray-950">Extras</h2>
      <p className="mt-1 text-xs text-gray-600">Optional add-ons. Each one is off until you turn it on.</p>
      <div className="mt-2 divide-y divide-gray-100">
        <div id="holiday-ui" className="py-1">
          <Toggle
            label="Holiday UI"
            description="Small seasonal decorations on the dashboard for everyone in your company."
            checked={holidayUiEnabled}
            onChange={onHolidayUiEnabledChange}
          />
        </div>
      </div>
    </div>
  );
}
