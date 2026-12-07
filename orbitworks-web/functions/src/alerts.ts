import { z } from "zod";
import * as admin from "firebase-admin";
import type { Timestamp } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { mapLimit } from "./lib/pool";
import { db, localDateKey, localMinutesOfDay } from "./shared";
import { ALERTS_FEED_ENABLED } from "./flags";
import { sendPushForAlert } from "./pushSend";
import { formatGeofenceDistance, type GeofenceStatus } from "./geofencing";
import {
  deriveStatus,
  getAccumulatedWorkedMs,
  effectiveDate,
  type MinimalClockEvent,
} from "./clockStatus";
import { applyAutoBreak, splitShiftSegments } from "./autoBreak";
import { sendEmployeeAlert } from "./employeeAlerts";
import {
  faceNoFaceText,
  formatMinutesOfDay,
  maxHoursText,
  openShiftStart,
  overtimeText,
  overtimeDayText,
  maxHoursDayText,
  parseHHMM,
  shiftEndingDue,
  shiftEndingText,
  stillClockedInDue,
  stillClockedInText,
} from "./employeeShiftAlerts";
import { computeOvertime, overtimeDayKey, overtimeWeekKey, type OvertimeSettings } from "./overtime";
import { companyOvertimeSettings, hoursOf, overtimeAlertMessage, shiftsFromClockEvents } from "./overtimeShifts";

// lowStaffing was removed (not a concept this product tracks).
// clockedInOutsideGeofence/siteMismatch both landed here under the exact
// names lib/types.ts's MobileAlertType and dashboardOverviewUtils.ts's
// AlertItem already used for them client-side, rather than inventing new
// ones - no changes needed on either of those union types.
export const ALERT_TYPES = [
  "lateClockIn",
  "earlyClockOut",
  "breakTooLong",
  "maxHours",
  "overtime",
  "missedClockOut",
  "clockedInOutsideGeofence",
  "siteMismatch",
  // Face Verification (Pro) - see functions/src/rekognition.ts.
  "faceMismatch",
  "faceNoFace",
  "faceBadReference",
  // Update Employee (mobile) - see functions/src/updateEmployee.ts. One per
  // update (not per employee/day), per-instance severity (not the fixed
  // lookup below) - see createEmployeeUpdatedAlert's own comment.
  "employeeUpdated",
  // Auto Clock-Out - see functions/src/autoClockOut.ts. Admin/owner web
  // Overview only; written via createAlertIfNew directly (not
  // maybeCreateAndPush) so it never pushes, and excluded client-side from
  // the mobile Alerts tab (useAlertsFeed.js).
  "autoClockOut",
  // Employee App Phase 4 (offline punches) - see
  // functions/src/employeeClockQueued.ts. Admin/owner web only, never
  // pushed (createAlertIfNew directly), and filtered out of the supervisor
  // mobile Alerts tab (useAlertsFeed.js) like autoClockOut.
  //   syncWrongPin       - a queued punch for one employee had a wrong PIN
  //                        when it synced, so it was not recorded (from the
  //                        1st since Phase 7; one per employee per day)
  //   syncedLateApproved - a queued punch synced into a timesheet that was
  //                        already approved (one per event)
  "syncWrongPin",
  "syncedLateApproved",
  // Offline employee create/PIN edit (mobile) - the phone's PIN was already
  // taken when it synced, so the server gave the employee a new one. Admin/
  // owner web Overview only, never pushed, excluded from the mobile Alerts
  // tab (useAlertsFeed.js) - the phone shows its own local notice instead.
  // Keyed per sync operation (eventId = the create's employeeId or the
  // edit's updateId), so each change is its own alert.
  "pinChanged",
  // Employee App Phase 8 - an employee left the clock-in site's radius for
  // 2+ minutes (not on a break). Website Overview + supervisor Alerts tab,
  // never pushed (createAlertIfNew directly). One per SiteExit: keyed by
  // siteExitId; eventId is the shift's clock-in. Behind the company's
  // leftJobSiteAlert setting (default on). See employeeSiteExits.ts.
  "leftJobSite",
  // Employee App "Delete account" - the employee deleted their own app
  // login (functions/src/employeeAccount.ts). Admin/owner web Overview
  // only, never pushed (createAlertIfNew directly), filtered out of the
  // supervisor mobile Alerts tab (useAlertsFeed.js). One per employee per
  // day (employeeId + dateKey, the default id).
  "employeeAccountDeleted",
  // RC1 follow-up - an employee removed a punch (or shift comment) that
  // never reached the server, so it is lost for good. Reported by the
  // phone (reportRemovedItem, employeeRemovedItems.ts), queued if offline.
  // Admin/owner web Overview only, never pushed (createAlertIfNew
  // directly), filtered out of the supervisor mobile Alerts tab like
  // syncWrongPin. One per removed item: keyed by the item's requestId
  // (eventId-keyed branch in createAlertIfNew).
  "punchRemoved",
  // B (2026-11-21, latePunchTypes.ts): a queued punch more than 24 h late
  // (web only), more than 30 days late (urgent, pushed), or one that needs
  // a look - phone clock set back, photo missing, time not proven, or it
  // replaced / conflicts with other events (web only). One per punch.
  "punchSyncedLate",
  "punchSyncedVeryLate",
  "punchFlagged",
  // Punch capture fix (12/06, captureIssues.ts): a queued punch recorded
  // although part of it couldn't be captured (photo, PIN, account state,
  // device clock) - "Corruption Error", web only, one per punch. Also a
  // punch held on the device because its login no longer matches.
  "punchCorruption",
  // Scheduling V1 Step 10 - scheduled shifts only (shiftAlerts.ts). Overview,
  // supervisor Alerts tab and push, behind their own toggles (default OFF).
  // Keyed by shiftId alone: at most one of each per shift, ever.
  "shiftLate",
  "shiftNoShow",
  "shiftLeftEarly",
  // 12/06 - same rules, but the Overview feed only: written with
  // createAlertIfNew, never pushed.
  "shiftEarlyClockIn",
  "shiftLeftLate",
] as const;

export type AlertType = (typeof ALERT_TYPES)[number];
export type ShiftAlertType = "shiftLate" | "shiftNoShow" | "shiftLeftEarly" | "shiftEarlyClockIn" | "shiftLeftLate";

export const ALERT_SEVERITY: Record<AlertType, "urgent" | "warning" | "info"> = {
  maxHours: "urgent",
  missedClockOut: "urgent",
  overtime: "warning",
  breakTooLong: "warning",
  lateClockIn: "warning",
  earlyClockOut: "warning",
  clockedInOutsideGeofence: "warning",
  // Info-only, same as clockedInOutsideGeofence's own severity choice but
  // one notch down - a mismatch never blocks or implies anything was
  // done wrong, just "someone should take a look."
  siteMismatch: "info",
  // Face Verification (Pro) - never block a clock event, same reasoning
  // as clockedInOutsideGeofence.
  faceMismatch: "warning",
  faceNoFace: "warning",
  faceBadReference: "warning",
  // Static fallback only - createEmployeeUpdatedAlert sets the real
  // per-instance severity directly on the doc (warning for a name-only
  // edit or a same-person photo swap, urgent for a different-person
  // swap), bypassing this lookup the same way faceBadReference's bespoke
  // writer bypasses createAlertIfNew below.
  employeeUpdated: "warning",
  // Yellow per spec - informational, never blocks anything.
  autoClockOut: "warning",
  syncWrongPin: "warning",
  syncedLateApproved: "warning",
  pinChanged: "warning",
  // Flag only - leaving never blocks or ends anything.
  leftJobSite: "warning",
  // Info only - the employee's own choice, nothing to fix.
  employeeAccountDeleted: "info",
  // A punch is gone for good - someone has to fix the time by hand.
  punchRemoved: "warning",
  punchSyncedLate: "warning",
  // Over 30 days late: pay may already be done.
  punchSyncedVeryLate: "urgent",
  punchFlagged: "warning",
  // A system fault, never the employee's - someone has to look at it.
  punchCorruption: "warning",
  shiftLate: "warning",
  shiftNoShow: "warning",
  shiftLeftEarly: "warning",
  shiftEarlyClockIn: "warning",
  shiftLeftLate: "warning",
};

