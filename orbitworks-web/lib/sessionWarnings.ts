import type { Timestamp } from "firebase/firestore";
import type { ClockEvent, SiteExit } from "@/lib/types";
import { redSiteExits } from "@/lib/siteExits";
import { syncedLatePunches, type SyncedLatePunch } from "@/lib/syncedLate";
import { captureProblems, punchProblems, replacedPunches, type FlaggedPunch, type ReplacedPunch } from "@/lib/punchFlags";
import type { Alerts, FaceVerificationSettings } from "@/lib/hooks/useCompanySettings";
import { faceWarningType, FACE_LOW_CONFIDENCE_FLOOR } from "@/lib/faceWarnings";
import { DEFAULT_SCHEDULING_SETTINGS } from "@/lib/schedulingSettings";
import { isSystemClockOut } from "@/lib/systemClockOut";

export { FACE_LOW_CONFIDENCE_FLOOR };

// Timesheet Approvals' per-session warning icon/modal (sessionReview/SessionAlerts in the Session review modal,
// ApprovalsTable) - distinct from the company-wide Overview alerts feed
// (lib/dashboardOverviewUtils.ts's AlertItem/ALERT_SEVERITY, backed by
// functions/src/alerts.ts). That feed covers currently-open shifts and
// periodic sweeps under its own three-tier urgent/warning/info severity;
// this module covers a single already-CLOSED session (has both a clock-in
// and clock-out) under a simpler two-tier red/yellow model. The two are
// deliberately not unified - see the plan this shipped under.

export type WarningSeverity = "yellow" | "red";

export type SessionWarningType =
  | "lateClockIn"
  | "earlyClockOut"
  | "maxHours"
  | "overtime"
  | "missedClockOut"
  | "maxBreak"
  | "unassignedSite"
  | "noSiteDetected"
  | "outsideGeofence"
  | "faceLowConfidence"
  | "faceMismatch"
  | "faceNoFace"
  | "supervisorOverride"
  | "autoClockOut"
  // Employee App Phase 8: left the job site during the shift (red ones
  // only - on a break, short and tracking off are gray, no warning).
  | "leftSite"
  // Phase 9 (H6 a): punches of this session that reached the server late.
  | "syncedLate"
  // B (2026-11-21, lib/punchFlags.ts): a punch whose phone clock was set
  // back, whose photo is missing, or that doesn't fit the others (red); a
  // real queued punch that replaced auto / hand-entered events (yellow).
  | "punchProblem"
  | "punchReplaced"
  // Punch capture fix (12/06): a punch recorded although the system
  // couldn't capture everything (ClockEvent.captureIssues) - "Corruption
  // Error", red, never blocks approval.
  | "captureIssue"
  // Punch capture fix: a break with no clock-in before it (its own row,
  // not approvable until the clock-in is there).
  | "breakNoClockIn"
  // Overtime (Task 1) rule 11: an approved shift's frozen OT no longer
  // matches what an edit elsewhere in the week now gives - re-approve.
  | "overtimeChanged"
  // 12/02 attendance flags from the clock-in's matched shift (shiftCheck,
  // written by functions/src/shiftJobMatch.ts). A punch is never blocked;
  // these just need to be seen here. Never block approval.
  | "shiftEarlyClockIn"
  | "shiftWrongSite"
  | "shiftLateClockIn"
  | "noShift"
  // 12/02: the clock-out's shiftCheck (the shift it ended) - out more than
  // "Early clock-out after" before the end (= Not completed on the Schedule).
  | "shiftEarlyClockOut"
  // 12/06: same check - out "Left late after" or more past the end (= Left
  // late on the Schedule). Never for a system clock-out.
  | "shiftLeftLate";

