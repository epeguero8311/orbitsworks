import type { CaptureIssue } from "./captureIssues";
import type { Timestamp } from "firebase/firestore";

export interface JobSite {
  id: string;
  name: string;
  address?: string;
  active: boolean;
  // Set from a picked Google Places autocomplete suggestion (Pro only -
  // see AddressAutocomplete.tsx and app/api/places/details/route.ts) so
  // onClockEventCreated can compute distanceFromSiteM on each clock event.
  // Sites created before this feature, or whose address was never
  // re-picked, simply have neither field - distance just doesn't show for
  // them (see ClockEvent below).
  lat?: number;
  lng?: number;
  geocodedAddress?: string;
  // The Google Places place ID the address was picked from. Only present
  // for addresses picked via autocomplete - a legacy typed address (or one
  // that's never been re-picked) has no placeId even if it does have
  // lat/lng from the old Mapbox-based geocoding.
  placeId?: string;
  // How close a clock event's coordinates must be to count as "on site"
  // (see classifySiteProximity in lib/geo.ts). Editable via the Sites
  // geofence toggle (Pro only - see requireGeofence below); sites without
  // it set just use DEFAULT_SITE_RADIUS_METERS.
  radiusMeters?: number;
  // Admin-facing unit radiusMeters was entered/is displayed in - purely
  // for redisplay in the edit form, never used for distance math.
  radiusUnit?: "ft" | "mi";
  // Pro only. When true, address/lat/lng/radiusMeters must be set (see
  // lib/validators/site.ts). It never blocks anything: it flags a clock-in
  // outside the radius (geofenceStatus) and, for Employee App shifts
  // (Phase 8), flags leaving the radius during the shift (SiteExit). The
  // Sites page and the crew code modal both edit it on the site itself.
  requireGeofence?: boolean;
}

export interface RateHistoryEntry {
  rate: number;
  effectiveFrom: string;
}

export interface Job {
  id: string;
  name: string;
  hourlyRate: number;
  active: boolean;
  // Ordered oldest-first. Seeded with a single entry (current hourlyRate,
  // effectiveFrom the job's creation date) the first time a rate change
  // goes through the "Effective from" prompt - jobs saved before that
  // never had a rate change and have no history until they get one.
  // Analytics resolves a past date's rate from here instead of the live
  // hourlyRate, so a raise today can't rewrite yesterday's cost.
  rateHistory?: RateHistoryEntry[];
  // Overtime (Task 1): optional fixed overtime $/hr for this title. When
  // set it REPLACES the company multiplier for this job; null/undefined =
  // hourlyRate x overtimeMultiplier. Has its own effective-dated history,
  // same idea as rateHistory (see lib/jobOvertimeRate.ts).
  overtimeRate?: number | null;
  overtimeRateHistory?: OvertimeRateHistoryEntry[];
}

// ---- Scheduling V1 (docs/scheduling-v1-plan.md) ----
// companies/{companyId}/shifts/{shiftId} - one planned shift. Written by the
// website only, by admins with the Scheduling permission (firestore.rules
// validShift); every admin/owner of the company can read them (decision 2:
// read-only view without the permission). Days and minutes are in the
// company time zone (decision 8). Overnight: end > 1440 and the shift
// belongs to `day`, the day it starts.
// Planned break choices: none / 15m / 30m / 45m / 1h / 1.5h / 2h
// (SHIFT_BREAK_MINUTES in lib/validators/shift.ts lists them).
export type ShiftBreakMinutes = 0 | 15 | 30 | 45 | 60 | 90 | 120;

export interface Shift {
  id: string;
  companyId: string;
  employeeId: string;
  siteId: string;
  // The job (Titles & Pay) this shift is paid as. Defaults to the employee's
  // main job; null = no title (employee on a custom rate).
  jobId: string | null;
  day: string; // YYYY-MM-DD, the day the shift starts
  start: number; // minutes from midnight, 0..1439
  end: number; // minutes from midnight of `day`, start+1 .. start+1440
  breakMin: ShiftBreakMinutes; // planned break - expected only, never enforced
  // Shared by every shift made by one "Repeat" add, so edit/delete can offer
  // "This and following". null/absent = a one-off shift.
  repeatGroupId?: string | null;
  createdBy: string; // uid
  updatedBy: string; // uid
  createdAt: Timestamp;
  updatedAt: Timestamp;
  // Soft delete (Dec 2): the doc is kept, marked with who + when. A deleted
  // shift still shows on the Schedule (striped) but counts for nothing:
  // totals, hours, Issues, punch matching, alerts, copy, PDF. No undo.
  deletedAt?: Timestamp | null;
  deletedBy?: string | null; // uid
  deletedByName?: string | null;
}

// One entry per Overtime rate change on a title. overtimeRate null = the
// title had no fixed OT rate from that date (multiplier applied).
export interface OvertimeRateHistoryEntry {
  overtimeRate: number | null;
  effectiveFrom: string;
}

export interface Subcontractor {
  id: string;
  name: string;
  contactName?: string;
  email?: string;
  phone?: string;
  address?: string;
  active: boolean;
}

export interface SubcontractorAssignmentRecord {
  previousSubcontractorId: string | null;
  previousSubcontractorName: string | null;
  newSubcontractorId: string | null;
  newSubcontractorName: string | null;
  changedByUid: string;
  changedByName: string;
  changedAt: Timestamp;
  reason?: string;
}

// ---- Face Verification (Pro) ----
//
// Both written server-only (functions/src/rekognition.ts, Admin SDK) -
// firestore.rules denies these keys to every client write. Unrelated to
// Employee.faceStatus below, which was staged for a different (Collections/
// enrollment-based) design that was never built - this feature does its
// own 1:1 CompareFaces check per clock event instead and never reads
// faceStatus.
export type FaceCheckStatus = "match" | "mismatch" | "noFace";

export interface FaceCheck {
  status: FaceCheckStatus;
  similarity: number | null; // best score 0-100, null when noFace
  threshold: number; // cutoff used at check time (FACE_MATCH_THRESHOLD)
  referencePhotoUrl: string; // the employee pfp used for this check
  facesInTarget: number; // faces detected in the clock photo
  checkedAt: Timestamp;
}

// Set on the employee doc when their pfp has no usable face - checks are
// skipped (no AWS call) while employee.photoUrl still matches
// faceReference.photoUrl, so a bad photo only costs one AWS call until
// it's replaced.
export interface FaceReferenceState {
  status: "bad";
  photoUrl: string; // the exact pfp that was bad
  reason: string; // e.g. "noFace", "multipleFaces", "InvalidParameterException"
  flaggedAt: Timestamp;
}