// The untrusted-input boundary for alert generation: validates every id
// pulled off a clock event/employee/site doc before it's used to build a
// Firestore path or written into an alert. Server-stamped fields
// (createdAt, occurredAt) aren't part of this - they're always set by us,
// never client-supplied. On a failed parse, callers skip silently rather
// than throw (fail-safe requirement: malformed input never blocks the
// clock event this ran after).
export const alertInputSchema = z.object({
  companyId: z.string().min(1),
  alertType: z.enum(ALERT_TYPES),
  employeeId: z.string().min(1).nullable(),
  employeeName: z.string().nullable(),
  siteId: z.string().min(1).nullable(),
  siteName: z.string().nullable(),
  message: z.string().min(1),
  eventId: z.string().min(1).nullable(),
  // Update Employee (mobile) - set only for employeeUpdated, null for
  // every other type, same convention as eventId/siteId being present but
  // unused outside their own alert types.
  employeeUpdateId: z.string().min(1).nullable(),
  // Phase 8 - set only for leftJobSite (the SiteExit doc id, which keys
  // the alert). Optional so every other type stays as it was.
  siteExitId: z.string().min(1).nullable().optional(),
  // Step 10 - set only for the shift alerts (the shift keys the alert).
  shiftId: z.string().min(1).nullable().optional(),
  dateKey: z.string().min(1),
});

export type AlertInput = z.infer<typeof alertInputSchema>;

// companies/{companyId}/alerts/{alertId} - one per underlying condition,
// written once by the alert-generation Cloud Function (Phase 4) using a
// deterministic id (see the `late-`/`early-`/`break-`/`max-`/`ot-`/
// `missed-` prefixes below, matching what dashboardOverviewUtils.ts's old
// buildAlertItems used for the ones it already covered) so retries/
// replays can't duplicate it. readByDeviceIds is the only field a client
// may ever update (firestore.rules), and only by appending its own device
// id - read state is per-device, not per-user, so a shared login on
// multiple phones tracks "seen" independently per device.
export interface AlertDoc extends AlertInput {
  id: string;
  severity: "urgent" | "warning" | "info";
  createdAt: Timestamp;
  occurredAt: Timestamp;
  readByDeviceIds: string[];
}

// Mirrors orbitworks-web/lib/hooks/useCompanySettings.ts's Alerts type -
// functions/ is a separate npm package from the root web app and can't
// import across that boundary, so these are kept in sync manually, same
// as OVERRIDE_REASON_MIN_LENGTH/MAX_LENGTH in shared.ts. Missing settings
// (fail-safe requirement) fall back to these, never throw.
export const ALERT_SETTINGS_DEFAULTS = {
  maxHoursWarning: true,
  maxHoursThreshold: 8,
  overtimeWarning: true,
  missedClockOutAlert: true,
  missedClockOutMinutes: 30,
  maxBreakWarning: true,
  maxBreakMinutes: 15,
  lateClockInAlert: true,
  earlyClockOutAlert: true,
  clockedInOutsideGeofence: true,
  siteMismatchWarning: true,
  // Face Verification (Pro) - default true per spec. faceMismatchAlert and
  // faceNoFaceAlert are the website's two sub-toggles (2026-11-06) under
  // "Face recognition alerts" = company.faceVerification.alertsEnabled
  // (getCompanyAlertContext's faceAlertsEnabled): each type needs the main
  // switch AND its own. faceNoFaceAlert also gates the employee's own
  // "Couldn't detect a face" message. faceBadReference never checks any of
  // them, it always fires.
  faceMismatchAlert: true,
  faceNoFaceAlert: true,
  faceBadReferenceAlert: true,
  // Employee App Phase 8 - "Left the job site" feed entry (default on).
  leftJobSiteAlert: true,
} as const;

type AlertSettings = typeof ALERT_SETTINGS_DEFAULTS;

interface CompanyAlertContext {
  alerts: AlertSettings;
  businessHoursOpen: string;
  businessHoursClose: string;
  // null = the company has no valid close time set.
  businessHoursCloseMinutes: number | null;
  gracePeriodMinutes: number;
  weeklyOvertimeThreshold: number;
  automaticBreakMinutes: number;
  minimumShiftHours: number;
  // Overtime (Task 1): the shared overtime function's settings. Only used
  // when overtime.enabled (the company's Overtime toggle) - OFF keeps every
  // alert exactly as before.
  overtime: OvertimeSettings;
  // Face Verification (Pro) - company.faceVerification.alertsEnabled,
  // default true when missing (see FACE_VERIFICATION_SPEC.md). Checks
  // themselves always run on Pro companies now (functions/src/
  // rekognition.ts); this only gates whether faceMismatch/faceNoFace
  // alerts (and their push) get created. faceBadReference ignores this
  // entirely - it always fires, since it means checks are paused.
  faceAlertsEnabled: boolean;
}

// Missing settings (fail-safe requirement) always resolve to
// ALERT_SETTINGS_DEFAULTS - never throw, never block on a company doc
// that's missing fields or, in a malformed-input edge case, missing
// entirely (returns null, callers skip that company/event silently).
async function getCompanyAlertContext(companyId: string): Promise<CompanyAlertContext | null> {
  if (!companyId) return null;
  const snap = await db.collection("companies").doc(companyId).get();
  if (!snap.exists) return null;
  const data = snap.data() ?? {};
  return {
    alerts: { ...ALERT_SETTINGS_DEFAULTS, ...(data.alerts ?? {}) },
    businessHoursOpen: data.businessHours?.open ?? "08:00",
    businessHoursClose: data.businessHours?.close ?? "17:00",
    // Phase 7: shift ending / still clocked in need a real close time - the
    // "17:00" fallback above is only for the late/early checks.
    businessHoursCloseMinutes: parseHHMM(data.businessHours?.close),
    gracePeriodMinutes: data.attendanceRules?.gracePeriodMinutes ?? 0,
    weeklyOvertimeThreshold: data.weeklyOvertimeThreshold ?? 40,
    automaticBreakMinutes: data.exportSettings?.automaticBreakMinutes ?? 0,
    minimumShiftHours: data.exportSettings?.minimumShiftHours ?? 0,
    overtime: companyOvertimeSettings(data),
    faceAlertsEnabled: data.faceVerification?.alertsEnabled !== false,
  };
}

const NO_RATES = () => ({ rate: null, overtimeRate: null });

const ALERT_ID_PREFIX: Record<AlertType, string> = {
  lateClockIn: "late",
  earlyClockOut: "early",
  breakTooLong: "break",
  maxHours: "max",
  overtime: "ot",
  missedClockOut: "missed",
  clockedInOutsideGeofence: "geo",
  siteMismatch: "mismatch",
  faceMismatch: "facemismatch",
  faceNoFace: "facenoface",
  // Only used directly by buildFaceBadReferenceAlertId below, never by
  // buildAlertId - this is the one type with no dateKey in its id.
  faceBadReference: "badref",
  // Only used directly by buildEmployeeUpdatedAlertId below - keyed by
  // updateId instead of a dateKey, same reason as faceBadReference.
  employeeUpdated: "empupdate",
  // Keyed by the shift's clock-in event id (see the eventId-keyed subjectId
  // branch in createAlertIfNew below) - same convention as
  // clockedInOutsideGeofence/siteMismatch.
  autoClockOut: "autoout",
  syncWrongPin: "syncpin",
  // Keyed by the late event's own id (eventId-keyed branch below).
  syncedLateApproved: "latesync",
  pinChanged: "pinchanged",
  // Keyed by the SiteExit id (siteExitId branch below).
  leftJobSite: "left",
  employeeAccountDeleted: "appdeleted",
  punchRemoved: "removed",
  // B: keyed by the punch event id (eventId-keyed branch below).
  punchSyncedLate: "synclate",
  punchSyncedVeryLate: "syncverylate",
  punchFlagged: "punchflag",
  // Keyed by the punch's event id / requestId (eventId-keyed branch below).
  punchCorruption: "corrupt",
  // Only used by shiftAlertId below (no dateKey in the id).
  shiftLate: "shiftlate",
  shiftNoShow: "shiftnoshow",
  shiftLeftEarly: "shiftleftearly",
  shiftEarlyClockIn: "shiftearlyin",
  shiftLeftLate: "shiftleftlate",
};