// Single source of truth for severity - evaluateSessionWarnings below reads
// this rather than hardcoding a severity per warning, so a type's color can
// never drift from this map.
export const WARNING_SEVERITY: Record<SessionWarningType, WarningSeverity> = {
  lateClockIn: "yellow",
  earlyClockOut: "yellow",
  maxHours: "yellow",
  overtime: "yellow",
  missedClockOut: "yellow",
  maxBreak: "yellow",
  unassignedSite: "yellow",
  noSiteDetected: "yellow",
  outsideGeofence: "red",
  faceLowConfidence: "yellow",
  faceMismatch: "red",
  faceNoFace: "red",
  // Not one of the settings-driven alert types - always shown today
  // regardless of settings, and already treated as the top-priority item
  // in the pre-existing modal, so it stays red here.
  supervisorOverride: "red",
  // Yellow per spec - informational, never blocks anything.
  autoClockOut: "yellow",
  // Red per D15 - a flag only, never changes the hours.
  leftSite: "red",
  // Yellow (H6 a) - the punch time is the phone's, it only arrived late.
  syncedLate: "yellow",
  punchProblem: "red",
  punchReplaced: "yellow",
  captureIssue: "red",
  breakNoClockIn: "red",
  overtimeChanged: "yellow",
  shiftEarlyClockIn: "yellow",
  shiftWrongSite: "red",
  shiftLateClockIn: "yellow",
  noShift: "yellow",
  shiftEarlyClockOut: "yellow",
  shiftLeftLate: "yellow",
};

type Direction = "in" | "out";

export type SessionWarning =
  | { type: "lateClockIn"; severity: WarningSeverity; expectedMinutes: number; actualTime: Timestamp }
  | { type: "earlyClockOut"; severity: WarningSeverity; expectedMinutes: number; actualTime: Timestamp }
  | { type: "maxHours"; severity: WarningSeverity; hours: number; thresholdHours: number; combinedDay?: boolean }
  | {
      type: "overtime";
      severity: WarningSeverity;
      weekHours: number;
      thresholdHours: number;
      // Overtime ON: this shift's OT hours (daily + weekly).
      shiftOvertimeHours?: number;
    }
  | { type: "overtimeChanged"; severity: WarningSeverity; frozenHours: number; liveHours: number }
  | { type: "shiftEarlyClockIn"; severity: WarningSeverity; inMs: number; startMs: number }
  | { type: "shiftWrongSite"; severity: WarningSeverity; shiftSiteName: string; punchSiteName: string }
  | { type: "shiftLateClockIn"; severity: WarningSeverity; inMs: number; startMs: number }
  | { type: "noShift"; severity: WarningSeverity }
  | { type: "shiftEarlyClockOut"; severity: WarningSeverity; outMs: number; endMs: number }
  | { type: "shiftLeftLate"; severity: WarningSeverity; outMs: number; endMs: number }
  | { type: "missedClockOut"; severity: WarningSeverity; note?: string; actualTime: Timestamp }
  | { type: "maxBreak"; severity: WarningSeverity; breakMinutes: number; thresholdMinutes: number }
  | { type: "unassignedSite"; severity: WarningSeverity; siteName: string; assignedSiteNames: string[] }
  | { type: "noSiteDetected"; severity: WarningSeverity }
  | { type: "outsideGeofence"; severity: WarningSeverity; direction: Direction; event: ClockEvent }
  | { type: "faceLowConfidence"; severity: WarningSeverity; direction: Direction; event: ClockEvent }
  | { type: "faceMismatch"; severity: WarningSeverity; direction: Direction; event: ClockEvent }
  | { type: "faceNoFace"; severity: WarningSeverity; direction: Direction; event: ClockEvent }
  | { type: "supervisorOverride"; severity: WarningSeverity; overrideEventId: string }
  | { type: "leftSite"; severity: WarningSeverity; exits: SiteExit[] }
  | { type: "syncedLate"; severity: WarningSeverity; punches: SyncedLatePunch[] }
  | { type: "punchProblem"; severity: WarningSeverity; punches: FlaggedPunch[] }
  | { type: "punchReplaced"; severity: WarningSeverity; punches: ReplacedPunch[] }
  | { type: "captureIssue"; severity: WarningSeverity; punches: FlaggedPunch[] }
  | { type: "breakNoClockIn"; severity: WarningSeverity }
  | {
      type: "autoClockOut";
      severity: WarningSeverity;
      capHours: number;
      clockInTime: Timestamp;
      autoOutTime: Timestamp;
      realBreakMinutes: number;
    };

function withSeverity<T extends SessionWarningType>(
  type: T,
  extra: Omit<Extract<SessionWarning, { type: T }>, "type" | "severity">
): SessionWarning {
  return { type, severity: WARNING_SEVERITY[type], ...extra } as SessionWarning;
}

