// Scheduling V1 Step 7 (docs/scheduling-v1-plan.md): the Schedule settings.
// Pure (no React, no Firebase), so tests run it under plain Node.
//
// The new values live in one map on the company doc,
// `schedulingSettings`. The other two in the same UI are EXISTING fields:
// Late after = attendanceRules.gracePeriodMinutes, Overtime after =
// weeklyOvertimeThreshold (never copied).

export type SchedulingSettings = {
  noClockInAfterMin: number; // a shift with no clock-in turns red
  earlyClockOutAfterMin: number; // clocked out more than this before the end = Not completed (12/02)
  earlyClockInAfterMin: number; // clocked in this many min or more before the start = Early clock-in
  leftLateAfterMin: number; // real last clock-out this many min or more after the end = Left late
  dayViewOpensAtMin: number; // minutes from midnight
  minRestHours: number; // between shifts on DIFFERENT days; 0 = off
  maxDayHours: number; // scheduled hours in one day
};

// The only place the defaults live: a missing or bad value falls back here.
export const DEFAULT_SCHEDULING_SETTINGS: SchedulingSettings = {
  noClockInAfterMin: 15,
  earlyClockOutAfterMin: 15,
  earlyClockInAfterMin: 5,
  leftLateAfterMin: 15,
  dayViewOpensAtMin: 8 * 60,
  minRestHours: 8,
  maxDayHours: 12,
};

export type SchedulingSettingKey = keyof SchedulingSettings;
export const SCHEDULING_SETTING_KEYS = Object.keys(DEFAULT_SCHEDULING_SETTINGS) as SchedulingSettingKey[];

// Whole numbers only. firestore.rules validCompanySchedulingSettings mirrors
// this by hand.
export const SCHEDULING_RANGES: Record<SchedulingSettingKey, { min: number; max: number; step: number }> = {
  noClockInAfterMin: { min: 1, max: 240, step: 1 },
  earlyClockOutAfterMin: { min: 0, max: 240, step: 1 },
  earlyClockInAfterMin: { min: 1, max: 240, step: 1 },
  leftLateAfterMin: { min: 1, max: 240, step: 1 },
  dayViewOpensAtMin: { min: 0, max: 1410, step: 30 },
  minRestHours: { min: 0, max: 24, step: 1 },
  maxDayHours: { min: 1, max: 24, step: 1 },
};

// Late after's range when it is changed (an older saved value is left alone).
export const LATE_AFTER_MAX_MIN = 240;

function isValidValue(key: SchedulingSettingKey, v: unknown): v is number {
  const r = SCHEDULING_RANGES[key];
  return typeof v === "number" && Number.isInteger(v) && v >= r.min && v <= r.max && v % r.step === 0;
}

// Raw company doc map -> settings, field by field (a bad field never takes
// the good ones down).
export function resolveSchedulingSettings(raw: unknown): SchedulingSettings {
  const out = { ...DEFAULT_SCHEDULING_SETTINGS };
  if (!raw || typeof raw !== "object") return out;
  for (const k of SCHEDULING_SETTING_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (isValidValue(k, v)) out[k] = v;
  }
  return out;
}

// The six values both screens show (Schedule "..." > Schedule settings and
// Settings > Scheduling).
export type SchedulingValues = SchedulingSettings & {
  lateAfterMin: number; // attendanceRules.gracePeriodMinutes
  overtimeAfterHours: number; // weeklyOvertimeThreshold
};

export const LATE_OVER_NO_CLOCK_IN_NOTE =
  "Late after is longer than No clock-in after, so a late shift shows red before it can show yellow.";
export const SHARED_FIELDS_NOTE = "Late after and Overtime after are also used by Reports, alerts and overtime.";

export function lateOverNoClockIn(v: Pick<SchedulingValues, "lateAfterMin" | "noClockInAfterMin">): boolean {
  return v.lateAfterMin > v.noClockInAfterMin;
}

// Firestore update for the new fields: only the changed ones, dotted paths,
// so saving one never touches the others. Used by both screens.
export function schedulingPatch(current: SchedulingSettings, original: SchedulingSettings): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of SCHEDULING_SETTING_KEYS) {
    if (current[k] !== original[k]) out[`schedulingSettings.${k}`] = current[k];
  }
  return out;
}

// The gear's update: the above plus the two existing fields when changed
// (dotted path: the rest of attendanceRules is never replaced). Those two
// need the Settings permission.
export function gearPatch(
  current: SchedulingValues,
  original: SchedulingValues,
  canEditShared: boolean
): Record<string, number> {
  const out = schedulingPatch(current, original);
  if (!canEditShared) return out;
  if (current.lateAfterMin !== original.lateAfterMin) out["attendanceRules.gracePeriodMinutes"] = current.lateAfterMin;
  if (current.overtimeAfterHours !== original.overtimeAfterHours) out.weeklyOvertimeThreshold = current.overtimeAfterHours;
  return out;
}