// Step 10: no date in the id, so a shift moved to another day can't repeat
// an alert it already had.
export function shiftAlertId(alertType: ShiftAlertType, shiftId: string): string {
  return `${ALERT_ID_PREFIX[alertType]}-${shiftId}`;
}

function isShiftAlertType(t: AlertType): t is ShiftAlertType {
  return t === "shiftLate" || t === "shiftNoShow" || t === "shiftLeftEarly" || t === "shiftEarlyClockIn" || t === "shiftLeftLate";
}

function buildAlertId(alertType: AlertType, subjectId: string, dateKey: string): string {
  return `${ALERT_ID_PREFIX[alertType]}-${subjectId}-${dateKey}`;
}

// The single write path for every alert type. Uses Firestore's
// create() (not set()) so a second attempt at the same deterministic id -
// a retried trigger, a replayed offline write, two sweep runs overlapping -
// fails with already-exists instead of overwriting, which is exactly the
// idempotency this needs: at most one alert doc, and (since callers only
// push after a non-null return) at most one push, per underlying
// condition. Never throws - malformed input or a write failure both
// resolve to null, so a bad alert can never affect the clock event or
// sweep it ran alongside.
// Exported for functions/src/autoClockOut.ts, which calls this directly
// (skipping maybeCreateAndPush below) so an auto clock-out alert is written
// without ever sending a push, per spec.
export async function createAlertIfNew(input: AlertInput, occurredAt: Timestamp): Promise<AlertDoc | null> {
  const parsed = alertInputSchema.safeParse(input);
  if (!parsed.success) {
    console.warn("Skipping malformed alert input", { input, issues: parsed.error.issues });
    return null;
  }
  const data = parsed.data;
  // clockedInOutsideGeofence/siteMismatch are both keyed per clock-in
  // EVENT, not per employee/day like every other type - an employee can
  // clock in outside the geofence, or at the wrong site, more than once
  // in the same day, and each one is its own underlying condition
  // (mirrors the old client-computed buildGeofenceAlertItems, which
  // keyed its items by event id too). autoClockOut joins them for the
  // same reason, per spec: "Key the alert to the specific shift
  // (clockInEventId), so dismissing one never hides future ones" - here
  // `eventId` is always the CLOCK-IN event's id, not the auto-written
  // "out" event's id (see functions/src/autoClockOut.ts).
  const subjectId =
    data.alertType === "leftJobSite"
      ? data.siteExitId ?? data.eventId ?? data.employeeId ?? "company"
      : data.alertType === "clockedInOutsideGeofence" ||
    data.alertType === "siteMismatch" ||
    data.alertType === "autoClockOut" ||
    data.alertType === "syncedLateApproved" ||
    data.alertType === "pinChanged" ||
    data.alertType === "punchRemoved" ||
    data.alertType === "punchSyncedLate" ||
    data.alertType === "punchSyncedVeryLate" ||
    data.alertType === "punchFlagged" ||
    data.alertType === "punchCorruption"
      ? data.eventId ?? data.employeeId ?? "company"
      : // Overtime (Task 1, decision 22): the DAILY overtime alert carries
        // the day's first clock-in as eventId and is keyed
        // "ot-<employee>-day-<day>", so it never collides with the weekly
        // "ot-<employee>-<weekStart>" on the week's first day.
        data.alertType === "overtime" && data.eventId && data.employeeId
        ? `${data.employeeId}-day`
        : data.employeeId ?? data.siteId ?? "company";
  if (isShiftAlertType(data.alertType) && !data.shiftId) {
    console.warn("Skipping shift alert without a shift", { companyId: data.companyId, alertType: data.alertType });
    return null;
  }
  const alertId =
    isShiftAlertType(data.alertType) && data.shiftId
      ? shiftAlertId(data.alertType, data.shiftId)
      : buildAlertId(data.alertType, subjectId, data.dateKey);
  const ref = db.collection("companies").doc(data.companyId).collection("alerts").doc(alertId);

  const docData = {
    ...data,
    severity: ALERT_SEVERITY[data.alertType],
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    occurredAt,
    readByDeviceIds: [] as string[],
  };

  try {
    await ref.create(docData);
  } catch (err) {
    const code = (err as { code?: number | string })?.code;
    if (code !== 6 && code !== "already-exists") {
      console.warn("Alert write failed", { companyId: data.companyId, alertId, error: String(err) });
    }
    return null;
  }

  return { id: alertId, ...data, severity: ALERT_SEVERITY[data.alertType], createdAt: occurredAt, occurredAt, readByDeviceIds: [] };
}

// Exported for shiftAlerts.ts (Step 10).
export async function maybeCreateAndPush(input: AlertInput, occurredAt: Timestamp): Promise<void> {
  let alert: AlertDoc | null = null;
  try {
    alert = await createAlertIfNew(input, occurredAt);
  } catch (err) {
    console.warn("Alert generation failed", { companyId: input.companyId, alertType: input.alertType, error: String(err) });
  }
  if (!alert) return;

  try {
    await sendPushForAlert(alert);
  } catch (err) {
    console.warn("Push send failed", { companyId: alert.companyId, alertId: alert.id, error: String(err) });
  }
}

// Event-triggered: the only two launch alert types knowable at the moment
// of the clock event itself (every other type depends on elapsed time or
// headcount, so it's checked by the periodic sweep below instead). Called
// from onClockEventCreated, AFTER and fully isolated from the existing
// clock-event logic there - never touches the event it ran on.
export async function checkLateClockIn(
  companyId: string,
  eventId: string,
  data: FirebaseFirestore.DocumentData
): Promise<void> {
  if (!ALERTS_FEED_ENABLED.value()) return;
  if (data?.type !== "in") return;
  if (typeof companyId !== "string" || !companyId) return;
  if (typeof data.employeeId !== "string" || !data.employeeId) return;

  const ctx = await getCompanyAlertContext(companyId);
  if (!ctx || !ctx.alerts.lateClockInAlert) return;

  const ts: Date = data.timestamp ? data.timestamp.toDate() : new Date();
  const [openH, openM] = ctx.businessHoursOpen.split(":").map(Number);
  const lateThreshold = openH * 60 + openM + ctx.gracePeriodMinutes;
  const eventMinutes = localMinutesOfDay(ts);
  if (eventMinutes <= lateThreshold) return;

  const employeeName = typeof data.employeeName === "string" && data.employeeName ? data.employeeName : "An employee";

  await maybeCreateAndPush(
    {
      companyId,
      alertType: "lateClockIn",
      employeeId: data.employeeId,
      employeeName,
      siteId: typeof data.siteId === "string" ? data.siteId : null,
      siteName: typeof data.siteName === "string" ? data.siteName : null,
      message: "Clocked in late",
      eventId,
      employeeUpdateId: null,
      dateKey: localDateKey(ts),
    },
    data.timestamp ?? admin.firestore.Timestamp.now()
  );
}

// Mirrors checkLateClockIn for the other end of the shift: fires when a
// clock-out lands before businessHours.close (minus the same grace
// period, applied symmetrically).
export async function checkEarlyClockOut(
  companyId: string,
  eventId: string,
  data: FirebaseFirestore.DocumentData
): Promise<void> {
  if (!ALERTS_FEED_ENABLED.value()) return;
  if (data?.type !== "out") return;
  // Auto Clock-Out writes its own "out" event, often well before business
  // close with a short test cap - that is never a real early-clock-out,
  // and it already gets its own dedicated alert (functions/src/
  // autoClockOut.ts), so this must not fire a second one.
  if (data?.source === "autoClockOut") return;
  if (typeof companyId !== "string" || !companyId) return;
  if (typeof data.employeeId !== "string" || !data.employeeId) return;

  const ctx = await getCompanyAlertContext(companyId);
  if (!ctx || !ctx.alerts.earlyClockOutAlert) return;

  const ts: Date = data.timestamp ? data.timestamp.toDate() : new Date();
  const [closeH, closeM] = ctx.businessHoursClose.split(":").map(Number);
  const earlyThreshold = closeH * 60 + closeM - ctx.gracePeriodMinutes;
  const eventMinutes = localMinutesOfDay(ts);
  if (eventMinutes >= earlyThreshold) return;

  const employeeName = typeof data.employeeName === "string" && data.employeeName ? data.employeeName : "An employee";

  await maybeCreateAndPush(
    {
      companyId,
      alertType: "earlyClockOut",
      employeeId: data.employeeId,
      employeeName,
      siteId: typeof data.siteId === "string" ? data.siteId : null,
      siteName: typeof data.siteName === "string" ? data.siteName : null,
      message: "Clocked out early",
      eventId,
      employeeUpdateId: null,
      dateKey: localDateKey(ts),
    },
    data.timestamp ?? admin.firestore.Timestamp.now()
  );
}