function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

// Uses the browser's local time, same as every other display-only time
// computation in this file's caller (ApprovalsTable's formatTime) - there's
// no server-side timezone concern here since nothing is written back.
function minutesOfDay(ts: Timestamp): number {
  const d = ts.toDate();
  return d.getHours() * 60 + d.getMinutes();
}

function effectiveTimestamp(event: ClockEvent): Timestamp | null {
  return event.adjustedTimestamp ?? event.timestamp ?? null;
}

export interface EvaluateSessionWarningsInput {
  clockInEvent: ClockEvent;
  clockOutEvent: ClockEvent;
  hours: number; // raw shift duration (clock-in to clock-out), hours
  breakHours: number;
  // The REAL tracked break only (breakStart->breakEnd spans), before any
  // Automatic Break padding is stacked on top - unlike breakHours above,
  // which already includes that padding (see useTimesheetApprovals.ts's
  // applyAutoBreak call). This is what the new autoClockOut warning shows
  // as "break deducted", per spec - Auto Clock-Out's own worked-time math
  // never counts Automatic Break either.
  realBreakHours: number;
  // Cumulative NET worked hours (breaks excluded) for the employee's
  // calendar week, through and including this session - mirrors
  // functions/src/alerts.ts's weekly overtime sweep, which also excludes
  // break time (accumulateWorkedMs).
  weekHoursThroughSession: number;
  assignedSiteNames: string[];
  overrideEventId?: string;
  alerts: Alerts;
  businessHours: { open: string; close: string };
  gracePeriodMinutes: number;
  weeklyOvertimeThreshold: number;
  faceVerification: FaceVerificationSettings;
  // Geofencing/auto-site-detection are Pro-only features, same gate the
  // pre-existing hasGeofenceWarning/hasSiteMismatchWarning booleans used.
  isPro: boolean;
  // Employee App Phase 8: this shift's stretches (siteExits), oldest first.
  // Optional - absent = none.
  siteExits?: SiteExit[];
  // Phase 9: every event of the session (in, breaks, out) - for Synced
  // late. Optional - absent = just the clock-in and clock-out.
  sessionEvents?: ClockEvent[];
  // Overtime (Task 1) step 8 - only with the company's Overtime toggle ON
  // (lib/approvalsOvertime.ts). Absent = every warning exactly as before.
  // 12/02: the shift's site name for the Wrong job site flag. Optional -
  // absent = the site id is shown.
  siteNameOf?: (siteId: string) => string | undefined;
  // 12/02: Schedule settings "Early clock-out after" (min). Absent = 15.
  earlyClockOutAfterMin?: number;
  // 12/06: Schedule settings "Early after" / "Left late after" (min).
  // Absent = the defaults (5 / 15).
  earlyClockInAfterMin?: number;
  leftLateAfterMin?: number;
  overtimeOn?: {
    // Combined day worked hours (all of the day's shifts) - Max hours.
    dayWorkedHours: number;
    // This shift's OT hours (frozen if approved).
    shiftOvertimeHours: number;
    changed: { frozenHours: number; liveHours: number } | null;
  };
}