export interface Employee {
  id: string;
  name: string;
  jobId?: string | null;
  jobTitle?: string;
  assignedSiteIds: string[];
  photoUrl?: string;
  hourlyRate?: number;
  phone?: string;
  dob?: string;
  isSupervisor?: boolean;
  isAdmin?: boolean;
  linkedUserId?: string;
  // Denormalized from users/{linkedUserId}.email at acceptInvite time so
  // the Edit Employee modal can always show who a supervisor/admin's
  // login belongs to without an extra read. Unset for employees who were
  // never invited (plain, or PIN-only supervisor with no login).
  email?: string;
  active: boolean;
  // Being removed from the employee doc (prod-readiness item 7): the
  // Employees page fills it from getEmployeePins (lib/hooks/useEmployeePins.ts).
  pin?: string;
  // Per-field edit times; every PIN write sets fieldEditedAt.pin.
  fieldEditedAt?: { pin?: { toMillis(): number } };
  subcontractorId?: string | null;
  subcontractorName?: string | null;
  subcontractorHistory?: SubcontractorAssignmentRecord[];
  // Denormalized by onClockEventCreated (functions/src/index.ts) so status
  // is readable without a live clockEvents query - same field the mobile
  // app uses for offline status.
  lastEventType?: "in" | "out" | "breakStart" | "breakEnd";
  // Set by createEmployee (functions/src/createEmployee.ts) when an employee
  // is created from the mobile app's Create Employee flow - unset for every
  // employee created any other way. Staged for a Collections/enrollment-
  // based face feature that was never built - Face Verification (Pro)
  // above is a different, unrelated design and never reads this field.
  faceStatus?: "not_enrolled" | "enrolled";
  // Only meaningful when jobId is unset (custom rate) - see Job.rateHistory
  // for the job-linked equivalent. Same seed-on-first-edit behavior.
  rateHistory?: RateHistoryEntry[];
  // Face Verification (Pro). Absent means "fine/unchecked" - only present
  // while the pfp currently on file has no usable face. Server-written
  // only (functions/src/rekognition.ts).
  faceReference?: FaceReferenceState;
  // "Remove photo" (website, admin/owner - functions/src/facePhotos.ts
  // removeEmployeePhoto). Server-written only. Face checks are skipped
  // while there is no photoUrl and resume when a new photo is added; these
  // two stay as the record of who removed the old one and when.
  facePhotoRemovedAt?: Timestamp;
  facePhotoRemovedByUid?: string;
  // Update Employee (mobile) - set by updateEmployeeProfile (functions/src/
  // updateEmployee.ts) whenever a supervisor/admin edits name/photo from the
  // app. lastUpdateId is the idempotency marker (mirrors createEmployee's
  // matching-field replay check, just keyed on the client-generated updateId
  // instead) - never read by the client beyond that replay check.
  updatedByUid?: string;
  updatedAt?: Timestamp;
  updatedByDeviceId?: string | null;
  lastUpdateId?: string;
  // ---- Employee App (self-service) ----
  // All three are server-written only (functions/src/employeeAccess.ts,
  // Admin SDK) - firestore.rules denies them to every client write,
  // including admins. appAccess is the single source of truth for "this
  // employee has an employee-app login" - the gray Employee tag is derived
  // as appAccess && !isSupervisor && !isAdmin. It stays true after a
  // promotion (same login, role changes), which is also what lets
  // setEmployeeRole demote back to the "employee" role instead of the
  // legacy "supervisor" floor. linkedUserId/email are reused as-is for the
  // login link, same as supervisors.
  appAccess?: boolean;
  // Task 5: this record is a Kiosk (shared wall iPad), not a person.
  // Server-written only (setEmployeeRole / acceptInvite). Never counted,
  // never in any employee list but the Team page (lib/kiosk.ts).
  kiosk?: boolean;
  // Task 5 v2 (A): the website account-type radio (lib/accountType.ts).
  appType?: "employee" | "supervisor" | "kiosk" | "none";
  // Employee App "Delete account" (functions/src/employeeAccount.ts
  // deleteMyEmployeeAccount). Server-written only. Set when the employee
  // deleted their own app login: the row stays (deactivated) as the
  // employer's record, with its clock events and face results, and the
  // website tags it "Deleted app account". Never cleared - an admin can
  // reactivate the row, but the app login is gone for good.
  appAccountDeletedAt?: Timestamp;
  // Absent means "admin" - every employee created before this feature.
  joinedVia?: EmployeeJoinedVia;
  // Set only when joinedVia is "qr" - the JoinCode's stable codeId (kept
  // across regenerate), never its token: the employee can read this doc.
  joinCodeId?: string | null;
  // Set only when joinedVia is "invite" - the EmployeeInvite's stable
  // inviteId, never its token (same reason as joinCodeId).
  employeeInviteId?: string | null;
  // QR sign-up only (functions/src/joinCompany.ts, server-written): ids of
  // existing employees in this company with the same name + dob. A flag
  // for the Employees page - sign-up is never blocked by it.
  possibleDuplicateOf?: string[];
  duplicateFlaggedAt?: Timestamp;
  // Phase 9 (H4 a): an admin looked and said "not a duplicate"
  // (dismissDuplicateFlag, server-written only). possibleDuplicateOf /
  // duplicateFlaggedAt are removed then; the old ids and who dismissed it
  // stay here for the record.
  dismissedDuplicateOf?: string[];
  duplicateDismissedAt?: Timestamp;
  duplicateDismissedByUid?: string;
  duplicateDismissedByName?: string;
  // Server-written by employeeClockPunch (functions/src/employeeClock.ts)
  // in the same transaction as each Employee App punch, so two punches for
  // one employee can never both pass the state check. Not read by any UI.
  lastPunchRequestId?: string;
  lastPunchAt?: Timestamp;
}

// companies/{companyId}/employeeConsents/{employeeId} - server-only (no
// client access in firestore.rules). Proof of consent; never holds face
// data, and is kept after face data is deleted (faceDataDeletedAt).
export interface EmployeeConsentRecord {
  uid: string;
  employeeId: string;
  companyId: string;
  // QR sign-up: the code's codeId. Email invite: null.
  joinCodeId: string | null;
  // Email invite: the invite's inviteId (never the token). QR: unset.
  employeeInviteId?: string | null;
  privacyPolicyVersion: string;
  privacyAcceptedAt: Timestamp;
  biometricConsentVersion: string;
  biometricConsentAt: Timestamp;
  source: "qrSignup" | "emailInvite";
  faceDataDeletedAt: Timestamp | null;
  // photoRemoved = an admin used "Remove photo" (removeEmployeePhoto);
  // accountDeleted = the employee deleted their own Employee App account.
  faceDataDeletedReason?: "employeeDeleted" | "signupRolledBack" | "coreDowngrade" | "photoRemoved" | "accountDeleted";
}

// "invite" = Phase 3B email invite.
export type EmployeeJoinedVia = "admin" | "qr" | "invite";

// ---- Employee App email invites (Phase 3B) ----
// employeeInvites/{token} - server-written only (functions/src/
// employeeInviteTypes.ts has the server copy; keep both in sync by hand).
// The doc id is the secret link token ({site}/i/{token}); admins/owners of
// the company can read it for Copy link.
export type EmployeeInviteStatus = "pending" | "accepted" | "revoked";
// "expired" is never stored: pending + expiresAt in the past.
export type EmployeeInviteDisplayStatus = EmployeeInviteStatus | "expired";
export type EmployeeInviteKind = "existingEmployee" | "newPerson";

export interface EmployeeInvite {
  id: string; // the token (doc id)
  inviteId: string;
  companyId: string;
  kind: EmployeeInviteKind;
  email: string;
  // existingEmployee: the row being linked. newPerson: null until
  // accepted, then the row it created.
  employeeId: string | null;
  // existingEmployee: the row's name when the invite was sent. newPerson:
  // the name the admin typed (null on invites sent before that existed).
  employeeName: string | null;
  // newPerson only; null = no site until an admin assigns one.
  siteId: string | null;
  status: EmployeeInviteStatus;
  invitedByUid: string;
  createdAt: Timestamp | null;
  expiresAt: Timestamp;
  acceptedAt: Timestamp | null;
  acceptedByUid: string | null;
  revokedAt: Timestamp | null;
  revokedByUid: string | null;
  emailStatus: "pending" | "sent" | "failed";
  emailSentAt: Timestamp | null;
  emailError: string | null;
  lastEmailAttemptAt: Timestamp | null;
  resendCount: number;
}