// Geofencing (Pro) Part 4 - the server-generated replacement for what
// dashboardOverviewUtils.ts's buildGeofenceAlertItems used to compute
// client-side on every dashboard load. Fires for every enforcement mode
// (flag/requireReason) and for overrides alike - only geofenceStatus and
// type matter, not source or mode (a "block" clock-in never reaches here
// at all, since it's never written as an event). Clock-outs are excluded
// (type === "in" only), same as the old client version - they're never
// more than the badge in the log, per spec. geofence/site are passed in
// by the caller rather than read off `data`, since the geofence
// resolution that produces them happens earlier in onClockEventCreated
// and is only ever written back to Firestore, never mutated onto the
// local `data` object this function receives.
export async function checkOutsideGeofence(
  companyId: string,
  eventId: string,
  data: FirebaseFirestore.DocumentData,
  geofence: { applicable: boolean; status: GeofenceStatus | null; distanceM: number | null },
  site: { siteId: string | null; siteName: string | null }
): Promise<void> {
  if (!ALERTS_FEED_ENABLED.value()) return;
  if (data?.type !== "in") return;
  if (!geofence.applicable || geofence.status !== "outside") return;
  if (typeof companyId !== "string" || !companyId) return;
  if (typeof data.employeeId !== "string" || !data.employeeId) return;

  const ctx = await getCompanyAlertContext(companyId);
  if (!ctx || !ctx.alerts.clockedInOutsideGeofence) return;

  const ts: Date = data.timestamp ? data.timestamp.toDate() : new Date();
  const employeeName = typeof data.employeeName === "string" && data.employeeName ? data.employeeName : "An employee";
  const reason = typeof data.reason === "string" && data.reason ? data.reason : null;
  const siteName = site.siteName || "the job site";
  const distancePhrase = geofence.distanceM != null ? formatGeofenceDistance(geofence.distanceM) : null;
  const message = distancePhrase
    ? `Clocked in ${distancePhrase} from ${siteName}${reason ? ` - Reason: ${reason}` : ""}`
    : `Clocked in outside the geofence at ${siteName}${reason ? ` - Reason: ${reason}` : ""}`;

  await maybeCreateAndPush(
    {
      companyId,
      alertType: "clockedInOutsideGeofence",
      employeeId: data.employeeId,
      employeeName,
      siteId: site.siteId,
      siteName: site.siteName,
      message,
      eventId,
      employeeUpdateId: null,
      dateKey: localDateKey(ts),
    },
    data.timestamp ?? admin.firestore.Timestamp.now()
  );
}

// Auto site detection - the server-generated replacement for what
// dashboardOverviewUtils.ts's buildGeofenceAlertItems used to compute
// client-side on every dashboard load (same migration as
// checkOutsideGeofence above). siteMismatch is only ever set on a
// clock-in (clockEvents.ts), and only when the employee has their own
// assignedSiteIds and the detected site isn't one of them - info-only,
// never blocks, so this is purely a "someone should take a look" flag.
export async function checkSiteMismatch(
  companyId: string,
  eventId: string,
  data: FirebaseFirestore.DocumentData,
  siteMismatch: boolean,
  site: { siteId: string | null; siteName: string | null }
): Promise<void> {
  if (!ALERTS_FEED_ENABLED.value()) return;
  if (data?.type !== "in") return;
  if (!siteMismatch) return;
  if (typeof companyId !== "string" || !companyId) return;
  if (typeof data.employeeId !== "string" || !data.employeeId) return;

  const ctx = await getCompanyAlertContext(companyId);
  if (!ctx || !ctx.alerts.siteMismatchWarning) return;

  const ts: Date = data.timestamp ? data.timestamp.toDate() : new Date();
  const employeeName = typeof data.employeeName === "string" && data.employeeName ? data.employeeName : "An employee";
  const siteName = site.siteName || "an unassigned site";

  await maybeCreateAndPush(
    {
      companyId,
      alertType: "siteMismatch",
      employeeId: data.employeeId,
      employeeName,
      siteId: site.siteId,
      siteName: site.siteName,
      message: `Clocked in at ${siteName} - not one of their assigned job sites.`,
      eventId,
      employeeUpdateId: null,
      dateKey: localDateKey(ts),
    },
    data.timestamp ?? admin.firestore.Timestamp.now()
  );
}

// Employee App Phase 8 - "Left the job site" (employeeSiteExits.ts calls
// this once per new SiteExit of kind "left" that did not start on a
// break). Feed only: written with createAlertIfNew, never pushed - same as
// autoClockOut. Never throws; a failure never touches the exit or a punch.
export async function createLeftJobSiteAlert(input: {
  companyId: string;
  employeeId: string;
  employeeName: string;
  siteId: string | null;
  siteName: string;
  clockInEventId: string;
  siteExitId: string;
  startMs: number;
  distanceM: number | null;
}): Promise<boolean> {
  try {
    if (!ALERTS_FEED_ENABLED.value()) return false;
    const ctx = await getCompanyAlertContext(input.companyId);
    if (!ctx || !ctx.alerts.leftJobSiteAlert) return false;

    const started = new Date(input.startMs);
    const siteName = input.siteName || "the job site";
    const time = formatMinutesOfDay(localMinutesOfDay(started));
    const away = input.distanceM != null ? ` (${formatGeofenceDistance(input.distanceM)} away)` : "";
    const created = await createAlertIfNew(
      {
        companyId: input.companyId,
        alertType: "leftJobSite",
        employeeId: input.employeeId,
        employeeName: input.employeeName || "An employee",
        siteId: input.siteId,
        siteName: input.siteName || null,
        message: `Left ${siteName} at ${time}${away}`,
        eventId: input.clockInEventId,
        employeeUpdateId: null,
        siteExitId: input.siteExitId,
        dateKey: localDateKey(started),
      },
      admin.firestore.Timestamp.fromMillis(input.startMs)
    );
    return created !== null;
  } catch (err) {
    console.warn("leftJobSite alert failed", { companyId: input.companyId, error: String(err) });
    return false;
  }
}

// Phase 8 (G3 c): a short exit (back within 3 min) never shows as an alert.
// When its return syncs, employeeSiteExits.ts calls this to delete the
// exit's leftJobSite feed alert (same deterministic id createAlertIfNew
// used), so it leaves the website Overview and the supervisor Alerts tab.
// Never throws; a missing alert (toggle off, never written) is fine.
export async function clearLeftJobSiteAlert(companyId: string, siteExitId: string, startMs: number): Promise<boolean> {
  try {
    const id = buildAlertId("leftJobSite", siteExitId, localDateKey(new Date(startMs)));
    const ref = db.collection("companies").doc(companyId).collection("alerts").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  } catch (err) {
    console.warn("leftJobSite alert clear failed", { companyId, error: String(err) });
    return false;
  }
}

