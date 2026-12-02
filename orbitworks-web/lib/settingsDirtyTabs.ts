// Settings page: which tabs have unsaved edits. Pure (type-only imports plus
// lib/schedulingSettings), so test/schedulingSettings.test.mjs runs it under
// plain Node. Moved out of lib/hooks/useSettingsPage.ts in Scheduling V1 Step 7.
import type {
  AttendanceRules,
  Alerts,
  AppSettings,
  FaceVerificationSettings,
  AutoClockOutSettings,
  OvertimeFields,
} from "@/lib/hooks/useCompanySettings";
import type { SettingsTabId } from "@/lib/hooks/useSettingsTabs";
import type { ExportSettings } from "@/lib/types";
import { schedulingPatch, type SchedulingSettings } from "@/lib/schedulingSettings";

// The subset of useSettingsPage's state that the Save button actually
// persists and that the tabbed Settings UI needs to diff against, to know
// which tabs have unsaved edits. Captured once right after load (and again
// right after a successful save) - see originalSnapshotRef below.
export type SettingsSnapshot = {
  companyName: string;
  businessOpen: string;
  businessClose: string;
  otThreshold: string;
  otMultiplier: string;
  overtime: OvertimeFields;
  // Tips (Task 3): Export Settings toggle, top-level company field.
  tipsEnabled: boolean;
  attendanceRules: AttendanceRules;
  alerts: Alerts;
  appSettings: AppSettings;
  exportSettings: ExportSettings;
  faceVerification: FaceVerificationSettings;
  autoClockOut: AutoClockOutSettings;
  // Scheduling V1 Step 7: the new map only (Late after / Overtime after are
  // attendanceRules.gracePeriodMinutes / otThreshold above).
  schedulingSettings: SchedulingSettings;
  // Holiday UI: General > Extras toggle (top-level company field).
  holidayUiEnabled: boolean;
};

// Field-to-tab mapping for the dirty dot on each tab (SettingsTabBar.tsx).
// attendanceRules and exportSettings are each a single saved object whose
// individual fields are split across two tabs (gracePeriodMinutes lives on
// General, requireOverrideReason on Mobile App; the rounding fields are
// Export Settings, the break/shift fields are Automations) - diffed at the
// field level for that reason, not the object level. alerts/appSettings
// are flat objects of booleans/numbers, safe to diff with JSON.stringify.
export function computeDirtyTabs(
  current: SettingsSnapshot,
  original: SettingsSnapshot | null,
  hasLogoChange: boolean
): Set<SettingsTabId> {
  const dirty = new Set<SettingsTabId>();
  if (!original) return dirty;

  if (
    current.companyName !== original.companyName ||
    hasLogoChange ||
    current.businessOpen !== original.businessOpen ||
    current.businessClose !== original.businessClose ||
    current.attendanceRules.gracePeriodMinutes !== original.attendanceRules.gracePeriodMinutes ||
    current.holidayUiEnabled !== original.holidayUiEnabled
  ) {
    dirty.add("general");
  }

  // Overtime (Task 1): the weekly threshold + multiplier inputs moved from
  // Alerts to Export Settings, so they dirty this tab now.
  if (
    current.exportSettings.roundDailyMinutes !== original.exportSettings.roundDailyMinutes ||
    current.exportSettings.roundTotalMinutes !== original.exportSettings.roundTotalMinutes ||
    current.otThreshold !== original.otThreshold ||
    current.otMultiplier !== original.otMultiplier ||
    JSON.stringify(current.overtime) !== JSON.stringify(original.overtime) ||
    current.tipsEnabled !== original.tipsEnabled
  ) {
    dirty.add("export");
  }

  if (
    current.exportSettings.automaticBreakMinutes !== original.exportSettings.automaticBreakMinutes ||
    current.exportSettings.minimumShiftHours !== original.exportSettings.minimumShiftHours ||
    current.autoClockOut.enabled !== original.autoClockOut.enabled ||
    current.autoClockOut.maxWorkedHours !== original.autoClockOut.maxWorkedHours
  ) {
    dirty.add("automations");
  }

  if (
    JSON.stringify(current.alerts) !== JSON.stringify(original.alerts) ||
    current.faceVerification.alertsEnabled !== original.faceVerification.alertsEnabled
  ) {
    dirty.add("alerts");
  }

  if (
    JSON.stringify(current.appSettings) !== JSON.stringify(original.appSettings) ||
    current.attendanceRules.requireOverrideReason !== original.attendanceRules.requireOverrideReason
  ) {
    dirty.add("mobile");
  }

  // Late after / Overtime after also show on the Scheduling tab, so an edit
  // lights both tabs' dots.
  if (
    Object.keys(schedulingPatch(current.schedulingSettings, original.schedulingSettings)).length > 0 ||
    current.attendanceRules.gracePeriodMinutes !== original.attendanceRules.gracePeriodMinutes ||
    current.otThreshold !== original.otThreshold
  ) {
    dirty.add("scheduling");
  }

  return dirty;
}