export interface Invite {
  id: string;
  email: string;
  companyId: string;
  role: "supervisor" | "admin" | "kiosk";
  assignedSiteIds: string[];
  invitedByUid: string;
  // Set only when this invite promotes an existing employee record in
  // place (Edit Employee modal's Supervisor access toggle) rather than
  // creating a brand new one - see acceptInvite in functions/src/company.ts.
  linkExistingEmployeeId?: string;
  // The employee's existing name, snapshotted at invite time - set
  // alongside linkExistingEmployeeId only. acceptInvite in
  // functions/src/company.ts uses this as the authoritative name instead
  // of trusting whatever the invitee typed on /join. Fresh invites (no
  // linkExistingEmployeeId) never set this - the name is unknown until
  // the invitee types it in on /join, and that client-typed value is
  // trusted (there's no prior record to snapshot from).
  name?: string;
  status: "pending" | "accepted";
  acceptedByUid?: string;
  createdAt?: Timestamp | null;
  emailStatus: "pending" | "sent" | "failed";
  emailSentAt?: Timestamp | null;
  emailError?: string | null;
  lastEmailAttemptAt?: Timestamp | null;
}

export interface ClockEventAdjustment {
  fieldChanged: "timestamp" | "employeeId";
  previousValue: Timestamp | string;
  newValue: Timestamp | string;
  changedByUid: string;
  changedByName: string;
  changedAt: Timestamp;
  reason?: string;
}

// reassignClockSession callable (Timesheet Approvals > Session review):
// moves EVERY event of one session (clock-in, breaks, clock-out) to another
// employee in one all-or-nothing write. Validated server-side in
// functions/src/sessionReassignValidators.ts.
export interface ReassignClockSessionInput {
  clockInEventId: string;
  newEmployeeId: string;
  reason?: string;
}

export interface ClockEvent {
  id: string;
  // Declined (12/08): copied onto the CLOCK-IN by setApprovalStatus for the
  // Employee App (it can't read timesheetApprovals). false after a restore.
  declined?: boolean;
  declineReason?: string;
  employeeId: string;
  employeeName: string;
  siteId: string | null;
  siteName: string;
  type: "in" | "out" | "breakStart" | "breakEnd";
  source:
    | "faceMatch"
    | "pin"
    | "supervisorOverride"
    | "adminManual"
    | "autoClockOut"
    | "supervisorPin"
    | "autoBreakEnd"
    | "employeeDeactivated"
    | "tempLink"
    // Employee App - an employee clocking themselves in/out/break from
    // their own phone. firestore.rules only lets the "employee" role write
    // this source, and only for its own employeeId.
    | "employeeApp"
    // Task 5: a shared Kiosk iPad (kioskPunch, server-written only).
    | "kiosk";
  // Admin/system text (manual entries, "Clocked out from alert", auto
  // clock-out). Never the employee's own words - see employeeComment.
  note?: string;
  // The employee's optional comment on THIS clock event, typed on the
  // camera screen (e.g. why they're late on a clock-in, or why they're
  // leaving early on a clock-out). Only ever on type "in"/"out", 1-500
  // chars, written once at creation and never edited (firestore.rules).
  // Absent on every event from older app builds and every other source.
  employeeComment?: string;
  photoUrl?: string;
  // Mobile sync (app versions after 1.1.2): the event doc is written
  // first and its photo attached a moment later. photoPending is true
  // until photoUrl arrives. photoMissing means the photo was taken but
  // lost on the phone before it could upload. Both absent on older
  // events and on sources that never take a photo. See photoStatus()
  // in lib/clockStatus.ts.
  photoPending?: boolean;
  photoMissing?: boolean;
  // Raw device coordinates, captured client-side (mobile app / temp link
  // page) alongside the photo - never blocks a clock event on failure.
  // undefined means this event predates the Geolocation feature (or is a
  // source that never captures location, e.g. adminManual/autoClockOut);
  // null means the feature ran but no fix was available (permission
  // denied, GPS timeout). locationAddress/distanceFromSiteM are filled in
  // once, server-side, by onClockEventCreated - never re-computed after.
  location?: { lat: number; lng: number } | string | null;
  locationAccuracyM?: number | null;
  // Employee App Phase 6: when the phone got this fix (phone clock, ms).
  // Only on employeeApp punches. Every plan saves an employeeApp punch's
  // location (null = no fix, or a fix too far from the punch time).
  locationFixAtMs?: number | null;
  locationAddress?: string;
  distanceFromSiteM?: number | null;
  // Geofencing (Pro) Part 3 - set once, server-side, by onClockEventCreated
  // (functions/src/clockEvents.ts), same "client never computes this"
  // pattern as distanceFromSiteM. Absent whenever the event's site wasn't
  // geofenced (or predates this feature) - Part 4's UI treats that as
  // "show nothing extra", never as a third status to render.
  geofenceStatus?: "inside" | "outside";
  // Geofencing (Pro) auto site detection - set once, server-side, by
  // onClockEventCreated whenever it overwrote this event's siteId/siteName
  // with what it actually detected (siteCorrected), or when the detected
  // site differs from the employee's own assignedSiteIds (siteMismatch,
  // clock-ins only - info-only, never blocks). Both absent for any event
  // that predates this feature, or whose company has no fenced sites.
  siteCorrected?: boolean;
  siteMismatch?: boolean;
  // True whenever auto-detection resolved this event's site at all
  // (matched or not) rather than a client-side site picker - drives the
  // "Auto-detected" tag in Time Tracking. Flips to false once an admin
  // manually assigns a site via assignSessionSite.
  siteAutoDetected?: boolean;
  // Employee App Phase 4: queued is true when the punch was saved on the
  // phone (offline or slow signal) and sent later. `timestamp` is then the
  // time the employee made the punch on the phone, not when it reached the
  // server (that is createdAt). syncedLate is true only when it reached the
  // server 5+ minutes after that time - it drives the "Synced late" tag.
  queued?: boolean;
  syncedLate?: boolean;
  // Employee App: the phone's own clock was 2+ min wrong when the punch was
  // made (see functions/src/employeeClockQueued.ts). The event time never
  // trusts it for a fast sync. Field only for now - website tag in Phase 10.
  phoneClockOff?: boolean;
  // Employee App Phase 5: a queued punch made with the PIN that was right
  // at its time, which an admin changed before it synced (EmployeePinHistory).
  // Field only, no website tag yet.
  oldPinAccepted?: boolean;
  // B (2026-11-21, functions/src/latePunchTypes.ts) - server only:
  // offlineSinceMs = the phone's last server contact before the punch;
  // timeNotProven = made 1 h+ after it (or no contact known); (photoMissing
  // above = the phone lost the face photo, face not checked); punchConflict =
  // doesn't fit the real punches around it; replacedEvents = auto clock-out
  // / hand-entered events this real punch replaced (copies).
  offlineSinceMs?: number;
  timeNotProven?: boolean;
  punchConflict?: boolean;
  replacedEvents?: { id: string; type: string; source: string; timestampMs: number }[];
  // Punch capture fix (12/06, lib/captureIssues.ts) - server only: what the
  // system couldn't capture on a queued punch that was recorded anyway
  // (photo, PIN, account state, device clock). Drives the "Corruption
  // Error" badge in Approve Hours and the punchCorruption alert.
  // originalPhoneTimeMs = the device's own time when it was replaced
  // (timestampIssue). photoAttachedLateAtMs = when attachClockPhoto added
  // the photo after the punch was recorded.
  captureIssues?: CaptureIssue[];
  originalPhoneTimeMs?: number;
  photoAttachedLateAtMs?: number;
  authorizedById?: string;
  authorizedByName?: string;
  createdByUid?: string;
  timestamp?: Timestamp;
  adjustedTimestamp?: Timestamp;
  adjustmentHistory?: ClockEventAdjustment[];
  // Scheduling V1 Step 6 (clock-ins only, server-written - firestore.rules
  // rejects any client change): the shift this clock-in matched and that
  // shift's job (null = the shift has no job = main job). Unset = no shift.
  // Readers resolve the session's job with lib/sessionJob.ts.
  shiftId?: string | null;
  scheduledJobId?: string | null;
  // 12/02 (server-written, functions/src/shiftJobMatch.ts ShiftCheck): the
  // matched shift's times + site for the Approvals attendance flags. On a
  // clock-out: the shift it ended (its last clock-out), or null.
  // { kind: "none" } = no shift while the company schedules; null = the
  // company doesn't schedule then; unset = older clock-in (no flag).
  shiftCheck?: { kind: "shift"; startMs: number; endMs: number; siteId: string | null } | { kind: "none" } | null;
  subcontractorId?: string | null;
  subcontractorName?: string | null;
  reason?: string;
  overrideEventId?: string;
  // Device Recognition Pro (dark-launched behind DEVICE_TRACKING_ENABLED -
  // see functions/src/clockEvents.ts). Stamped by the mobile app on every
  // faceMatch/supervisorOverride event regardless of plan (never on
  // adminManual); both are optional forever since old app versions and
  // other sources never send them. deviceNameSnapshot is the device's name
  // *at capture time* (null if the device was never named) - Time Tracking
  // shows "(was: X)" when it no longer matches the device's current name,
  // so renaming a device later never rewrites history.
  deviceId?: string;
  deviceNameSnapshot?: string | null;
  // Face Verification (Pro). Absent whenever the check didn't run at all
  // (no pfp, feature off, Core plan, or predates this feature) - never a
  // fourth status to render alongside match/mismatch/noFace. Server-
  // written only (functions/src/rekognition.ts).
  faceCheck?: FaceCheck;
  // Set when a retention sweep deleted this event's clock photo
  // (functions/src/biometricRetention.ts - cleanupClockEventPhotos and
  // cleanupCanceledCompanyPhotos), at the same moment photoUrl is cleared.
  // Nothing else on the event changes - faceCheck (match %, result) stays.
  // Server-written only; firestore.rules denies it to every client.
  photoRemovedAt?: Timestamp;
  // Auto Clock-Out. Set only on the "out" (and synthetic "breakEnd", if
  // one was needed) event the scheduled sweep writes (functions/src/
  // autoClockOut.ts) - a snapshot of the Settings > Automations cap in
  // effect at the moment it fired, so a later change to that setting can
  // never retroactively change what an already-written auto clock-out
  // "used". This is also what distinguishes a NEW auto clock-out from a
  // legacy source:"autoClockOut" event written by the old, removed
  // nightly stale-session sweep (see lib/sessionWarnings.ts) - those
  // never had this field and must keep displaying exactly as before.
  autoClockOutCapHours?: number;
  // Employee App - the phone's one-per-tap id sent to employeeClockPunch
  // (functions/src/employeeClock.ts). Also the event's doc id, so a repeated
  // tap returns the first result instead of writing a second event.
  requestId?: string;
  // Employee App Phase 8: the site's geofence radius when this clock-in was
  // written (Pro, site geofenced). Locks the radius for the shift's leave
  // tracking - a later radius change never moves it. Server-written only,
  // clock-ins only; absent = this shift is not tracked.
  geofenceRadiusM?: number;
}