// Face Verification (Pro) - called from functions/src/rekognition.ts
// AFTER it writes faceCheck onto the clock event, fully isolated (its own
// try/catch there) from the check itself. Mirrors checkOutsideGeofence/
// checkSiteMismatch above in every other way. Side-by-side clock/
// reference photos aren't stored on the alert doc itself - the UI
// resolves the full ClockEvent by eventId (AlertsPanel.tsx already does
// this for clockedInOutsideGeofence/siteMismatch) and reads photoUrl/
// faceCheck.referencePhotoUrl off that instead.
export async function createFaceMismatchAlert(
  companyId: string,
  eventId: string,
  employeeId: string,
  employeeName: string,
  similarity: number,
  timestamp: admin.firestore.Timestamp | null
): Promise<void> {
  if (!ALERTS_FEED_ENABLED.value()) return;

  const ctx = await getCompanyAlertContext(companyId);
  if (!ctx || !ctx.alerts.faceMismatchAlert || !ctx.faceAlertsEnabled) return;

  const ts = timestamp ? timestamp.toDate() : new Date();
  await maybeCreateAndPush(
    {
      companyId,
      alertType: "faceMismatch",
      employeeId,
      employeeName,
      siteId: null,
      siteName: null,
      message: `Face didn't match the clock photo (${similarity}% similarity) - confirm it's really ${employeeName}.`,
      eventId,
      employeeUpdateId: null,
      dateKey: localDateKey(ts),
    },
    timestamp ?? admin.firestore.Timestamp.now()
  );
}

// opts.notifyEmployee (rekognition.ts: the first check of an Employee App
// punch only) also sends the employee "Couldn't detect a face" - Alerts tab
// + push, same gates as the admin alert. eventType picks "clock-in" /
// "clock-out" in the text.
export async function createFaceNoFaceAlert(
  companyId: string,
  eventId: string,
  employeeId: string,
  employeeName: string,
  timestamp: admin.firestore.Timestamp | null,
  opts: { notifyEmployee?: boolean; eventType?: string } = {}
): Promise<void> {
  if (!ALERTS_FEED_ENABLED.value()) return;

  const ctx = await getCompanyAlertContext(companyId);
  if (!ctx || !ctx.alerts.faceNoFaceAlert || !ctx.faceAlertsEnabled) return;

  const ts = timestamp ? timestamp.toDate() : new Date();
  await maybeCreateAndPush(
    {
      companyId,
      alertType: "faceNoFace",
      employeeId,
      employeeName,
      siteId: null,
      siteName: null,
      message: "No face was detected in the clock photo.",
      eventId,
      employeeUpdateId: null,
      dateKey: localDateKey(ts),
    },
    timestamp ?? admin.firestore.Timestamp.now()
  );
  if (opts.notifyEmployee) {
    await sendEmployeeAlert({
      companyId,
      employeeId,
      key: eventId,
      shiftId: opts.eventType === "in" ? eventId : null,
      ...faceNoFaceText(opts.eventType, ts.getTime()),
    });
  }
}

// faceBadReference is the one alert type that breaks the "one per
// employee/day, kept forever, resolved via alertActions ignore/resolve"
// convention every other type here follows: one per EMPLOYEE (no dateKey
// in the id - a bad pfp isn't a per-day condition) and resolved by
// deleting the doc outright once the pfp passes DetectFaces again or is
// removed (there's no Ignore action for this one per spec). Bypasses
// buildAlertId/createAlertIfNew's dateKey-based id scheme entirely for
// that reason - everything else about the write (ref.create() for
// idempotency, push only on a genuinely NEW flag, not a repeat) still
// matches maybeCreateAndPush's shape, just inlined here since that
// dateKey-less id doesn't fit alertInputSchema's id-building path.
function buildFaceBadReferenceAlertId(employeeId: string): string {
  return `${ALERT_ID_PREFIX.faceBadReference}-${employeeId}`;
}

export async function createOrKeepFaceBadReferenceAlert(
  companyId: string,
  employeeId: string,
  employeeName: string
): Promise<void> {
  if (!ALERTS_FEED_ENABLED.value()) return;

  const ctx = await getCompanyAlertContext(companyId);
  if (!ctx || !ctx.alerts.faceBadReferenceAlert) return;

  const alertId = buildFaceBadReferenceAlertId(employeeId);
  const now = admin.firestore.Timestamp.now();
  const input: AlertInput = {
    companyId,
    alertType: "faceBadReference",
    employeeId,
    employeeName,
    siteId: null,
    siteName: null,
    message: `${employeeName}'s profile photo has no usable face. Face verification is paused for them until it's updated.`,
    eventId: null,
    employeeUpdateId: null,
    // Not used for the id (see above) - just satisfies MobileAlert's
    // required field.
    dateKey: localDateKey(now.toDate()),
  };
  const parsed = alertInputSchema.safeParse(input);
  if (!parsed.success) {
    console.warn("Skipping malformed faceBadReference alert input", { input, issues: parsed.error.issues });
    return;
  }

  const ref = db.collection("companies").doc(companyId).collection("alerts").doc(alertId);
  const docData = {
    ...parsed.data,
    severity: ALERT_SEVERITY.faceBadReference,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    occurredAt: now,
    readByDeviceIds: [] as string[],
  };

  let created: AlertDoc;
  try {
    await ref.create(docData);
    created = {
      id: alertId,
      ...parsed.data,
      severity: ALERT_SEVERITY.faceBadReference,
      createdAt: now,
      occurredAt: now,
      readByDeviceIds: [],
    };
  } catch (err) {
    const code = (err as { code?: number | string })?.code;
    if (code !== 6 && code !== "already-exists") {
      console.warn("faceBadReference alert write failed", { companyId, alertId, error: String(err) });
    }
    return; // already flagged for this employee - no new push
  }

  try {
    await sendPushForAlert(created);
  } catch (err) {
    console.warn("Push send failed", { companyId, alertId, error: String(err) });
  }
}

// Deletes the persistent flag outright - called once the reference-photo
// check (functions/src/rekognition.ts) sees a good pfp again, or sees the
// pfp removed entirely. delete() on an id that was never created (no
// flag was ever raised) is a harmless no-op, so callers never need to
// check existence first.
export async function resolveFaceBadReferenceAlert(companyId: string, employeeId: string): Promise<void> {
  const alertId = buildFaceBadReferenceAlertId(employeeId);
  await db
    .collection("companies")
    .doc(companyId)
    .collection("alerts")
    .doc(alertId)
    .delete()
    .catch((err) => {
      console.warn("Failed to resolve faceBadReference alert", { companyId, alertId, error: String(err) });
    });
}

// Update Employee (mobile) - called from updateEmployeeProfile (functions/
// src/updateEmployee.ts) after it writes the employee doc + employeeUpdates
// record. Bypasses createAlertIfNew/ALERT_SEVERITY entirely (same reason
// createOrKeepFaceBadReferenceAlert does): severity here is per-instance
// (computed by the caller from the old-vs-new photo compare), not a fixed
// per-type lookup. id = `empupdate-${updateId}` - already globally unique
// (updateId is a client-generated Firestore auto-id), so unlike every
// dateKey-scoped type above, no employeeId/dateKey composition is needed -
// ref.create() still gives idempotency against a retried callable.
function buildEmployeeUpdatedAlertId(updateId: string): string {
  return `${ALERT_ID_PREFIX.employeeUpdated}-${updateId}`;
}

function employeeUpdatedMessage(changedFields: ("name" | "photo")[]): string {
  const changedName = changedFields.includes("name");
  const changedPhoto = changedFields.includes("photo");
  if (changedName && changedPhoto) return "Name and photo were updated from the app.";
  if (changedPhoto) return "Profile photo was updated from the app.";
  return "Name was updated from the app.";
}

export async function createEmployeeUpdatedAlert(
  companyId: string,
  employeeId: string,
  employeeName: string,
  updateId: string,
  changedFields: ("name" | "photo")[],
  severity: "warning" | "urgent",
  timestamp: admin.firestore.Timestamp
): Promise<void> {
  if (!ALERTS_FEED_ENABLED.value()) return;

  const alertId = buildEmployeeUpdatedAlertId(updateId);
  const input: AlertInput = {
    companyId,
    alertType: "employeeUpdated",
    employeeId,
    employeeName,
    siteId: null,
    siteName: null,
    message: employeeUpdatedMessage(changedFields),
    eventId: null,
    employeeUpdateId: updateId,
    dateKey: localDateKey(timestamp.toDate()),
  };
  const parsed = alertInputSchema.safeParse(input);
  if (!parsed.success) {
    console.warn("Skipping malformed employeeUpdated alert input", { input, issues: parsed.error.issues });
    return;
  }

  const ref = db.collection("companies").doc(companyId).collection("alerts").doc(alertId);
  const docData = {
    ...parsed.data,
    severity,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    occurredAt: timestamp,
    readByDeviceIds: [] as string[],
  };

  let created: AlertDoc;
  try {
    await ref.create(docData);
    created = { id: alertId, ...parsed.data, severity, createdAt: timestamp, occurredAt: timestamp, readByDeviceIds: [] };
  } catch (err) {
    const code = (err as { code?: number | string })?.code;
    if (code !== 6 && code !== "already-exists") {
      console.warn("employeeUpdated alert write failed", { companyId, alertId, error: String(err) });
    }
    return;
  }

  try {
    await sendPushForAlert(created);
  } catch (err) {
    console.warn("Push send failed", { companyId, alertId, error: String(err) });
  }
}

