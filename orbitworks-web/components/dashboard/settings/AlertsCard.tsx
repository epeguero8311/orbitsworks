"use client";

import Link from "next/link";
import type { Dispatch, SetStateAction } from "react";
import type { Alerts, FaceVerificationSettings } from "@/lib/hooks/useCompanySettings";
import { Toggle } from "@/components/dashboard/settings/Toggle";
import { ThresholdField } from "@/components/dashboard/settings/ThresholdField";
import { ProBadgeLink } from "@/components/dashboard/sites/GeofenceFields";

export function AlertsCard({
  alerts,
  setAlerts,
  otThreshold,
  isPro,
  faceVerification,
  onFaceVerificationChange,
}: {
  alerts: Alerts;
  setAlerts: Dispatch<SetStateAction<Alerts>>;
  // Read-only here - the input moved to Export Settings > Overtime
  // (Task 1). The warning still fires off it even with Overtime off.
  otThreshold: string;
  isPro: boolean;
  faceVerification: FaceVerificationSettings;
  onFaceVerificationChange: (value: FaceVerificationSettings) => void;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6">
      <h2 className="text-base font-semibold text-gray-950">Alerts</h2>
      <p className="mt-1 text-sm text-gray-600">
        Choose which alerts you want to see on the Overview dashboard.
      </p>
      <div className="mt-2 divide-y divide-gray-100">
        <div id="late-clockin-alert" className="py-1">
          <Toggle
            label="Late clock-in alert"
            checked={alerts.lateClockInAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, lateClockInAlert: v }))}
          />
        </div>

        <div id="early-clockout-alert" className="py-1">
          <Toggle
            label="Early clock-out alert"
            checked={alerts.earlyClockOutAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, earlyClockOutAlert: v }))}
          />
        </div>

        <div id="shift-late-alert" className="py-1">
          <Toggle
            label="Late for a scheduled shift"
            description="Scheduled shifts only: clocked in later than Late after (Scheduling). Also sent to the supervisor app. Replaces the late clock-in alert for that punch."
            checked={alerts.shiftLateAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, shiftLateAlert: v }))}
          />
        </div>

        <div id="shift-no-show-alert" className="py-1">
          <Toggle
            label="No-show for a scheduled shift"
            description="Scheduled shifts only: no clock-in by No clock-in after (Scheduling). Also sent to the supervisor app."
            checked={alerts.shiftNoShowAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, shiftNoShowAlert: v }))}
          />
        </div>

        <div id="shift-left-early-alert" className="py-1">
          <Toggle
            label="Left a scheduled shift early"
            description="Scheduled shifts only: clocked out before the shift's end. Also sent to the supervisor app. Replaces the early clock-out alert for that punch."
            checked={alerts.shiftLeftEarlyAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, shiftLeftEarlyAlert: v }))}
          />
          <ThresholdField
            label="Alert when more than:"
            suffix="minutes before the end"
            value={alerts.shiftLeftEarlyMinutes}
            onChange={(v) => setAlerts((prev) => ({ ...prev, shiftLeftEarlyMinutes: v }))}
          />
        </div>

        <div id="shift-early-clockin-alert" className="py-1">
          <Toggle
            label="Early clock-in for a scheduled shift"
            description="Scheduled shifts only: clocked in Early after (Scheduling) or more before the start. Overview and Approve Hours only - not sent to the app."
            checked={alerts.shiftEarlyClockInAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, shiftEarlyClockInAlert: v }))}
          />
        </div>

        <div id="shift-left-late-alert" className="py-1">
          <Toggle
            label="Left a scheduled shift late"
            description="Scheduled shifts only: clocked out Left late after (Scheduling) or more past the end. Auto clock-outs never count. Overview and Approve Hours only - not sent to the app."
            checked={alerts.shiftLeftLateAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, shiftLeftLateAlert: v }))}
          />
        </div>

        <div id="max-hours-warning" className="py-1">
          <Toggle
            label="Max hours warning"
            description="With Overtime on (Export Settings), counts all of the day's shifts together."
            checked={alerts.maxHoursWarning}
            onChange={(v) => setAlerts((prev) => ({ ...prev, maxHoursWarning: v }))}
          />
          <ThresholdField
            label="Warning at:"
            suffix="hours"
            value={alerts.maxHoursThreshold}
            onChange={(v) => setAlerts((prev) => ({ ...prev, maxHoursThreshold: v }))}
          />
        </div>

        <div id="overtime-warning" className="py-1">
          <Toggle
            label="Overtime warning"
            description={`Fires at ${otThreshold || "40"} hours/week. Change it in Export Settings > Overtime.`}
            checked={alerts.overtimeWarning}
            onChange={(v) => setAlerts((prev) => ({ ...prev, overtimeWarning: v }))}
          />
        </div>

        <div id="missed-clockout-alert" className="py-1">
          <Toggle
            label="Missed clock out alert"
            checked={alerts.missedClockOutAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, missedClockOutAlert: v }))}
          />
          <ThresholdField
            label="Alert after:"
            suffix="minutes"
            value={alerts.missedClockOutMinutes}
            onChange={(v) => setAlerts((prev) => ({ ...prev, missedClockOutMinutes: v }))}
          />
        </div>

        <div id="max-break-warning" className="py-1">
          <Toggle
            label="Max break time warning"
            checked={alerts.maxBreakWarning}
            onChange={(v) => setAlerts((prev) => ({ ...prev, maxBreakWarning: v }))}
          />
          <ThresholdField
            label="Warning after:"
            suffix="minutes"
            value={alerts.maxBreakMinutes}
            onChange={(v) => setAlerts((prev) => ({ ...prev, maxBreakMinutes: v }))}
          />
        </div>

        <div id="outside-geofence-alert" className="py-1">
          <Toggle
            label="Clocked in outside geofence"
            checked={alerts.clockedInOutsideGeofence}
            onChange={(v) => setAlerts((prev) => ({ ...prev, clockedInOutsideGeofence: v }))}
          />
        </div>

        <div id="left-job-site-alert" className="py-1">
          <Toggle
            label="Left the job site"
            description="Employee App: an employee who clocked in on their phone left a geofenced job site for 2+ minutes. Shows in Overview, the supervisor app and Timesheet Approvals. Never clocks anyone out."
            checked={alerts.leftJobSiteAlert}
            onChange={(v) => setAlerts((prev) => ({ ...prev, leftJobSiteAlert: v }))}
            disabled={!isPro}
            badge={!isPro && <ProBadgeLink />}
          />
        </div>

        <div id="site-mismatch-alert" className="py-1">
          <Toggle
            label="Clocked in at unassigned site"
            checked={alerts.siteMismatchWarning}
            onChange={(v) => setAlerts((prev) => ({ ...prev, siteMismatchWarning: v }))}
          />
        </div>

        <div id="face-recognition-alerts" className="py-1">
          <Toggle
            label="Face recognition alerts"
            description="Checks always run on every clock-in for Pro - this only controls whether mismatch and no-face alerts fire. Badges in Time Tracking still show either way."
            checked={faceVerification.alertsEnabled}
            onChange={(v) => onFaceVerificationChange({ ...faceVerification, alertsEnabled: v })}
            disabled={!isPro}
            badge={!isPro && <ProBadgeLink />}
          />
          {/* Each type has its own switch under the main one (both on by
              default); off here or on the main switch = that alert, its
              push and its Timesheet Approvals warning stop. */}
          <div className="ml-6 border-l border-gray-200 pl-4">
            <Toggle
              label="Face didn't match"
              description="A face is in the clock photo but it doesn't match the employee's profile photo. The employee is never told."
              checked={alerts.faceMismatchAlert}
              onChange={(v) => setAlerts((prev) => ({ ...prev, faceMismatchAlert: v }))}
              disabled={!isPro || !faceVerification.alertsEnabled}
            />
            <Toggle
              label="No face detected"
              description="No face could be found in the clock photo. Employee App users also get a message asking for a better picture next time. The punch is always saved."
              checked={alerts.faceNoFaceAlert}
              onChange={(v) => setAlerts((prev) => ({ ...prev, faceNoFaceAlert: v }))}
              disabled={!isPro || !faceVerification.alertsEnabled}
            />
          </div>
          {isPro && (
            <p className="mt-1 pl-0 text-xs text-gray-500">
              Before enabling face checks for an employee (adding their
              profile photo), give them notice and get any consent
              required by law. Use our{" "}
              <Link
                href="/employee-notice"
                target="_blank"
                className="font-medium text-accent underline"
              >
                employee notice template
              </Link>
              .
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