// ---- Phase 9: one invite form ----
// The role picked in the Employees page invite form (H1 a). "employee" =
// an Employee App invite (employeeInvites, createEmployeeInvite);
// "supervisor" / "admin" = a website/supervisor app invite (invites).
export type InviteRole = "employee" | "supervisor" | "kiosk" | "admin";

// ---- Employee App Phase 8: leaving the job site ----
//
// companies/{companyId}/siteExits/{exitId} - one per stretch of a tracked
// Employee App shift: either the worker was outside the clock-in site's
// radius ("left"), or the phone could not track them ("trackingOff").
// exitId is made on the phone, so a resend never writes a second one.
// Server-written only (recordSiteExit, closeOpenSiteExits - see
// functions/src/employeeSiteExits.ts). Never blocks or changes a punch.
// Times are kept forever; the two locations are cleared after
// SITE_EXIT_LOCATION_RETENTION_DAYS (locationRemovedAt set). Nothing is
// stored between start and end - no trail.
export type SiteExitKind = "left" | "trackingOff";

// How a stretch ended. returned / trackingOn come from the phone; the rest
// are set by the server when the shift's clock-out lands first.
export type SiteExitEndReason = "returned" | "trackingOn" | "clockOut" | "autoClockOut";

// Why tracking was off: Always location lowered or off, the employee
// signed out of this phone mid-shift, the phone stopped tracking (restart,
// app force-stopped), or (noFix, E4) the phone saw a region exit but could
// not get a fix good enough to confirm it.
export type SiteExitOffReason = "permission" | "signedOut" | "appStopped" | "noFix" | "roleChanged";