// Update Employee (mobile) - deletes the retained old reference photo from
// Storage. Shared by the scheduled sweep (30-day expiry) and the
// dismiss-triggered early delete below - both just need "delete this path
// if it's still there and mark it gone," so the actual Storage call and
// the employeeUpdates write live here once.
async function deleteRetainedPhoto(
  companyId: string,
  updateId: string,
  oldPhotoPath: string
): Promise<void> {
  const ref = db.collection("companies").doc(companyId).collection("employeeUpdates").doc(updateId);
  try {
    await admin.storage().bucket().file(oldPhotoPath).delete();
  } catch (err) {
    console.warn("Failed to delete retained employee photo", { companyId, updateId, oldPhotoPath, error: String(err) });
  }
  await ref.update({ retainedPhotoDeletedAt: admin.firestore.Timestamp.now() }).catch((err) => {
    console.warn("Failed to mark retained photo deleted", { companyId, updateId, error: String(err) });
  });
}

// Update Employee (mobile) - daily sweep, same per-company-isolated shape
// as checkPeriodicAlerts below. Only ever deletes the Storage blob - the
// employeeUpdates doc itself is a permanent audit record, same as
// clockEvents history.
export const cleanupRetainedEmployeePhotos = onSchedule("every 24 hours", async () => {
  const now = admin.firestore.Timestamp.now();
  const companiesSnap = await db.collection("companies").get();
  for (const companyDoc of companiesSnap.docs) {
    try {
      const dueSnap = await companyDoc.ref
        .collection("employeeUpdates")
        .where("retainedPhotoExpiresAt", "<=", now)
        .where("retainedPhotoDeletedAt", "==", null)
        .get();
      for (const doc of dueSnap.docs) {
        const data = doc.data() as { oldPhotoPath?: string | null };
        if (!data.oldPhotoPath) continue;
        await deleteRetainedPhoto(companyDoc.id, doc.id, data.oldPhotoPath);
      }
    } catch (err) {
      console.warn("Retained photo cleanup failed for company", { companyId: companyDoc.id, error: String(err) });
    }
  }
});

// Update Employee (mobile) - dismissing an employeeUpdated alert (the
// client's existing Ignore button, same alertActions write every other
// type already uses - see useAlertActions.ts) is what triggers deleting
// the retained old photo early, instead of waiting for the 30-day sweep
// above. Isolated in its own try/catch - never blocks or undoes the
// alertAction write that already succeeded.
export const onEmployeeUpdateAlertDismissed = onDocumentCreated(
  "companies/{companyId}/alertActions/{actionId}",
  async (event) => {
    const companyId = event.params.companyId;
    try {
      const data = event.data?.data() as
        | { alertType?: string; status?: string; alertKey?: string }
        | undefined;
      if (!data || data.alertType !== "employeeUpdated" || data.status !== "ignored" || !data.alertKey) return;

      const alertSnap = await db
        .collection("companies")
        .doc(companyId)
        .collection("alerts")
        .doc(data.alertKey)
        .get();
      const employeeUpdateId = (alertSnap.data() as { employeeUpdateId?: string | null } | undefined)
        ?.employeeUpdateId;
      if (!employeeUpdateId) return;

      const updateSnap = await db
        .collection("companies")
        .doc(companyId)
        .collection("employeeUpdates")
        .doc(employeeUpdateId)
        .get();
      const update = updateSnap.data() as
        | { oldPhotoPath?: string | null; retainedPhotoDeletedAt?: unknown }
        | undefined;
      if (!update?.oldPhotoPath || update.retainedPhotoDeletedAt) return;

      await deleteRetainedPhoto(companyId, employeeUpdateId, update.oldPhotoPath);
    } catch (err) {
      console.warn("employeeUpdated dismiss cleanup failed", { companyId, error: String(err) });
    }
  }
);

function getWeekStart(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diffToMonday = day === 0 ? 6 : day - 1;
  d.setDate(d.getDate() - diffToMonday);
  d.setHours(0, 0, 0, 0);
  return d;
}

function toMinimalEvent(doc: FirebaseFirestore.QueryDocumentSnapshot): MinimalClockEvent | null {
  const data = doc.data();
  if (!data || typeof data.employeeId !== "string" || typeof data.type !== "string") return null;
  const validTypes = ["in", "out", "breakStart", "breakEnd"] as const;
  if (!(validTypes as readonly string[]).includes(data.type)) return null;
  return {
    id: doc.id,
    employeeId: data.employeeId,
    type: data.type as (typeof validTypes)[number],
    timestamp: data.timestamp,
    adjustedTimestamp: data.adjustedTimestamp,
  };
}