export function evaluateSessionWarnings(input: EvaluateSessionWarningsInput): SessionWarning[] {
  const { clockInEvent, clockOutEvent, alerts } = input;
  const warnings: SessionWarning[] = [];

  if (input.overrideEventId) {
    warnings.push(withSeverity("supervisorOverride", { overrideEventId: input.overrideEventId }));
  }

  const shiftFlags = scheduledShiftWarnings(
    clockInEvent,
    input.gracePeriodMinutes,
    input.siteNameOf,
    input.earlyClockInAfterMin ?? DEFAULT_SCHEDULING_SETTINGS.earlyClockInAfterMin
  );
  warnings.push(...shiftFlags);

  // A clock-in that matched a shift gets the shift's late flag above
  // instead of the business-hours one (never two late flags).
  if (alerts.lateClockInAlert && clockInEvent.shiftCheck?.kind !== "shift") {
    const inTs = effectiveTimestamp(clockInEvent);
    if (inTs) {
      const expectedMinutes = parseHHMM(input.businessHours.open) + input.gracePeriodMinutes;
      if (minutesOfDay(inTs) > expectedMinutes) {
        warnings.push(withSeverity("lateClockIn", { expectedMinutes, actualTime: inTs }));
      }
    }
  }

  const earlyOut = shiftEarlyClockOutWarning(clockOutEvent, input.earlyClockOutAfterMin ?? 15);
  if (earlyOut) warnings.push(earlyOut);
  const leftLate = shiftLeftLateWarning(
    clockOutEvent,
    input.leftLateAfterMin ?? DEFAULT_SCHEDULING_SETTINGS.leftLateAfterMin
  );
  if (leftLate) warnings.push(leftLate);

  // A clock-out that ended a shift is checked against the shift above, not
  // business hours (never two early clock-out flags).
  if (alerts.earlyClockOutAlert && clockOutEvent.shiftCheck?.kind !== "shift") {
    const outTs = effectiveTimestamp(clockOutEvent);
    if (outTs) {
      const expectedMinutes = parseHHMM(input.businessHours.close) - input.gracePeriodMinutes;
      if (minutesOfDay(outTs) < expectedMinutes) {
        warnings.push(withSeverity("earlyClockOut", { expectedMinutes, actualTime: outTs }));
      }
    }
  }

  const ot = input.overtimeOn;
  if (ot) {
    // Overtime ON: Max hours on the combined day total (decision 23);
    // Overtime when this shift has OT (daily or weekly, decision 22);
    // re-approve when frozen OT moved (rule 11).
    if (alerts.maxHoursWarning && ot.dayWorkedHours >= alerts.maxHoursThreshold) {
      warnings.push(
        withSeverity("maxHours", { hours: ot.dayWorkedHours, thresholdHours: alerts.maxHoursThreshold, combinedDay: true })
      );
    }
    if (alerts.overtimeWarning && ot.shiftOvertimeHours > 0) {
      warnings.push(
        withSeverity("overtime", {
          weekHours: input.weekHoursThroughSession,
          thresholdHours: input.weeklyOvertimeThreshold,
          shiftOvertimeHours: ot.shiftOvertimeHours,
        })
      );
    }
    if (ot.changed) {
      warnings.push(withSeverity("overtimeChanged", ot.changed));
    }
  }

  if (!ot && alerts.maxHoursWarning && input.hours >= alerts.maxHoursThreshold) {
    warnings.push(withSeverity("maxHours", { hours: input.hours, thresholdHours: alerts.maxHoursThreshold }));
  }

  if (!ot && alerts.overtimeWarning && input.weekHoursThroughSession >= input.weeklyOvertimeThreshold) {
    warnings.push(
      withSeverity("overtime", {
        weekHours: input.weekHoursThroughSession,
        thresholdHours: input.weeklyOvertimeThreshold,
      })
    );
  }

  // Auto Clock-Out (current feature, functions/src/autoClockOut.ts) is
  // distinguished from the legacy branch below by autoClockOutCapHours -
  // only the new sweep ever sets that field. Not gated by any Settings >
  // Alerts toggle: per spec it's "always on when auto clock-out is
  // enabled," with no separate switch.
  if (clockOutEvent.autoClockOutCapHours != null) {
    const inTs = effectiveTimestamp(clockInEvent);
    const outTs = effectiveTimestamp(clockOutEvent);
    if (inTs && outTs) {
      warnings.push(
        withSeverity("autoClockOut", {
          capHours: clockOutEvent.autoClockOutCapHours,
          clockInTime: inTs,
          autoOutTime: outTs,
          realBreakMinutes: input.realBreakHours * 60,
        })
      );
    }
  } else if (alerts.missedClockOutAlert && clockOutEvent.source === "autoClockOut") {
    // The only signal a CLOSED session carries of a missed clock-out: a
    // legacy "autoClockOut"-sourced event, written by the old nightly
    // stale-session sweep (now removed - see git history) back when a
    // company had that setting on. These never have autoClockOutCapHours
    // (the field didn't exist yet), so the branch above never touches
    // them - they keep displaying exactly as they always have. The
    // "still open" missed-clock-out case is a different, already-working
    // system (the Overview alerts feed) and can't apply to a closed row.
    const outTs = effectiveTimestamp(clockOutEvent);
    if (outTs) {
      warnings.push(withSeverity("missedClockOut", { note: clockOutEvent.note, actualTime: outTs }));
    }
  }

  if (alerts.maxBreakWarning) {
    const breakMinutes = input.breakHours * 60;
    if (breakMinutes >= alerts.maxBreakMinutes) {
      warnings.push(withSeverity("maxBreak", { breakMinutes, thresholdMinutes: alerts.maxBreakMinutes }));
    }
  }

  // Auto site detection - server already only sets siteMismatch when the
  // employee has at least one assigned site (functions/src/clockEvents.ts),
  // so "no assigned sites = no warning" is already guaranteed upstream.
  if (input.isPro && alerts.siteMismatchWarning && clockInEvent.siteMismatch === true) {
    warnings.push(
      withSeverity("unassignedSite", {
        siteName: clockInEvent.siteName,
        assignedSiteNames: input.assignedSiteNames,
      })
    );
  }

  // Not gated by a settings toggle (there's no "off" for a session with
  // literally no site on it) - same as the pre-existing
  // hasNoSiteDetectedWarning this replaces.
  if (clockInEvent.siteId == null && clockInEvent.geofenceStatus === "outside") {
    warnings.push(withSeverity("noSiteDetected", {}));
  }

  if (input.isPro && alerts.clockedInOutsideGeofence) {
    if (clockInEvent.geofenceStatus === "outside") {
      warnings.push(withSeverity("outsideGeofence", { direction: "in", event: clockInEvent }));
    }
    if (clockOutEvent.geofenceStatus === "outside") {
      warnings.push(withSeverity("outsideGeofence", { direction: "out", event: clockOutEvent }));
    }
  }

  // Phase 8 - leaving the job site (Pro, same toggle as the feed entry).
  if (input.isPro && alerts.leftJobSiteAlert !== false) {
    const red = redSiteExits(input.siteExits ?? []);
    if (red.length > 0) warnings.push(withSeverity("leftSite", { exits: red }));
  }

  // Phase 9 (H6 a) - not gated by a toggle (it's about the record itself).
  const late = syncedLatePunches(input.sessionEvents ?? [clockInEvent, clockOutEvent]);
  if (late.length > 0) warnings.push(withSeverity("syncedLate", { punches: late }));

  // B (2026-11-21) - not gated by a toggle either (about the record itself).
  const sessionEvents = input.sessionEvents ?? [clockInEvent, clockOutEvent];
  const problems = punchProblems(sessionEvents);
  if (problems.length > 0) warnings.push(withSeverity("punchProblem", { punches: problems }));
  // Punch capture fix - not gated by a toggle (about the record itself).
  const capture = captureProblems(sessionEvents);
  if (capture.length > 0) warnings.push(withSeverity("captureIssue", { punches: capture }));
  const replaced = replacedPunches(sessionEvents);
  if (replaced.length > 0) warnings.push(withSeverity("punchReplaced", { punches: replaced }));

  // Face Verification (Pro) - no isPro check needed here: faceCheck is only
  // ever written by functions/src/rekognition.ts for Pro companies, and
  // only once both a clock photo and a usable employee pfp were available
  // (see checkFaceMatch) - its mere presence already means "this check was
  // applicable and ran," so absence is the only suppression needed.
  // The main "Face recognition alerts" switch plus each type's own
  // sub-toggle (2026-11-06) - lib/faceWarnings.ts.
  const directional: [Direction, ClockEvent][] = [
    ["in", clockInEvent],
    ["out", clockOutEvent],
  ];
  for (const [direction, event] of directional) {
    const type = faceWarningType(event.faceCheck, alerts, input.faceVerification);
    if (type) warnings.push(withSeverity(type, { direction, event }));
  }

  return warnings;
}

