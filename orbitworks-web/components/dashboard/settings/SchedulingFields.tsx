"use client";

import { ThresholdField } from "@/components/dashboard/settings/ThresholdField";
import {
  LATE_OVER_NO_CLOCK_IN_NOTE,
  SCHEDULING_RANGES,
  SHARED_FIELDS_NOTE,
  lateOverNoClockIn,
  type SchedulingValues,
} from "@/lib/schedulingSettings";
import { formatMinutes } from "@/lib/scheduling";

const OPENS_AT = SCHEDULING_RANGES.dayViewOpensAtMin;
const OPENS_AT_OPTIONS = Array.from({ length: OPENS_AT.max / OPENS_AT.step + 1 }, (_, i) => i * OPENS_AT.step);

// The six Scheduling values: the Schedule gear modal and Settings >
// Scheduling show the same fields (`cards` = the Settings page's cards).
export function SchedulingFields({
  values,
  onChange,
  canEditShared = true,
  cards = false,
}: {
  values: SchedulingValues;
  onChange: (patch: Partial<SchedulingValues>) => void;
  canEditShared?: boolean; // Late after / Overtime after need Settings
  cards?: boolean;
}) {
  const section = cards ? "rounded-xl border border-gray-200 bg-white p-6" : "";
  const heading = cards ? "text-base font-semibold text-gray-950" : "text-sm font-semibold text-gray-950";
  const hint = "-mt-2 pb-3.5 text-xs text-gray-600";
  const needsSettings = canEditShared ? null : <p className={hint}>Needs Settings permission</p>;

  return (
    <div className={`flex flex-col ${cards ? "gap-6" : "gap-2"}`}>
      <div className={section}>
        <h2 className={heading}>Status colors</h2>
        <div id="scheduling-late-after" className="pt-3.5">
          <ThresholdField
            label="Late after:"
            suffix="min after the start"
            value={values.lateAfterMin}
            onChange={(v) => onChange({ lateAfterMin: v })}
            disabled={!canEditShared}
          />
          {needsSettings}
        </div>
        <div id="scheduling-no-clock-in-after">
          <ThresholdField
            label="No clock-in after:"
            suffix="min after the start"
            value={values.noClockInAfterMin}
            onChange={(v) => onChange({ noClockInAfterMin: v })}
          />
        </div>
        {lateOverNoClockIn(values) && <p className={hint}>{LATE_OVER_NO_CLOCK_IN_NOTE}</p>}
        <div id="scheduling-early-after">
          <ThresholdField
            label="Early after:"
            suffix="min before the start"
            value={values.earlyClockInAfterMin}
            onChange={(v) => onChange({ earlyClockInAfterMin: v })}
          />
        </div>
        <div id="scheduling-early-clock-out-after">
          <ThresholdField
            label="Early clock-out after:"
            suffix="min before the end"
            value={values.earlyClockOutAfterMin}
            onChange={(v) => onChange({ earlyClockOutAfterMin: v })}
          />
        </div>
        <div id="scheduling-left-late-after">
          <ThresholdField
            label="Left late after:"
            suffix="min after the end"
            value={values.leftLateAfterMin}
            onChange={(v) => onChange({ leftLateAfterMin: v })}
          />
        </div>
      </div>

      <div className={section}>
        <h2 className={heading}>Warnings</h2>
        <div id="scheduling-overtime-after" className="pt-3.5">
          <ThresholdField
            label="Overtime after:"
            suffix="hrs/week"
            value={values.overtimeAfterHours}
            onChange={(v) => onChange({ overtimeAfterHours: v })}
            disabled={!canEditShared}
          />
          {needsSettings}
        </div>
        <div id="scheduling-min-rest">
          <ThresholdField
            label="Min rest between shifts:"
            suffix="hrs (different days, 0 = off)"
            value={values.minRestHours}
            onChange={(v) => onChange({ minRestHours: v })}
          />
        </div>
        <div id="scheduling-max-day">
          <ThresholdField
            label="Max hours in a day:"
            suffix="hrs"
            value={values.maxDayHours}
            onChange={(v) => onChange({ maxDayHours: v })}
          />
        </div>
      </div>

      <div className={section}>
        <h2 className={heading}>Day view</h2>
        <div id="scheduling-day-view-opens" className="flex items-center gap-2 py-3.5">
          <label htmlFor="dayViewOpensAt" className="text-xs text-gray-600">
            Day view opens at:
          </label>
          <select
            id="dayViewOpensAt"
            value={values.dayViewOpensAtMin}
            onChange={(e) => onChange({ dayViewOpensAtMin: Number(e.target.value) })}
            className="rounded-md border border-gray-200 px-2 py-1 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
          >
            {OPENS_AT_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {formatMinutes(m)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="text-xs text-gray-600">{SHARED_FIELDS_NOTE}</p>
    </div>
  );
}