// One company's slice of the periodic sweep - isolated in its own
// try/catch by the caller so one company's bad data/query failure can
// never take down the sweep for every other company.
async function sweepCompany(companyDoc: FirebaseFirestore.QueryDocumentSnapshot): Promise<void> {
  const companyId = companyDoc.id;
  const ctx = await getCompanyAlertContext(companyId);
  if (!ctx) return;
  const { alerts } = ctx;
  if (!alerts.maxHoursWarning && !alerts.overtimeWarning && !alerts.missedClockOutAlert && !alerts.maxBreakWarning) {
    return;
  }

  const now = new Date();
  const eventsRef = companyDoc.ref.collection("clockEvents");

  // 3-day lookback - enough to find every employee's latest event without
  // scanning full history.
  const lookbackStart = admin.firestore.Timestamp.fromMillis(now.getTime() - 3 * 24 * 60 * 60 * 1000);
  const recentSnap = await eventsRef.where("timestamp", ">=", lookbackStart).orderBy("timestamp", "desc").get();
  const recentEvents = recentSnap.docs.map(toMinimalEvent).filter((e): e is MinimalClockEvent => e !== null);

  const employeeNames = new Map<string, string>();
  recentSnap.docs.forEach((d) => {
    const data = d.data();
    if (typeof data.employeeId === "string" && typeof data.employeeName === "string") {
      employeeNames.set(data.employeeId, data.employeeName);
    }
  });
  const employeeSites = new Map<string, { siteId: string | null; siteName: string | null }>();
  recentSnap.docs.forEach((d) => {
    const data = d.data();
    if (typeof data.employeeId === "string") {
      employeeSites.set(data.employeeId, {
        siteId: typeof data.siteId === "string" ? data.siteId : null,
        siteName: typeof data.siteName === "string" ? data.siteName : null,
      });
    }
  });

  const latestByEmployee = new Map<string, MinimalClockEvent>();
  for (const event of recentEvents) {
    const existing = latestByEmployee.get(event.employeeId);
    const eventMs = effectiveDate(event)?.getTime() ?? 0;
    const existingMs = existing ? effectiveDate(existing)?.getTime() ?? 0 : -1;
    if (!existing || eventMs > existingMs) {
      latestByEmployee.set(event.employeeId, event);
    }
  }

  const currentlyActive = Array.from(latestByEmployee.values()).filter((e) => deriveStatus(e.type) !== "out");
  const currentlyOnBreak = currentlyActive.filter((e) => deriveStatus(e.type) === "break");

  // Break Over Limit
  if (alerts.maxBreakWarning) {
    for (const event of currentlyOnBreak) {
      const d = effectiveDate(event);
      if (!d) continue;
      const elapsedMinutes = (now.getTime() - d.getTime()) / (1000 * 60);
      if (elapsedMinutes < alerts.maxBreakMinutes) continue;
      const employeeName = employeeNames.get(event.employeeId) ?? "An employee";
      const site = employeeSites.get(event.employeeId);
      await maybeCreateAndPush(
        {
          companyId,
          alertType: "breakTooLong",
          employeeId: event.employeeId,
          employeeName,
          siteId: site?.siteId ?? null,
          siteName: site?.siteName ?? null,
          message: "Break ran too long",
          eventId: event.id,
          employeeUpdateId: null,
          dateKey: localDateKey(d),
        },
        admin.firestore.Timestamp.now()
      );
    }
  }

  // Max Hours - counted from the open shift's start (its clock-in), so an
  // overnight shift counts too (Employee App Phase 7 fix: before, only a
  // shift whose LATEST event was today counted, so overnight workers never
  // got it). dateKey = the shift start's day: for a day shift that is
  // today, so the alert id is exactly what it always was and nothing
  // re-fires. The employee also gets their own alert, once per shift.
  //
  // Overtime ON (Task 1, decision 4): the COMBINED day total instead - the
  // day's closed shifts (Automatic Break once per day) plus the open shift
  // up to now, the day being the open shift's start day in the company
  // time zone. Fires once per employee per day (company alert and the
  // employee's own alert). Same "Warning at" number.
  if (alerts.maxHoursWarning && ctx.overtime.enabled) {
    for (const event of currentlyActive) {
      const employeeEvents = recentEvents.filter((e) => e.employeeId === event.employeeId);
      const shifts = shiftsFromClockEvents(employeeEvents, now.getTime());
      const open = shifts.find((sh) => sh.endMs === null);
      if (!open) continue;
      const result = computeOvertime(shifts, ctx.overtime, NO_RATES, { nowMs: now.getTime() });
      const openDay = overtimeDayKey(open.startMs, ctx.overtime.timeZone);
      const day = result.days.find((dd) => dd.dayKey === openDay);
      const workedHours = day ? hoursOf(day.workedMs) : 0;
      if (workedHours < alerts.maxHoursThreshold) continue;
      const employeeName = employeeNames.get(event.employeeId) ?? "An employee";
      const site = employeeSites.get(event.employeeId);
      await maybeCreateAndPush(
        {
          companyId,
          alertType: "maxHours",
          employeeId: event.employeeId,
          employeeName,
          siteId: site?.siteId ?? null,
          siteName: site?.siteName ?? null,
          message: "Worked too many hours today",
          eventId: event.id,
          employeeUpdateId: null,
          dateKey: openDay,
        },
        admin.firestore.Timestamp.now()
      );
      await sendEmployeeAlert({
        companyId,
        employeeId: event.employeeId,
        key: `${event.employeeId}-${openDay}`,
        shiftId: open.id,
        ...maxHoursDayText(workedHours, alerts.maxHoursThreshold),
      });
    }
  }
  if (alerts.maxHoursWarning && !ctx.overtime.enabled) {
    for (const event of currentlyActive) {
      const employeeEvents = recentEvents.filter((e) => e.employeeId === event.employeeId);
      const shiftStart = openShiftStart(employeeEvents);
      const d = shiftStart ? effectiveDate(shiftStart) : null;
      if (!shiftStart || !d) continue;
      const workedHours = getAccumulatedWorkedMs(employeeEvents, now) / (1000 * 60 * 60);
      if (workedHours < alerts.maxHoursThreshold) continue;
      const employeeName = employeeNames.get(event.employeeId) ?? "An employee";
      const site = employeeSites.get(event.employeeId);
      await maybeCreateAndPush(
        {
          companyId,
          alertType: "maxHours",
          employeeId: event.employeeId,
          employeeName,
          siteId: site?.siteId ?? null,
          siteName: site?.siteName ?? null,
          message: "Worked too many hours today",
          eventId: event.id,
          employeeUpdateId: null,
          dateKey: localDateKey(d),
        },
        admin.firestore.Timestamp.now()
      );
      await sendEmployeeAlert({
        companyId,
        employeeId: event.employeeId,
        key: shiftStart.id,
        shiftId: shiftStart.id,
        ...maxHoursText(workedHours, alerts.maxHoursThreshold),
      });
    }
  }

  // Missed Clock Out
  if (alerts.missedClockOutAlert) {
    for (const event of currentlyActive) {
      const d = effectiveDate(event);
      if (!d || localDateKey(d) === localDateKey(now)) continue;
      const employeeName = employeeNames.get(event.employeeId) ?? "An employee";
      const site = employeeSites.get(event.employeeId);
      await maybeCreateAndPush(
        {
          companyId,
          alertType: "missedClockOut",
          employeeId: event.employeeId,
          employeeName,
          siteId: site?.siteId ?? null,
          siteName: site?.siteName ?? null,
          message: "Missed clock-out",
          eventId: event.id,
          employeeUpdateId: null,
          dateKey: localDateKey(d),
        },
        admin.firestore.Timestamp.now()
      );
    }
  }

  // Employee App Phase 7 - the employee's own end-of-day alerts, both behind
  // the "Missed clock out alert" toggle (its delay is still clocked in's
  // delay) and both only with a real business close time. Once per shift
  // each (alert id). Employees only - supervisors get nothing new here.
  const closeMinutes = ctx.businessHoursCloseMinutes;
  if (alerts.missedClockOutAlert && closeMinutes !== null) {
    const delayMinutes = Number(alerts.missedClockOutMinutes);
    for (const event of currentlyActive) {
      const shiftStart = openShiftStart(recentEvents.filter((e) => e.employeeId === event.employeeId));
      const d = shiftStart ? effectiveDate(shiftStart) : null;
      if (!shiftStart || !d) continue;
      const due = { shiftStartMs: d.getTime(), nowMs: now.getTime(), closeMinutes };
      const base = { companyId, employeeId: event.employeeId, key: shiftStart.id, shiftId: shiftStart.id };
      if (shiftEndingDue(due)) {
        await sendEmployeeAlert({ ...base, ...shiftEndingText(closeMinutes) });
      }
      if (stillClockedInDue({ ...due, delayMinutes })) {
        await sendEmployeeAlert({ ...base, ...stillClockedInText(closeMinutes, delayMinutes) });
      }
    }
  }

  // Overtime ON (Task 1): same weekly threshold and the same once-per-
  // employee-per-week alert + employee alert, but the week follows the
  // company's "Week starts on" in the company time zone and hours come
  // from the shared overtime function (Automatic Break once per day, open
  // shift up to now). Weekly overtime after = 0 means weekly OT is off, so
  // no weekly warning. Decision 22: also a DAILY warning when the day's
  // worked hours pass "Daily overtime after" (> 0), max once per employee
  // per day - only for today and for the day of a still-open shift.
  if (
    alerts.overtimeWarning &&
    ctx.overtime.enabled &&
    (ctx.overtime.weeklyThresholdHours > 0 || ctx.overtime.dailyThresholdHours > 0)
  ) {
    const ot = ctx.overtime;
    const todayKey = overtimeDayKey(now.getTime(), ot.timeZone);
    const weekKey = overtimeWeekKey(todayKey, ot.weekStartsOn);
    // A day of margin before the week start covers any US time zone.
    const queryStart = admin.firestore.Timestamp.fromMillis(Date.parse(`${weekKey}T00:00:00Z`) - 24 * 60 * 60 * 1000);
    const weekSnap = await eventsRef.where("timestamp", ">=", queryStart).orderBy("timestamp", "asc").get();
    const weekEvents = weekSnap.docs.map(toMinimalEvent).filter((e): e is MinimalClockEvent => e !== null);
    const byEmployee = new Map<string, MinimalClockEvent[]>();
    for (const event of weekEvents) {
      const list = byEmployee.get(event.employeeId) ?? [];
      list.push(event);
      byEmployee.set(event.employeeId, list);
    }
    for (const [employeeId, empEvents] of byEmployee) {
      const shifts = shiftsFromClockEvents(empEvents, now.getTime());
      const result = computeOvertime(shifts, ot, NO_RATES, { nowMs: now.getTime() });
      const employeeName = employeeNames.get(employeeId) ?? "An employee";

      if (ot.dailyThresholdHours > 0) {
        const open = shifts.find((sh) => sh.endMs === null);
        const openDay = open ? overtimeDayKey(open.startMs, ot.timeZone) : null;
        for (const day of result.days) {
          if (day.dayKey !== todayKey && day.dayKey !== openDay) continue;
          const dayHours = hoursOf(day.workedMs);
          if (dayHours <= ot.dailyThresholdHours || day.shiftIds.length === 0) continue;
          await maybeCreateAndPush(
            {
              companyId,
              alertType: "overtime",
              employeeId,
              employeeName,
              siteId: null,
              siteName: null,
              message: overtimeAlertMessage(employeeName, dayHours),
              eventId: day.shiftIds[0],
              employeeUpdateId: null,
              dateKey: day.dayKey,
            },
            admin.firestore.Timestamp.now()
          );
          await sendEmployeeAlert({
            companyId,
            employeeId,
            key: `${employeeId}-day-${day.dayKey}`,
            shiftId: null,
            ...overtimeDayText(dayHours, ot.dailyThresholdHours),
          });
        }
      }

      if (ot.weeklyThresholdHours <= 0) continue;
      const hours = hoursOf(result.days.filter((dd) => dd.weekKey === weekKey).reduce((sum, dd) => sum + dd.workedMs, 0));
      if (hours <= ot.weeklyThresholdHours) continue;
      await maybeCreateAndPush(
        {
          companyId,
          alertType: "overtime",
          employeeId,
          employeeName,
          siteId: null,
          siteName: null,
          message: overtimeAlertMessage(employeeName, hours),
          eventId: null,
          employeeUpdateId: null,
          dateKey: weekKey,
        },
        admin.firestore.Timestamp.now()
      );
      await sendEmployeeAlert({
        companyId,
        employeeId,
        key: `${employeeId}-${weekKey}`,
        shiftId: null,
        ...overtimeText(hours, ot.weeklyThresholdHours),
      });
    }
  }

  // Overtime - separate weekly-scoped query, same accumulation logic as
  // useDashboardStatus.ts's loadWeeklyHours. (Overtime toggle OFF: exactly
  // as before; only the alert text is the new "{Name} has reached
  // overtime ({X}h)".)
  if (alerts.overtimeWarning && !ctx.overtime.enabled) {
    const weekStart = getWeekStart(now);
    const weekStartTs = admin.firestore.Timestamp.fromDate(weekStart);
    const weekSnap = await eventsRef.where("timestamp", ">=", weekStartTs).orderBy("timestamp", "asc").get();
    const weekEvents = weekSnap.docs.map(toMinimalEvent).filter((e): e is MinimalClockEvent => e !== null);

    const byEmployee = new Map<string, MinimalClockEvent[]>();
    for (const event of weekEvents) {
      const list = byEmployee.get(event.employeeId) ?? [];
      list.push(event);
      byEmployee.set(event.employeeId, list);
    }

    const weekKey = localDateKey(weekStart);
    for (const [employeeId, empEvents] of byEmployee) {
      const sorted = [...empEvents].sort((a, b) => (effectiveDate(a)?.getTime() ?? 0) - (effectiveDate(b)?.getTime() ?? 0));
      // Overtime is measured after Auto Break's deduction, applied per
      // shift so a still-open shift (no clock-out yet) never has it
      // deducted early - only each already-closed shift this week does.
      const segments = splitShiftSegments(sorted, now.getTime());
      const totalNetMs = segments.reduce((sum, seg) => {
        const { netMs } = applyAutoBreak(
          seg.grossMs,
          seg.breakMs,
          seg.hasClockOut,
          ctx.automaticBreakMinutes,
          ctx.minimumShiftHours
        );
        return sum + netMs;
      }, 0);
      const hours = totalNetMs / (1000 * 60 * 60);
      if (hours <= ctx.weeklyOvertimeThreshold) continue;
      const employeeName = employeeNames.get(employeeId) ?? "An employee";
      await maybeCreateAndPush(
        {
          companyId,
          alertType: "overtime",
          employeeId,
          employeeName,
          siteId: null,
          siteName: null,
          message: overtimeAlertMessage(employeeName, hours),
          eventId: null,
          employeeUpdateId: null,
          dateKey: weekKey,
        },
        admin.firestore.Timestamp.now()
      );
      await sendEmployeeAlert({
        companyId,
        employeeId,
        key: `${employeeId}-${weekKey}`,
        shiftId: null,
        ...overtimeText(hours, ctx.weeklyOvertimeThreshold),
      });
    }
  }
}