// Punch capture fix (12/06): the warnings on an Approvals row for a break
// with no clock-in - that, plus any Corruption Error on its punches.
export function breakNoClockInWarnings(events: ClockEvent[]): SessionWarning[] {
  const warnings: SessionWarning[] = [{ type: "breakNoClockIn", severity: WARNING_SEVERITY.breakNoClockIn }];
  const capture = captureProblems(events);
  if (capture.length > 0) warnings.push({ type: "captureIssue", severity: WARNING_SEVERITY.captureIssue, punches: capture });
  return warnings;
}

// 12/02 attendance flags (Approvals only - the Schedule's Issues panel is
// for scheduling problems). From the clock-in's shiftCheck:
// - matched a shift, punched at another site -> Wrong job site (instead
//   of early; a punch with no site is not "another site")
// - matched, same site (or the shift has none), in before the start by
//   Early after or more (12/06; was Late after) -> Early clock-in
// - matched, in after the start by more than Late after -> Late clock-in
// - no shift while the company schedules -> Worked, no shift
// Older clock-ins (no shiftCheck) and companies that don't schedule: none.
export function scheduledShiftWarnings(
  clockInEvent: ClockEvent,
  lateAfterMin: number,
  siteNameOf?: (siteId: string) => string | undefined,
  earlyAfterMin: number = DEFAULT_SCHEDULING_SETTINGS.earlyClockInAfterMin
): SessionWarning[] {
  const check = clockInEvent.shiftCheck;
  if (!check) return [];
  if (check.kind === "none") return [withSeverity("noShift", {})];
  const inMs = effectiveTimestamp(clockInEvent)?.toMillis?.();
  if (typeof inMs !== "number") return [];
  const graceMs = Math.max(0, lateAfterMin || 0) * 60_000;
  const out: SessionWarning[] = [];
  const punchSite = clockInEvent.siteId ?? null;
  // No site on the punch = can't tell (it has its own "No job site
  // detected" warning): not a wrong site, so early can still be raised.
  if (check.siteId && punchSite && punchSite !== check.siteId) {
    const punchSiteName = siteNameOf?.(punchSite) || clockInEvent.siteName || punchSite;
    out.push(withSeverity("shiftWrongSite", { shiftSiteName: siteNameOf?.(check.siteId) || check.siteId, punchSiteName }));
  } else if (inMs < check.startMs && Math.floor((check.startMs - inMs) / 60_000) >= Math.max(1, earlyAfterMin || 0)) {
    out.push(withSeverity("shiftEarlyClockIn", { inMs, startMs: check.startMs }));
  }
  if (inMs > check.startMs + graceMs) {
    out.push(withSeverity("shiftLateClockIn", { inMs, startMs: check.startMs }));
  }
  return out;
}