export interface SiteExit {
  id: string;
  employeeId: string;
  employeeName: string;
  clockInEventId: string; // the shift's clock-in event id
  siteId: string | null;
  siteName: string;
  kind: SiteExitKind;
  startMs: number; // phone clock
  endMs: number | null; // null = still open
  endReason: SiteExitEndReason | null;
  // Worked out by the server from the shift's own break events: a "left"
  // that started on a break shows gray, not red, and sends no alerts.
  onBreak: boolean;
  offReason: SiteExitOffReason | null;
  distanceM: number | null; // from the site at the start fix (left only)
  startLocation: { lat: number; lng: number } | null;
  startAccuracyM: number | null;
  endLocation: { lat: number; lng: number } | null;
  endAccuracyM: number | null;
  hasLocation: boolean;
  locationRemovedAt?: Timestamp;
  queued: boolean; // reached the server 5+ min after it started
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// Device Recognition Pro. Doc only exists once a supervisor/admin names the
// device - an unnamed device (deviceId seen on clock events but no doc
// here) is never created automatically (see functions/src/clockEvents.ts).
// lastSeenAt/lastUserUid are written ONLY by onClockEventCreated via the
// Admin SDK - firestore.rules denies them to every client.
export interface Device {
  id: string;
  name: string;
  platform: "ios" | "android";
  model: string;
  createdByUid: string;
  createdAt: Timestamp;
  updatedByUid?: string;
  updatedAt?: Timestamp;
  lastSeenAt?: Timestamp;
  lastUserUid?: string;
  // Freezes name for everyone, including admins, until an admin unlocks it.
  // Never blocks clock-ins - lock is a naming-integrity control only.
  locked: boolean;
  lockedByUid?: string;
  lockedAt?: Timestamp;
  // Task 5 (K19): set by renameKioskDevice (server) when a Kiosk iPad names
  // itself - the Devices list shows a Kiosk tag instead of Supervisor.
  kioskEmployeeId?: string;
  // Task 6: the app version last seen on this device (server-written by
  // reportAppVersion / onClockEventCreated). Missing = a build before 1.1.6.
  appVersion?: string;
  appPlatform?: "ios" | "android";
  appVersionAt?: Timestamp;
}

// ---- Alerts ----

export interface AlertActionRecord {
  id: string;
  alertKey: string;
  alertType:
    | "maxHours"
    | "missedClockOut"
    | "overtime"
    | "breakTooLong"
    | "clockedInOutsideGeofence"
    // Employee App Phase 8 - left the job site during a shift.
    | "leftJobSite"
    // Face Verification (Pro). faceBadReference has no entry here - it's
    // never ignored/resolved through this mechanism (no Ignore action at
    // all per spec), only auto-resolved server-side by deleting the alert
    // doc directly once the pfp passes again.
    | "faceMismatch"
    | "faceNoFace"
    // Update Employee (mobile) - "ignored" here is what triggers
    // onEmployeeUpdateAlertDismissed's early delete of the retained old
    // photo (functions/src/alerts.ts). No "resolved"/actionTaken path.
    | "employeeUpdated";
  employeeId: string;
  status: "ignored" | "resolved";
  // "confirmedMatch" is Face Verification (Pro)'s "Confirmed it's them" -
  // a resolve with no underlying clock event write, unlike clockOut/
  // editTime/endBreak which all create or adjust one.
  actionTaken?: "clockOut" | "editTime" | "endBreak" | "confirmedMatch";
  resolvedByUid: string;
  resolvedByName: string;
  resolvedAt: Timestamp;
  reason?: string;
}

// ---- Mobile Alerts (server-generated) ----
//
// Distinct from AlertItem (lib/dashboardOverviewUtils.ts), which is
// computed client-side on every dashboard load and never persisted. One
// of these is written once per underlying condition by the alert
// generation Cloud Function (functions/src/alerts.ts, Phase 4) - a
// deterministic id so retries/replays can't duplicate it - and read live
// by the mobile Alerts tab (and, eventually, the web dashboard). Read
// state is per-device, not per-user, so a shared login on multiple
// phones tracks "seen" independently per device: readByDeviceIds is the
// only field a client may ever update (firestore.rules), and only by
// appending its own device id.
export type MobileAlertType =
  | "lateClockIn"
  | "earlyClockOut"
  | "breakTooLong"
  | "maxHours"
  | "overtime"
  | "missedClockOut"
  | "clockedInOutsideGeofence"
  | "siteMismatch"
  // Employee App Phase 8: an employee left the clock-in site's radius for
  // 2+ minutes (not on a break). One per SiteExit (eventId = the shift's
  // clock-in, id keyed by the exit). Feed only, never pushed.
  | "leftJobSite"
  // Face Verification (Pro). faceMismatch/faceNoFace are per-clock-event,
  // same as clockedInOutsideGeofence. faceBadReference is the one
  // exception to "one doc per underlying condition, kept forever": it's
  // one per employee (deterministic id has no dateKey in it, unlike every
  // other type here) and is deleted outright - not ignored/resolved via
  // alertActions - once the pfp passes DetectFaces again.
  | "faceMismatch"
  | "faceNoFace"
  | "faceBadReference"
  // Update Employee (mobile). One per update (not per employee/day, unlike
  // every type above except faceBadReference) - see employeeUpdateId below.
  // Severity is per-instance (red for a different-person photo swap, yellow
  // otherwise), not the fixed per-type value every other alert uses.
  | "employeeUpdated"
  // Auto Clock-Out. Admin/owner web Overview only - never shown in the
  // mobile Alerts tab (useAlertsFeed.js filters it out explicitly) and
  // never pushed (functions/src/autoClockOut.ts writes it directly via
  // createAlertIfNew, bypassing maybeCreateAndPush). Keyed per shift
  // (eventId = the clock-in event's id), same convention as
  // clockedInOutsideGeofence/siteMismatch above.
  | "autoClockOut"
  // Employee App Phase 4 (offline punches). Admin/owner web only, never
  // pushed, filtered out of the supervisor mobile Alerts tab like
  // autoClockOut. syncWrongPin: a queued punch for one employee had a
  // wrong PIN when it synced and was not recorded - from the 1st, once per
  // employee per day (Phase 7).
  // syncedLateApproved: a queued punch synced into a timesheet that was
  // already approved (per event).
  | "syncWrongPin"
  | "syncedLateApproved"
  // Offline employee create/PIN edit: the phone's PIN was taken by the
  // time it synced and the server assigned a new one. Admin/owner web
  // Overview only, never pushed, filtered out of the mobile Alerts tab.
  | "pinChanged"
  // Employee App "Delete account": the employee deleted their own app
  // login. Admin/owner web Overview only, never pushed, filtered out of
  // the mobile Alerts tab. One per employee per day.
  | "employeeAccountDeleted"
  // RC1 follow-up: an employee removed a punch or shift comment that never
  // reached the server (lost for good). Admin/owner web Overview only,
  // never pushed, filtered out of the mobile Alerts tab. One per item.
  | "punchRemoved"
  // B (2026-11-21): late / flagged queued punches. punchSyncedLate and
  // punchFlagged are web only; punchSyncedVeryLate (30+ days) is urgent,
  // pushed and shown in the mobile Alerts tab. One per punch.
  | "punchSyncedLate"
  | "punchSyncedVeryLate"
  | "punchFlagged"
  // Punch capture fix (12/06): "Corruption Error" - a queued punch recorded
  // although part of it couldn't be captured, or held on the device because
  // its login no longer matches. Web only, never pushed. One per punch.
  | "punchCorruption"
  // Scheduling V1 Step 10 (functions/src/shiftAlerts.ts): scheduled shifts
  // only, default OFF, pushed and shown in the mobile Alerts tab. One of each
  // per shift, ever (id = the shift id).
  | "shiftLate"
  | "shiftNoShow"
  | "shiftLeftEarly"
  // 12/06: Overview feed only (never pushed), same once-per-shift rule.
  | "shiftEarlyClockIn"
  | "shiftLeftLate";

export interface MobileAlert {
  id: string;
  companyId: string;
  alertType: MobileAlertType;
  employeeId: string | null;
  employeeName: string | null;
  siteId: string | null;
  siteName: string | null;
  message: string;
  severity: "urgent" | "warning" | "info";
  eventId: string | null;
  // Update Employee (mobile). Set only for employeeUpdated alerts - points
  // at companies/{companyId}/employeeUpdates/{employeeUpdateId}, which the
  // web dashboard resolves to render the old/new name and side-by-side
  // photos (same join pattern eventId already uses for faceMismatch).
  employeeUpdateId: string | null;
  dateKey: string;
  createdAt: Timestamp;
  occurredAt: Timestamp;
  readByDeviceIds: string[];
}

// Update Employee (mobile). One doc per employee edit, written once by
// updateEmployeeProfile (functions/src/updateEmployee.ts, Admin SDK only -
// see firestore.rules) - a durable audit record that outlives the alert it
// generated (the alert can be ignored/dismissed; this never is). oldPhotoUrl/
// newPhotoUrl are both Storage download URLs (never the same path - see
// oldPhotoPath comment), same convention as Employee.photoUrl/
// ClockEvent.photoUrl everywhere else in this codebase.
export interface EmployeeUpdate {
  id: string;
  employeeId: string;
  employeeName: string;
  changedFields: ("name" | "photo")[];
  oldName: string | null;
  newName: string | null;
  oldPhotoUrl: string | null;
  newPhotoUrl: string | null;
  // Storage object path (not a download URL) for the retained old photo -
  // used by the Admin SDK to delete the blob directly (cleanupRetainedEmployeePhotos
  // / onEmployeeUpdateAlertDismissed in functions/src/alerts.ts). Null
  // whenever changedFields doesn't include "photo".
  oldPhotoPath: string | null;
  severity: "warning" | "urgent";
  photoCompareRan: boolean;
  photoCompareSimilarity: number | null;
  updatedByUid: string;
  updatedByName: string;
  updatedByDeviceId: string | null;
  updatedByDeviceName: string | null;
  createdAt: Timestamp;
  // Both null whenever changedFields doesn't include "photo". Set together
  // at write time; retainedPhotoDeletedAt flips once the blob is actually
  // gone (either the 30-day sweep or an early dismiss) - never un-set.
  retainedPhotoExpiresAt: Timestamp | null;
  retainedPhotoDeletedAt: Timestamp | null;
}

// ---- Push Notifications ----
//
// One doc per mobile install (companies/{companyId}/pushTokens/{deviceId}),
// server-read only (the push-sending function). deviceId is a fresh
// per-install identifier the app generates for itself in Phase 6
// (expo-secure-store) - not the pro-plan Device Recognition feature,
// which doesn't exist on main.
export interface PushToken {
  deviceId: string;
  token: string;
  platform: "ios" | "android";
  notificationsEnabled: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ---- Timesheet Approvals ----
//
// One TimesheetApproval doc per work session, keyed by the clock-in
// event's own id (companies/{companyId}/timesheetApprovals/{clockInEventId}).
// Created server-side only, by a Firestore trigger on clockEvents type=="in"
// (see functions/src/index.ts) - never directly by a client. Hours/break
// are NOT stored here; they're computed live from the paired clockEvents
// the same way useEmployeeTimesheet already does, so an edit to a clock
// event never leaves a stale approved number behind.
//
// Only sessions created going forward have one of these - historical
// clockEvents from before this feature shipped are untouched and stay
// exportable exactly as they were.
export interface Flag {
  type: "SUPERVISOR_OVERRIDE"; // extend later: FACE_MISMATCH, OUTSIDE_GEOFENCE, etc.
  severity: "info" | "warning" | "critical";
  overrideEventId: string;
  createdAt: Timestamp;
}

// Declined (12/08): a shift the admin rejected - out of every total, export,
// OT and Site Costs, locked like Approved until set back to Pending or
// Approved. The declined* fields stay on the doc after a restore (the full
// trail is in statusEdits).
export type ApprovalStatus = "pending" | "approved" | "declined";

export interface TimesheetApproval {
  id: string;
  employeeId: string;
  employeeName: string;
  date: string;
  siteId: string | null;
  siteName: string;
  status: ApprovalStatus;
  declineReason?: string;
  declinedByUid?: string;
  declinedByName?: string;
  declinedAt?: Timestamp;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAt?: Timestamp;
  createdAt?: Timestamp;
  flags?: Flag[];
  // Job picked on the Timesheet Approvals row for this day, saved the
  // moment the row is approved (null = the employee's default job).
  jobId?: string | null;
  jobName?: string | null;
  // Automatic Break settings in effect at the moment this session was
  // approved, snapshotted so a later change to Export Settings can never
  // retroactively change an already-approved session's hours. Undefined on
  // any doc approved before this feature shipped, or still "pending" -
  // callers treat that as 0 (no auto break), which is exactly what already-
  // approved history showed before this existed. Pending sessions ignore
  // these fields entirely and read the company's live settings instead.
  autoBreakMinutesApplied?: number;
  autoBreakMinShiftHoursApplied?: number;
  // Overtime (Task 1) rule 11: OT frozen on this session when it was
  // approved with the Overtime toggle ON (functions/src/overtimeFreeze.ts).
  // Reports/exports use overtimeMinutes instead of recalculating; the
  // settings snapshot lets Approve Hours spot a data edit that moved it.
  overtimeApplied?: {
    overtimeMinutes: number;
    dailyOvertimeMinutes: number;
    weeklyOvertimeMinutes: number;
    workedMinutes: number;
    // Decision 4B: job + rates frozen with it (Overtime ON only). Missing on
    // docs approved before 4B shipped -> live rates.
    jobId?: string | null;
    rate?: number | null;
    overtimeRate?: number | null;
    settings: {
      weeklyThresholdHours: number;
      dailyThresholdHours: number;
      weekStartsOn: number;
      multiplier: number;
      roundOvertimeMinutes: 0 | 5 | 15 | 30;
      timeZone: string;
    };
  };
  // Tips (Task 3): one dollar amount per shift, in whole cents, written only
  // by the setShiftTip function (functions/src/shiftTips.ts). Never touches
  // status / frozen OT / auto-break. Missing = no tip ($0.00). The full
  // change history lives in the tipEdits subcollection (TipEdit below).
  tipCents?: number;
  tipUpdatedByUid?: string;
  tipUpdatedByName?: string;
  tipUpdatedAt?: Timestamp;
}

// Tips (Task 3): one entry per tip change, at
// companies/{companyId}/timesheetApprovals/{clockInEventId}/tipEdits/{autoId}.
// Append-only: written only by setShiftTip (Admin SDK), clients can read
// (admin/owner) but never write. Kept when the shift is deleted (audit).
// Approval trail (Nov 29): one status change of a session
// (timesheetApprovals/{id}/statusEdits, written by the server only).
// Declined (12/08): reason = the decline reason, note = optional restore note.
export interface StatusEdit {
  id: string;
  companyId: string;
  clockInEventId: string;
  status: ApprovalStatus;
  previousStatus: string;
  reason?: string;
  note?: string;
  editedByUid: string;
  editedByName: string;
  editedAt: Timestamp | null;
}

export interface TipEdit {
  id: string;
  companyId: string;
  clockInEventId: string;
  amountCents: number;
  previousAmountCents: number;
  editedByUid: string;
  editedByName: string;
  editedAt: Timestamp | null;
}

// ---- Supervisor Overrides ----
//
// One doc per override BATCH (a supervisor can multi-select several
// employees before submitting), keyed by the overrideEventId the mobile
// app generates once, client-side, before looping its queue writes. The
// onClockEventCreated trigger upserts this doc (arrayUnion on
// employeeIds) once per ClockEvent it sees carrying that overrideEventId,
// so it stays correct regardless of write order or partial/delayed sync.
export interface OverrideEvent {
  id: string;
  companyId: string;
  siteId: string | null;
  siteName: string;
  supervisorId: string | null;
  supervisorName: string | null;
  action: "in" | "out" | "breakStart" | "breakEnd";
  reason: string;
  employeeIds: string[];
  createdAt: Timestamp;
}

// ---- Reports ----

export interface EmployeeSummary {
  employeeId: string;
  employeeName: string;
  totalHours: number;
  totalBreakHours: number;
  sessionCount: number;
  openSessions: number;
  hourlyRate: number | null;
  // The employee's assigned job (null = none: Customized / Not specified,
  // lib/jobLabels.ts). Filled by useReports.
  jobId?: string | null;
  // Wages + tips (Tips, Task 3: tips are added into Est. Pay).
  estimatedPay: number | null;
  subcontractorId?: string | null;
  subcontractorName?: string | null;
  // Tips (Task 3): the period's tips in dollars, only from sessions whose
  // hours count (same approval gating). 0 while the Tips toggle is OFF.
  tips?: number;
}

export interface AttendanceStats {
  onTimeCount: number;
  lateCount: number;
  onTimePercent: number;
  latePercent: number;
  avgArrivalMinutes: number | null;
  avgDepartureMinutes: number | null;
}

export interface TimeTrendsPoint {
  dateLabel: string;
  avgHours: number;
}

export interface EmployeesPerDayPoint {
  date: string;
  employeeCount: number;
}

export interface JobSiteReport {
  siteId: string;
  siteName: string;
  employeeCount: number;
  avgHours: number;
  onTimePercent: number;
  totalCost: number;
}

export interface SessionRecord {
  // Phase 9: the session's clock-in event id (links its job site exits).
  clockInEventId?: string;
  employeeId: string;
  employeeName: string;
  siteName: string;
  clockIn: string;
  clockOut: string | null;
  hours: number | null;
  breakHours: number | null;
  // Phase 9: the clock-in or clock-out reached the server 5+ min late.
  syncedLate?: boolean;
  subcontractorId?: string | null;
  subcontractorName?: string | null;
  // Geofencing (Pro) Part 4 - carried over from the session's clock-in
  // event (see computePayrollAndSessions) for the Detail sheet's Geofence/
  // Reason columns. Absent under the same conditions as on ClockEvent.
  geofenceStatus?: "inside" | "outside";
  geofenceDistanceM?: number | null;
  geofenceReason?: string;
}

export interface EmployeeExportRecord {
  id: string;
  name: string;
  jobTitle: string;
  hourlyRate: number | null;
  phone: string;
  active: boolean;
  siteNames: string;
  subcontractorName?: string;
}

export interface AttendanceRecord {
  employeeId: string;
  employeeName: string;
  date: string;
  arrivalTime: string | null;
  departureTime: string | null;
  breakHours: number;
  status: "On Time" | "Late";
  subcontractorName?: string | null;
}

export interface ShiftNote {
  id: string;
  note: string;
  siteId: string | null;
  siteName: string;
  createdByUid: string;
  createdByName: string;
  timestamp?: Timestamp;
  // Employee App - set only on comments an employee leaves on one of their
  // own shifts. Supervisor/admin notes never have these (site-level notes,
  // not tied to a shift). clockEventId is the shift's clock-in event id;
  // firestore.rules checks that event belongs to the same employeeId.
  employeeId?: string;
  clockEventId?: string;
  source?: "employeeApp";
  // Employee App Phase 5: when the employee typed the comment, by the
  // phone's clock (millis). A comment typed offline syncs later, so
  // timestamp (server time) is when it arrived; this is when it was made.
  // firestore.rules: at or after the clock-in's effective time, at most
  // 2 min after server time.
  madeAtMs?: number;
}

// ---- Employee App (self-service) ----

// Top-level joinCodes/{token} - the token in the company QR code IS the doc
// id (same pattern as tempClockLinks/{token}: the join page only ever has
// the token, never a companyId). Server-only: created, listed, edited,
// regenerated and revoked through app/api/join-codes/* (Admin SDK, see
// lib/joinCodes/server.ts) - firestore.rules denies every client read and
// write, so there is no client converter for this type. Pro only.
export interface JoinCode {
  id: string; // the token itself
  // Stable across regenerate - every token doc for the same QR shares it.
  codeId: string;
  name: string;
  companyId: string;
  // null = no job site: people who join get no assigned sites.
  siteId: string | null;
  // [] = in-house only; [ids] = in-house or one of these subcontractors.
  subcontractorIds: string[];
  // Phase 8: the old locationRequired field is no longer read or written
  // (older docs may still have it - left as is). The code's site geofence
  // is edited on the site itself.
  userLimit: number | null; // null = no code limit (still capped by seats)
  expiresAt: Timestamp | null; // null = never expires
  joinedCount: number;
  // Only what's stored. Expired / Full / No seats left are computed when
  // read (computeJoinCodeStatus in lib/joinCodes/server.ts).
  status: "active" | "revoked";
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  revokedAt: Timestamp | null;
  // Set on the old doc when regenerate replaces it.
  replacedByToken: string | null;
}

// Status shown in the list. "noSeats" (shown as "Plan full") is the code
// itself being fine but the company's plan having no room for one more
// employee - it works again once a seat frees up. The rest besides
// "active" are dead.
export type JoinCodeStatus = "active" | "expired" | "revoked" | "full" | "noSeats";

// Which plan cap is used up: "active" = active employee cap (employeeCap),
// "total" = employee records cap (totalEmployeeCap, counts inactive too).
export type PlanFullReason = "active" | "total";

// One row of GET /api/join-codes - dates as epoch millis (JSON-safe).
export interface JoinCodeListItem {
  token: string;
  codeId: string;
  name: string;
  siteId: string | null;
  siteName: string; // "No job site" when siteId is null
  subcontractorIds: string[];
  subcontractorNames: string[];
  userLimit: number | null;
  expiresAt: number | null;
  joinedCount: number;
  status: JoinCodeStatus;
  createdAt: number | null;
}

export interface JoinCodeListResponse {
  // Company's active employee cap (null = no cap) and seats left under it.
  activeCap: number | null;
  activeCount: number;
  seatsLeft: number | null;
  // Employee records cap (null = none) and live count of all employee docs.
  totalCap: number | null;
  totalCount: number;
  planFull: PlanFullReason | null;
  codes: JoinCodeListItem[];
}

// companies/{companyId}/employeeAlerts/{alertId} - an employee's own saved
// push notifications. Server-written only (Cloud Functions); the employee
// can read only docs whose employeeId matches their own claim, never write.
// Separate from the company-wide alerts collection (MobileAlert), which is
// supervisor/admin-only. Phase 7: written by the periodic alert sweep
// (functions/src/employeeAlerts.ts, types in employeeAlertTypes.ts - keep
// both in sync), kept 90 days.
// Phase 8 adds leftSite: written when a SiteExit syncs (no push - the phone
// already showed its own notification when it happened).
export type EmployeeAlertType = "shiftEnding" | "stillClockedIn" | "maxHours" | "overtime" | "leftSite" | "faceNoFace";

export interface EmployeeAlert {
  id: string;
  employeeId: string;
  alertType: EmployeeAlertType;
  title: string;
  message: string;
  reason: string; // why it fired, in plain words
  shiftId: string | null; // clock-in event id of the related shift
  createdAt: Timestamp;
}

// companies/{companyId}/employeeAppConfig/current - a server-maintained,
// employee-readable copy of only the company settings the employee app
// needs. Employees can't read the company doc itself (it holds billing/
// Stripe/plan fields). Rewritten by syncEmployeeAppConfig (functions/src/
// employeeAppConfig.ts) whenever any of these source fields change.
export interface EmployeeAppConfig {
  name: string | null;
  logoUrl: string | null;
  isPro: boolean;
  timezone: string;
  businessHours: { open: string; close: string };
  gracePeriodMinutes: number;
  weeklyOvertimeThreshold: number;
  breaks: {
    maxBreakWarning: boolean;
    maxBreakMinutes: number;
    automaticBreakMinutes: number;
    minimumShiftHours: number;
  };
  alerts: Record<string, boolean | number>;
  autoClockOut: { enabled: boolean; maxWorkedHours: number };
  updatedAt: Timestamp;
}

// companies/{companyId}/employeeSelfViews/{employeeId} - a server-maintained,
// safe copy of one employee doc for that employee's own app login. The
// employee doc itself holds the plain-text PIN, so employee logins can't
// read it (firestore.rules); they read this instead. Written only by
// syncEmployeeSelfView (functions/src/employeeSelfView.ts). Only that
// employee's own login can read it. NEVER add the PIN, hourly rate, rate
// history or face fields here. email and dob were added in Phase 5 for the
// employee's own Settings tab.
export interface EmployeeSelfView {
  id: string; // the employeeId
  name: string;
  email: string | null;
  dob: string | null; // "YYYY-MM-DD", same as the employee doc
  photoUrl: string | null;
  active: boolean;
  assignedSiteIds: string[];
  joinCodeId: string | null;
  subcontractorId: string | null;
  subcontractorName: string | null;
  linkedUserId: string | null;
  lastEventType: "in" | "out" | "breakStart" | "breakEnd" | null;
  lastEventTimestamp: Timestamp | null;
  lastEventSiteId: string | null;
  lastEventSiteName: string | null;
  updatedAt: Timestamp;
}

// companies/{companyId}/employeePinLocks/{employeeId} - server-only (no
// client access). Wrong-PIN count for employeeClockPunch: 3 wrong in a row
// locks punches for 1 minute. Kept on the server so reopening or
// reinstalling the app can't reset it.
export interface EmployeePinLock {
  id: string; // the employeeId
  failedCount: number;
  lockedUntil: Timestamp | null;
  updatedAt: Timestamp;
}

// companies/{companyId}/employeePinHistory/{employeeId} - server-only (no
// client access). The employee's earlier PINs from the last 24 h, as salted
// hashes, each with the time it was active (functions/src/lib/pinHistory.ts).
// A punch saved offline with the PIN that was right at that moment still
// syncs after an admin changed the PIN. Written by reservePinForEmployee.
export interface EmployeePinHistoryEntry {
  salt: string;
  hash: string; // sha256_hex(salt + ":" + pin), same as the PIN verifier
  fromMs: number; // when this PIN became active (0 = not known)
  untilMs: number; // when it was changed (server time)
}

export interface EmployeePinHistory {
  id: string; // the employeeId
  entries: EmployeePinHistoryEntry[];
  lastChangeMs: number; // when the current PIN became active
  updatedAt: Timestamp;
}

// ---- Employee App: clock in / out / breaks (employeeClockPunch) ----

export type EmployeeClockAction = "in" | "out" | "breakStart" | "breakEnd";

// What the phone sends. companyId/employeeId are optional and only checked
// against the login's claims - the server never trusts them. pin and
// photoPath are required for in/out, never sent for breaks.
// checkPinOnly: true (in/out, PIN, no photo) only checks the PIN before the
// camera opens and returns EmployeeClockPinCheckResult - nothing is written,
// and the real punch still checks the PIN itself.
export interface EmployeeClockPunchRequest {
  action: EmployeeClockAction;
  requestId: string;
  pin?: string;
  photoPath?: string;
  companyId?: string;
  employeeId?: string;
  checkPinOnly?: true;
}

export interface EmployeeClockPinCheckResult {
  pinOk: true;
}

export interface EmployeeClockPunchResult {
  eventId: string;
  type: EmployeeClockAction;
  timestampMs: number;
  siteId: string | null;
  siteName: string | null;
  photoUrl: string | null;
  status: "in" | "break" | "out";
  // true when this requestId was already used - the first result is
  // returned and nothing new was written.
  replayed: boolean;
  // Server time when it answered (the phone keeps it with its uptime).
  serverNowMs?: number;
}

// getEmployeeHomeSite (functions/src/employeeClock.ts) - where the next
// clock-in would land, for the Home screen's top right. siteName is null
// when there is no site (Home shows blank).
export interface EmployeeHomeSiteResult {
  siteId: string | null;
  siteName: string | null;
}

// HttpsError details.reason values the app maps to its own messages.
export type EmployeeClockErrorReason =
  | "invalid"
  | "notSignedIn"
  | "wrongAccount"
  | "inactive"
  | "wrongPin"
  | "locked"
  | "photo"
  | "wrongState"
  | "generic"
  // Phase 4 queued punches only - permanent, the phone never retries:
  // tooOld (punch time over 24 h ago) and superseded (a later punch, e.g.
  // an auto clock-out, is already recorded) = "Not recorded, tell your
  // admin"; badTime (phone clock too far ahead) and syncBlocked (5 wrong
  // PINs at sync in 24 h) = "Couldn't sync, please speak to your
  // supervisor".
  | "tooOld"
  | "superseded"
  | "badTime"
  | "syncBlocked";

// ---- Temp Clock-In Links (Pro) ----
//
// companies/{companyId}/tempClockLinks doesn't exist - the collection is
// top-level (tempClockLinks/{token}), keyed by the token itself, since the
// public redeem page only ever has the token in its URL, never a
// companyId to scope a subcollection lookup by. Created only by
// generateTempClockLink and read/written only by redeemTempClockLink and
// revokeTempClockLink (all Admin SDK, bypass firestore.rules entirely) -
// no client ever reads this collection directly, so there's no
// clientTempClockLink read type here, only what the generate/list UI needs.

export interface TempClockLink {
  id: string; // the token itself
  companyId: string;
  siteId: string;
  siteName: string;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  durationMinutes: 10 | 30 | 60;
  revoked: boolean;
  wrongAttemptCount?: number;
}

// Phase 10 (W1): listTempClockLinkHistory returns 10 links at a time.
// Same shapes as functions/src/tempClockLinkTypes.ts - keep both in sync.
export type TempLinkDuration = 10 | 30 | 60;

export interface ActiveTempLink {
  token: string;
  siteId: string | null;
  siteName: string;
  createdByName: string;
  expiresAt: number;
  durationMinutes: TempLinkDuration;
}

export interface TempLinkHistoryEntry {
  token: string;
  siteName: string;
  createdByName: string;
  createdAt: number;
  expiresAt: number;
  durationMinutes: TempLinkDuration;
  revoked: boolean;
}

export interface TempLinkHistoryPage {
  links: TempLinkHistoryEntry[];
  // Send as afterToken for the next (older) page; null = no more.
  nextAfterToken: string | null;
}

// ---- Analytics (Pro) ----
//
// Cost math lives in lib/siteCosts.ts, a pure module with no Firebase
// imports - these types are its input/output shapes, kept here alongside
// every other report type per project convention.

export interface SiteWeeklyCostPoint {
  weekLabel: string;
  weekStart: string;
  costBySite: Record<string, number>;
  totalCost: number;
}

export interface EmployeeSiteCost {
  employeeId: string;
  employeeName: string;
  siteId: string;
  hours: number;
  otHours: number;
  cost: number;
  otCost: number;
  isSubcontractor: boolean;
  missingRate: boolean;
  isLive: boolean;
}

export interface SiteCostReport {
  siteId: string;
  siteName: string;
  hours: number;
  cost: number;
  otHours: number;
  otCost: number;
  inHouseCost: number;
  subCost: number;
  headcount: number;
  avgHourlyRate: number | null;
}

export interface AnalyticsSummary {
  siteReports: SiteCostReport[];
  employeeSiteCosts: EmployeeSiteCost[];
  weeklyTrend: SiteWeeklyCostPoint[];
  totalLaborCost: number;
  totalHours: number;
  totalOtCost: number;
  mostExpensiveSite: { siteId: string; siteName: string; cost: number } | null;
  unapprovedHoursIncluded: number;
  employeesMissingRateCount: number;
  missingClockOutsExcluded: number;
}

// ---- Geolocation (Pro) ----
//
// Computation lives in lib/geo.ts, a pure module with no React/Firebase
// imports - these types are its input/output shapes, kept here alongside
// every other feature's types per project convention (see SiteCostReport
// etc. above).

export type AccuracyTier = "high" | "medium" | "low";

export interface AccuracyInfo {
  tier: AccuracyTier;
  label: string;
}

export type SiteProximityTier = "on" | "near" | "off" | "unknown";

export interface SiteProximityInfo {
  tier: SiteProximityTier;
  label: string;
}

// ---- Export settings (payroll rounding) ----

// 0 = off (no rounding).
export type RoundingIncrement = 0 | 5 | 15 | 30;

export interface ExportSettings {
  roundDailyMinutes: RoundingIncrement;
  roundTotalMinutes: RoundingIncrement;
  // Automatic Break: minutes deducted from EVERY shift that meets
  // minimumShiftHours, stacking with any real tracked break. 0 = off.
  automaticBreakMinutes: number;
  // Auto break only applies to shifts at least this many hours long. 0 =
  // no minimum (every shift qualifies once automaticBreakMinutes is set).
  minimumShiftHours: number;
}

// ---- Holiday UI (docs/holiday-ui-plan.md) ----

export type SeasonalThemeId = "christmas" | "new-year" | "lunar-new-year" | "valentines" | "st-patricks" | "easter" | "cinco-de-mayo" | "independence-day" | "halloween" | "dia-de-los-muertos" | "thanksgiving";

// First and last day shown, both included, "YYYY-MM-DD".
export interface SeasonalWindow {
  start: string;
  end: string;
}

export interface SeasonalTheme {
  id: SeasonalThemeId;
  label: string;
  // The window that STARTS in this year (it may end in the next one), or
  // null for a year it can't tell (a lunar date table that ran out). A
  // function, so moving holidays are calculated each year.
  windowFor: (year: number) => SeasonalWindow | null;
}

// Remote Config seasonal_enabled + seasonal_theme.
export interface SeasonalRemoteConfig {
  enabled: boolean;
  theme: string;
}