// Runs the launch alert set that can't be determined from a single clock
// event (breakTooLong, maxHours, overtime, missedClockOut all depend on
// elapsed time or headcount) - lateClockIn/earlyClockOut are handled
// inline by the two functions above instead. Kill switch is checked once,
// globally, before touching any company. Each company is fully isolated:
// a bad company doc or a failed query logs and moves on, never aborts the
// rest of the sweep.
//
// Audit 12/02: companies run 5 at a time (was one after another, so at 50+
// companies the 60 s default timeout cut the sweep and the last companies
// never got alerts), with a 540 s timeout. No lock is needed: 540 s is
// shorter than the 15-minute schedule, and even an overlapping run can't
// double-alert - every alert / employee alert is a create() on a
// deterministic id, and a push is only sent when that create succeeds.
// A run stops starting companies after its budget; the start point rotates
// every run, so a company is never always the one left out.
const ALERT_SWEEP_PARALLEL = 5;
const ALERT_SWEEP_BUDGET_MS = 480 * 1000;
const ALERT_SWEEP_EVERY_MS = 15 * 60 * 1000;

export async function checkPeriodicAlertsRun(nowMs: number = Date.now(), budgetMs: number = ALERT_SWEEP_BUDGET_MS): Promise<{ swept: number; failed: number; skipped: number }> {
  const deadlineMs = Date.now() + budgetMs;
  const companiesSnap = await db.collection("companies").get();
  const docs = [...companiesSnap.docs].sort((a, b) => (a.id < b.id ? -1 : 1));
  const start = docs.length ? Math.floor(nowMs / ALERT_SWEEP_EVERY_MS) % docs.length : 0;
  const ordered = [...docs.slice(start), ...docs.slice(0, start)];
  let swept = 0;
  let failed = 0;
  let skipped = 0;
  await mapLimit(ordered, ALERT_SWEEP_PARALLEL, async (companyDoc) => {
    if (Date.now() >= deadlineMs) {
      skipped++;
      return;
    }
    try {
      await sweepCompany(companyDoc);
      swept++;
    } catch (err) {
      failed++;
      console.warn("Alert sweep failed for company", { companyId: companyDoc.id, error: String(err) });
    }
  });
  if (skipped || failed) console.warn("Alert sweep finished with companies left out", { swept, failed, skipped });
  return { swept, failed, skipped };
}

export const checkPeriodicAlerts = onSchedule({ schedule: "every 15 minutes", timeoutSeconds: 540, memory: "512MiB" }, async () => {
  if (!ALERTS_FEED_ENABLED.value()) return;
  await checkPeriodicAlertsRun();
});

// Offline employee create/PIN edit (mobile): the PIN the phone handed out
// offline was already taken by the time it synced, so the server assigned a
// new one. Written straight through createAlertIfNew (same as autoClockOut's
// alert) rather than behind ALERTS_FEED_ENABLED - an admin
// has to learn the employee's real PIN somewhere, so this is not a beta
// feed item. Never throws: a failed alert write must not fail the sync.
export async function createPinChangedAlert(
  companyId: string,
  employeeId: string,
  employeeName: string,
  newPin: string,
  operationId: string,
  occurredAt: Timestamp
): Promise<void> {
  try {
    await createAlertIfNew(
      {
        companyId,
        alertType: "pinChanged",
        employeeId,
        employeeName,
        siteId: null,
        siteName: null,
        message: `Offline PIN for ${employeeName} was a duplicate and changed to ${newPin}`,
        eventId: operationId,
        employeeUpdateId: null,
        dateKey: localDateKey(occurredAt.toDate()),
      },
      occurredAt
    );
  } catch (err) {
    console.warn("pinChanged alert write failed", { companyId, employeeId, error: String(err) });
  }
}