// 12/02: "Clocked out at 3:40 PM, shift ends at 5:00 PM" - from the
// clock-out's shiftCheck (server: the shift this clock-out ended, its last
// clock-out). More than `afterMin` before the end only.
export function shiftEarlyClockOutWarning(clockOutEvent: ClockEvent, afterMin: number): SessionWarning | null {
  const check = clockOutEvent.shiftCheck;
  if (!check || check.kind !== "shift") return null;
  const outMs = effectiveTimestamp(clockOutEvent)?.toMillis?.();
  if (typeof outMs !== "number") return null;
  if (outMs >= check.endMs - Math.max(0, afterMin || 0) * 60_000) return null;
  return withSeverity("shiftEarlyClockOut", { outMs, endMs: check.endMs });
}

// 12/06: "Clocked out at 5:20 PM, shift ended at 5:00 PM" - the same
// clock-out shiftCheck, Left late after or more past the end. A system
// clock-out (auto clock-out, deactivation, stale close) never counts.
export function shiftLeftLateWarning(clockOutEvent: ClockEvent, afterMin: number): SessionWarning | null {
  const check = clockOutEvent.shiftCheck;
  if (!check || check.kind !== "shift") return null;
  if (isSystemClockOut(clockOutEvent)) return null;
  const outMs = effectiveTimestamp(clockOutEvent)?.toMillis?.();
  if (typeof outMs !== "number" || outMs <= check.endMs) return null;
  if (Math.floor((outMs - check.endMs) / 60_000) < Math.max(1, afterMin || 0)) return null;
  return withSeverity("shiftLeftLate", { outMs, endMs: check.endMs });
}

export function worstSeverity(warnings: SessionWarning[]): WarningSeverity | null {
  if (warnings.some((w) => w.severity === "red")) return "red";
  if (warnings.length > 0) return "yellow";
  return null;
}

// Red first, then yellow - stable within each group (insertion order from
// evaluateSessionWarnings above).
export function sortWarningsBySeverity(warnings: SessionWarning[]): SessionWarning[] {
  return [...warnings].sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === "red" ? -1 : 1;
  });
}
