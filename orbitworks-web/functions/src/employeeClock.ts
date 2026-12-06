import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import * as admin from "firebase-admin";
import { timingSafeEqual, randomUUID } from "crypto";
import { db } from "./shared";
import { employeeClockPunchSchema, getMyPinSchema, getMyPinVerifierSchema, EmployeeClockAction, EmployeeClockPunchInput, PunchLocation } from "./employeeClockValidators";
import { locationForPunch } from "./lib/punchLocation";
import { isAccurateEnoughToDetect, isSiteMismatch, loadDetectableSites, pickDetectedClockInSite, pickEmployeeClockInSite, pickEmployeeClockOutSite, type ClockInSitePick, type ShiftFence } from "./geofencing";
import { PIN_REVEAL_MAX, PIN_REVEAL_WINDOW_MS, type MyPinResult } from "./employeePinTypes";
import { fenceForClockIn, fenceForNewClockIn } from "./employeeSiteExits";
import { punchCallerKind } from "./promotedCaller";
import { isEmployeeAppToken } from "./employeeAccess";
import { makePinVerifier, PinVerifierResult } from "./lib/pinVerifier";
import { queuedPinCheck, readPinHistory } from "./lib/pinHistory";
import { pinHistoryRef } from "./pins";
import { readEmployeePin } from "./lib/employeePin";
import {
  PHONE_CLOCK_OFF_MS,
  futureTimeReplacement,
  isFastSync,
  isPhoneClockOff,
  isSyncedLate,
  isSyncBlocked,
  queuedEventMs,
  queuedTimeProblem,
  recordSyncWrongPin,
} from "./employeeClockQueued";
import { TIME_NOT_PROVEN_AFTER_MS, type ReplacedEvent } from "./latePunchTypes";
import { newestAfterPlacement, placeLatePunch, type PlacedEvent, type Placement } from "./latePunchPlacement";
import { createHeldPunchAlert, createLatePunchAlerts } from "./latePunchAlerts";
import { normalizeIssues, type CaptureIssue } from "./captureIssues";

// ---- Employee App: clock in / out / breaks (employeeClockPunch) ----
//
// The ONLY way an employeeApp clock event gets written (firestore.rules
// denies every direct employee write to clockEvents). Order:
//   1. who: role "employee" + companyId/employeeId claims; anything the
//      phone sends for those must match the claims. RC1 C: a supervisor/
//      admin login may also send its OWN queued punches (made before a
//      promotion) if the employee doc has appAccess - see punchCallerKind
//   2. zod-validate the input
//   3. a requestId that was already used returns the first result (double
//      tap) - nothing new is written
//   4. the employee doc must still be linked to this login and be active
//   5. in/out only: PIN checked here, never sent back. 3 wrong in a row =
//      1 minute lock, kept in employeePinLocks so reopening the app can't
//      reset it
//   6. in/out only: the live clock photo must be this punch's own file
//      (companies/{c}/clockEvents/{employeeId}/{requestId}.jpg), an image,
//      uploaded in the last 10 minutes
//   7. site, clock-in only (Phase 10 F1/F2, geofencing.ts
//      pickDetectedClockInSite - the same rule as the supervisor app):
//      Pro + a usable fix inside a job site = that site, assigned or not
//      (an unassigned site needs a fix of 100 m or better, an assigned one
//      500 m). Pro + a fix of 100 m or better inside no site = none ("Not
//      specified"). Otherwise (Core, no usable fix, no located site, a
//      100-500 m fix inside none of the assigned sites) the F2 site: crew
//      code site if that site is still active, else the one assigned site
//      if exactly one is assigned, else none.
//      Clock out (fix round 2): its own detection, same rule - detected =
//      that site (Auto-detected); a fix of 100 m or better inside no site
//      = none; otherwise (Core, no usable fix, ...) the shift's clock-in
//      site. Never a site-mismatch flag on a clock-out.
//      Breaks copy the site of that shift's clock-in event (read in the
//      transaction). The shift's hours always count under the clock-in
//      site (Reports, Excel, site costs, Approvals), and the leave
//      tracking fence stays the clock-in site's.
//   8. ONE transaction: re-check active/linked, read the latest clock event,
//      reject a wrong-state punch, write the event with server time. The
//      employee doc is written in the same transaction (lastPunchRequestId)
//      so two punches for the same employee can never both pass the state
//      check.
// A rejected in/out punch deletes its photo, so no face photo is left over.
//
// Leave tracking (Phase 8, Pro): a clock-in at a geofenced site gets
// geofenceRadiusM (the radius locked for the shift) and its result carries
// that fence, so the phone can watch it. Reading it can never reject a
// punch - a failed read just means no tracking for that shift.
//
// Location (Phase 6, every plan): the phone's fix is saved on the event as
// location {lat,lng} + locationAccuracyM + locationFixAtMs when the phone
// got it within 5 min before to 1 min after the punch (phone clock, see
// lib/punchLocation.ts); otherwise location: null. An older app sends no
// location field and the event gets none. A location never rejects or
// changes a punch's time - it is only for display and site detection.
//
// PIN check before the camera (checkPinOnly: true, in/out only): steps 1, 2,
// 4 and 5 only - the same account check and the same PIN lock transaction
// (wrong tries count, 3 = lock) - then returns { pinOk: true } and writes
// nothing else. It is only so a wrong PIN or the lock shows before any photo
// is taken; the real punch still checks the PIN itself, so skipping this
// call can't skip the check.
// onClockEventCreated then runs as for any punch (face check, last status,
// timesheet approval, alerts, auto clock-out).
//
// Queued punch (queuedAtMs set - Phase 4, see employeeClockQueued.ts): same
// steps, except the time window check, the PIN checked without the 3-strike
// lock (and the PIN that was right at the punch's time still passes after
// an admin changed it - Phase 5, oldPinAccepted: true), a later punch
// already recorded rejects it, and the event keeps the phone's time with
// queued: true (plus syncedLate: true if it arrived 5+ minutes late).
// Online punches (no queuedAtMs) are unchanged: current PIN only.
//
// B (2026-11-21, latePunchTypes.ts): a queued punch is never refused for
// its age, for a later punch already recorded, or for not fitting the
// current status - it goes in at its own time (latePunchPlacement.ts),
// replacing the auto clock-out / hand-entered events of its shift it
// contradicts (copies kept in replacedEvents), and is flagged for the admin
// (latePunchAlerts.ts). A queued clock in/out whose photo the phone lost is
// recorded without one (photoMissing).
//
// Punch capture fix (12/06, captureIssues.ts): a queued punch needs only
// WHO (claims + employee doc) and WHEN (queuedAtMs). Every other check that
// fails adds a captureIssue instead of refusing it - no PIN (pinNotVerified),
// a wrong PIN or the wrong-PIN block (pinCheckFailed, still counted and
// alerted), an inactive employee (employeeInactive), no / bad / late photo
// (photoUploadFailed / imageCorrupted / photoTooOld), a time in the future
// (timestampIssue: expectedAtMs or server time, the phone's time kept in
// originalPhoneTimeMs). The admin gets a punchCorruption alert. Still
// refused: a login that no longer matches the employee (wrongAccount - WHO
// unconfirmed; the punch stays on the device and the admin is told).
// A queued punch's photo is never deleted on a refusal (it is retried), and
// a live punch's only on a refusal that is final for that attempt.
//
// Never log the PIN, photo URL or names - log() prints a step and a code.

export const EMPLOYEE_CLOCK_ERRORS = {
  invalid: "Something went wrong with that punch. Try again.",
  notSignedIn: "You're signed out. Sign in again to clock in.",
  wrongAccount: "This punch doesn't match your account. Sign out and sign in again.",
  inactive: "Your account is inactive, speak to your admin",
  photo: "Your photo didn't upload. Retake it and try again.",
  generic: "Something went wrong. Try again.",
} as const;

export type EmployeeClockErrorReason =
  | keyof typeof EMPLOYEE_CLOCK_ERRORS
  | "wrongPin"
  | "locked"
  | "wrongState"
  // Queued punches only, all permanent (the phone never retries them).
  | "tooOld"
  | "superseded"
  | "badTime"
  | "syncBlocked";

const ERROR_CODES: Record<
  EmployeeClockErrorReason,
  "invalid-argument" | "unauthenticated" | "permission-denied" | "failed-precondition" | "resource-exhausted" | "internal"
> = {
  invalid: "invalid-argument",
  notSignedIn: "unauthenticated",
  wrongAccount: "permission-denied",
  inactive: "failed-precondition",
  wrongPin: "permission-denied",
  locked: "resource-exhausted",
  photo: "invalid-argument",
  wrongState: "failed-precondition",
  generic: "internal",
  tooOld: "failed-precondition",
  superseded: "failed-precondition",
  badTime: "invalid-argument",
  syncBlocked: "permission-denied",
};

export function clockError(reason: EmployeeClockErrorReason, message?: string, extra: Record<string, unknown> = {}): HttpsError {
  const text = message ?? EMPLOYEE_CLOCK_ERRORS[reason as keyof typeof EMPLOYEE_CLOCK_ERRORS];
  return new HttpsError(ERROR_CODES[reason], text, { reason, ...extra });
}

function log(step: string, code: string): void {
  console.warn("[employeeClockPunch]", { step, code });
}

export const PIN_MAX_WRONG = 3;
export const PIN_LOCK_MS = 60 * 1000;
export const PHOTO_MAX_AGE_MS = 10 * 60 * 1000;
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const NO_SITE_NAME = "Not specified";

type Status = "in" | "break" | "out";

function statusAfter(type: string | undefined): Status {
  if (type === "in" || type === "breakEnd") return "in";
  if (type === "breakStart") return "break";
  return "out";
}

// Plain message for a punch that doesn't fit the current status.
function wrongStateMessage(action: EmployeeClockAction, status: Status): string | null {
  if (action === "in") {
    if (status === "in") return "You're already clocked in.";
    if (status === "break") return "You're on a break. End your break instead.";
    return null;
  }
  if (action === "out") {
    if (status === "out") return "You're not clocked in.";
    if (status === "break") return "End your break before clocking out.";
    return null;
  }
  if (action === "breakStart") {
    if (status === "out") return "Clock in before starting a break.";
    if (status === "break") return "You're already on a break.";
    return null;
  }
  if (status === "out") return "You're not clocked in.";
  if (status === "in") return "You're not on a break.";
  return null;
}

function pinMatches(given: string, stored: unknown): boolean {
  if (typeof stored !== "string" || stored.length !== given.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(stored));
}

export type EmployeeDoc = {
  name?: string;
  kiosk?: boolean;
  active?: boolean;
  pin?: string;
  linkedUserId?: string;
  appAccess?: boolean;
  assignedSiteIds?: unknown;
  joinCodeId?: string | null;
  subcontractorId?: string | null;
  subcontractorName?: string | null;
};

// RC1 (option C): a promoted login may still send its OWN punches saved
// on the phone while it was an Employee App login - only queued punches
// (queuedAtMs), never a PIN check, only with appAccess. The rule lives in
// promotedCaller.ts (shared with recordSiteExit and reportRemovedItem).
export { punchCallerKind };

type Site = { siteId: string | null; siteName: string };

async function activeSiteName(companyId: string, siteId: string): Promise<string | null> {
  const snap = await db.collection("companies").doc(companyId).collection("jobSites").doc(siteId).get();
  const site = snap.data() as { name?: string; active?: boolean } | undefined;
  if (!site || site.active === false) return null;
  return typeof site.name === "string" && site.name ? site.name : NO_SITE_NAME;
}

// Crew code site (the newest token doc of the employee's codeId - regenerate
// keeps codeId), if that site is still active; else the employee's one
// assigned site if exactly one is assigned and active; else none.
export async function resolveEmployeeSite(companyId: string, employee: EmployeeDoc): Promise<Site> {
  if (employee.joinCodeId) {
    const codes = await db.collection("joinCodes").where("codeId", "==", employee.joinCodeId).get();
    const newest = codes.docs
      .map((d) => d.data() as { companyId?: string; siteId?: string; createdAt?: admin.firestore.Timestamp })
      .filter((c) => c.companyId === companyId && typeof c.siteId === "string")
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0))[0];
    if (newest?.siteId) {
      const name = await activeSiteName(companyId, newest.siteId);
      if (name) return { siteId: newest.siteId, siteName: name };
    }
  }
  const assigned = Array.isArray(employee.assignedSiteIds)
    ? employee.assignedSiteIds.filter((id): id is string => typeof id === "string" && id !== "")
    : [];
  if (assigned.length === 1) {
    const name = await activeSiteName(companyId, assigned[0]);
    if (name) return { siteId: assigned[0], siteName: name };
  }
  return { siteId: null, siteName: NO_SITE_NAME };
}

// Duplicated from lib/stripe/tiers.ts's isProPlan (can't import across
// the web boundary - same as clockEvents.ts).
function isProPlan(planTier: unknown): boolean {
  return typeof planTier === "string" && planTier.startsWith("pro_");
}

// Clock-in site (Phase 10 F1/F2, see step 7 in the header). The company
// and sites are only read when there is a usable fix. "Ask for job site
// each time" does not change the Employee App (it has no site picker).
async function resolveClockInSite(
  companyId: string,
  employee: EmployeeDoc,
  location: PunchLocation | null | undefined
): Promise<Site & { autoDetected: boolean }> {
  const [phase3, pick] = await Promise.all([
    resolveEmployeeSite(companyId, employee),
    location ? detectForPro(companyId, employee, location) : Promise.resolve(null),
  ]);
  const picked = pickEmployeeClockInSite(pick, phase3);
  return { ...picked, siteName: picked.siteName || NO_SITE_NAME };
}

async function detectForPro(companyId: string, employee: EmployeeDoc, location: PunchLocation): Promise<ClockInSitePick | null> {
  // No usable fix (D15 b): nothing to read, the F2 site is used.
  if (!isAccurateEnoughToDetect(location.accuracyM)) return null;
  const fix = { lat: location.lat, lng: location.lng };
  const companyRef = db.collection("companies").doc(companyId);
  const company = await companyRef.get();
  if (!isProPlan(company.data()?.planTier)) return null;
  const sites = await loadDetectableSites(companyRef.collection("jobSites"));
  return pickDetectedClockInSite(fix, location.accuracyM, sites, employee.assignedSiteIds);
}

function expectedPhotoPath(companyId: string, employeeId: string, requestId: string): string {
  return `companies/${companyId}/clockEvents/${employeeId}/${requestId}.jpg`;
}

// Best effort - a rejected punch's own photo only (never anyone else's).
async function deletePhoto(path: string): Promise<void> {
  try {
    await admin.storage().bucket().file(path).delete();
  } catch (err) {
    const code = (err as { code?: number } | undefined)?.code;
    if (code !== 404) log("deletePhoto", String(code ?? "unknown"));
  }
}

// Punch capture fix: what checking the uploaded photo found.
//   url   - the download URL to put on the event (null = none)
//   issue - the problem, or null (photoTooOld still comes with its url:
//           the file is this punch's own, it just arrived early)
export type PhotoCheck = { url: string | null; issue: "photoUploadFailed" | "imageCorrupted" | "photoTooOld" | null };

// The rule behind checkPhoto, pure (test/employeeClockQueued.test.js).
export function photoMetaProblem(
  meta: { contentType?: string; size?: string | number; timeCreated?: string },
  nowMs: number,
  opts: { ignoreAge?: boolean } = {}
): "imageCorrupted" | "photoTooOld" | null {
  if (!meta.contentType || !meta.contentType.startsWith("image/")) return "imageCorrupted";
  const size = Number(meta.size ?? 0);
  if (!(size > 0) || size > PHOTO_MAX_BYTES) return "imageCorrupted";
  if (opts.ignoreAge) return null;
  const created = meta.timeCreated ? Date.parse(meta.timeCreated) : NaN;
  if (!Number.isFinite(created) || nowMs - created > PHOTO_MAX_AGE_MS || created - nowMs > PHOTO_MAX_AGE_MS) return "photoTooOld";
  return null;
}

// Checks the uploaded file and returns its download URL (the same URL shape
// the phone's getDownloadURL makes, which rekognition.ts parses), plus any
// problem. No file = photoUploadFailed.
export async function checkPhoto(path: string, nowMs: number, opts: { ignoreAge?: boolean } = {}): Promise<PhotoCheck> {
  const bucket = admin.storage().bucket();
  const file = bucket.file(path);
  let meta: {
    contentType?: string;
    size?: string | number;
    timeCreated?: string;
    metadata?: Record<string, string | number | boolean | null>;
  };
  try {
    [meta] = await file.getMetadata();
  } catch {
    return { url: null, issue: "photoUploadFailed" };
  }
  const problem = photoMetaProblem(meta, nowMs, opts);
  if (problem === "imageCorrupted") return { url: null, issue: "imageCorrupted" };

  const tokens = meta.metadata?.firebaseStorageDownloadTokens;
  let token = typeof tokens === "string" ? tokens.split(",")[0] : "";
  if (!token) {
    token = randomUUID();
    await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: token } });
  }
  return { url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`, issue: problem };
}

// A live (not queued) punch keeps the old all-or-nothing rule.
async function photoUrlFor(path: string, nowMs: number): Promise<string | null> {
  const check = await checkPhoto(path, nowMs);
  return check.issue ? null : check.url;
}

export { expectedPhotoPath };

type PinOutcome = { ok: true } | { ok: false; reason: "wrongPin"; attemptsLeft: number } | { ok: false; reason: "locked"; secondsLeft: number };

// One transaction on the lock doc so two fast wrong PINs both count.
async function checkPin(companyId: string, employeeId: string, given: string, storedPin: unknown, nowMs: number): Promise<PinOutcome> {
  const lockRef = db.collection("companies").doc(companyId).collection("employeePinLocks").doc(employeeId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(lockRef);
    const lock = snap.data() as { failedCount?: number; lockedUntil?: admin.firestore.Timestamp | null } | undefined;
    const lockedUntilMs = lock?.lockedUntil ? lock.lockedUntil.toMillis() : 0;
    if (lockedUntilMs > nowMs) {
      return { ok: false, reason: "locked", secondsLeft: Math.ceil((lockedUntilMs - nowMs) / 1000) } as PinOutcome;
    }
    if (pinMatches(given, storedPin)) {
      if (snap.exists) tx.delete(lockRef);
      return { ok: true } as PinOutcome;
    }
    // A finished lock starts a fresh count.
    const failed = (lockedUntilMs > 0 ? 0 : lock?.failedCount ?? 0) + 1;
    const now = admin.firestore.Timestamp.fromMillis(nowMs);
    if (failed >= PIN_MAX_WRONG) {
      tx.set(lockRef, { failedCount: 0, lockedUntil: admin.firestore.Timestamp.fromMillis(nowMs + PIN_LOCK_MS), updatedAt: now });
      return { ok: false, reason: "locked", secondsLeft: Math.ceil(PIN_LOCK_MS / 1000) } as PinOutcome;
    }
    tx.set(lockRef, { failedCount: failed, lockedUntil: null, updatedAt: now });
    return { ok: false, reason: "wrongPin", attemptsLeft: PIN_MAX_WRONG - failed } as PinOutcome;
  });
}

function lockedMessage(secondsLeft: number): string {
  return `Too many wrong PINs. Try again in ${secondsLeft} second${secondsLeft === 1 ? "" : "s"}.`;
}

// B: events read around a queued punch (each way) - enough for a shift.
const PLACEMENT_READ = 25;

// An event as placeLatePunch sees it: its EFFECTIVE time (an admin's
// adjustedTimestamp wins, same rule as onClockEventCreated / autoClockOut).
function placedFrom(doc: FirebaseFirestore.QueryDocumentSnapshot): PlacedEvent {
  const ts = (doc.get("adjustedTimestamp") ?? doc.get("timestamp")) as admin.firestore.Timestamp | undefined;
  return {
    id: doc.id,
    type: String(doc.get("type") ?? ""),
    source: String(doc.get("source") ?? ""),
    ms: ts && typeof ts.toMillis === "function" ? ts.toMillis() : 0,
  };
}

type EventData = {
  employeeId?: string;
  source?: string;
  type?: string;
  timestamp?: admin.firestore.Timestamp;
  siteId?: string | null;
  siteName?: string;
  photoUrl?: string;
  captureIssues?: string[];
};

function resultFrom(eventId: string, data: EventData, replayed: boolean, fence: ShiftFence | null = null) {
  const siteId = data.siteId ?? null;
  return {
    eventId,
    type: data.type as EmployeeClockAction,
    timestampMs: data.timestamp ? data.timestamp.toMillis() : 0,
    siteId,
    siteName: siteId ? data.siteName ?? null : null,
    photoUrl: data.photoUrl ?? null,
    status: statusAfter(data.type),
    replayed,
    // The phone saves (server time, its uptime) after every call, to work
    // out phoneClockOff later (see employeeClockQueued.ts).
    serverNowMs: Date.now(),
    // Phase 8: the shift's fence on a tracked clock-in, else null.
    fence,
    // Punch capture fix: what couldn't be captured ([] = all of it). The
    // phone retries the photo (attachClockPhoto) on a photo issue.
    captureIssues: Array.isArray(data.captureIssues) ? data.captureIssues : [],
  };
}

// A replayed clock-in returns its fence again (read fresh; null on error).
async function withReplayFence(companyId: string, result: ReturnType<typeof resultFrom>, data: EventData | undefined) {
  if (result.type !== "in" || !data) return result;
  const fence = await fenceForClockIn(companyId, data).catch(() => null);
  return { ...result, fence };
}

// A requestId already used by THIS employee for THIS action (from the same
// kind of caller) is a replay. Anything else on that id is a bad request.
function replayOf(eventId: string, data: EventData | undefined, employeeId: string, action: EmployeeClockAction, source: PunchSource) {
  if (!data) return null;
  if (data.employeeId !== employeeId || data.source !== source || data.type !== action) {
    throw clockError("invalid");
  }
  return resultFrom(eventId, data, true);
}

export const employeeClockPunch = onCall(async (request) => {
  // 1. who
  if (!request.auth) throw clockError("notSignedIn");
  const uid = request.auth.uid;
  const role = request.auth.token.role as string | undefined;
  const companyId = request.auth.token.companyId as string | undefined;
  const employeeId = request.auth.token.employeeId as string | undefined;
  const callerKind = punchCallerKind(role, request.auth.token.appMode);
  if (!callerKind || !companyId || !employeeId) throw clockError("wrongAccount");

  // 2. input
  const parsed = employeeClockPunchSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw clockError("invalid", parsed.error.issues[0]?.message);
  const input = parsed.data;
  if ((input.companyId && input.companyId !== companyId) || (input.employeeId && input.employeeId !== employeeId)) {
    throw clockError("wrongAccount");
  }
  // RC1 C: a promoted login only finishes sending punches it saved as an
  // employee - never a new punch or a PIN check.
  if (callerKind === "promoted" && (input.checkPinOnly === true || input.queuedAtMs === undefined)) {
    throw clockError("wrongAccount");
  }

  return runClockPunch(
    {
      uid,
      companyId,
      employeeId,
      source: "employeeApp",
      // 4. the employee doc must still be this login's own, and active
      accountError: (emp) => {
        if (!emp || emp.linkedUserId !== uid) return "wrongAccount";
        if (callerKind === "promoted" && emp.appAccess !== true) return "wrongAccount";
        if (emp.active !== true) return "inactive";
        return null;
      },
      pinOnBreaks: false,
      // 5. 3 wrong in a row = 1-minute lock (employeePinLocks)
      onlinePinError: async (given, stored, nowMs) => {
        const pin = await checkPin(companyId, employeeId, given, stored, nowMs);
        if (!pin.ok && pin.reason === "locked") {
          return clockError("locked", lockedMessage(pin.secondsLeft), { secondsLeft: pin.secondsLeft });
        }
        if (!pin.ok && pin.reason === "wrongPin") {
          const left = pin.attemptsLeft;
          const message = `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left before a 1-minute lock.`;
          return clockError("wrongPin", message, { attemptsLeft: left });
        }
        return null;
      },
      leaveTracking: true,
    },
    input
  );
});

// ---- The punch itself, shared by employeeClockPunch and kioskPunch ----
//
// Steps 3-8 of the header. Who the caller is (step 1), the input check
// (step 2) and anything caller-specific are done by the callable before it
// calls this; the differences are in PunchActor. employeeClockPunch's
// behavior is exactly what it was before Task 5 (the steps were only moved
// here). Task 5 (Kiosk): source "kiosk", a PIN on every action (breaks too),
// a per-kiosk try limit instead of the employee's own lock, no leave
// tracking, and the kiosk's device on the event.
export type PunchSource = "employeeApp" | "kiosk";

export type PunchActor = {
  uid: string;
  companyId: string;
  employeeId: string;
  source: PunchSource;
  // Checked before the PIN and again inside the transaction.
  accountError: (employee: EmployeeDoc | undefined) => EmployeeClockErrorReason | null;
  // true = breaks need the PIN too (kiosk: "PIN ALWAYS required").
  pinOnBreaks: boolean;
  // Live (not queued) punch: null = PIN ok, else the error to throw.
  onlinePinError: (given: string, stored: unknown, nowMs: number) => Promise<HttpsError | null>;
  // Phase 8 leave tracking fence on a clock-in (Employee App phones only).
  leaveTracking: boolean;
  // Written on the event as well (kiosk: deviceId, deviceNameSnapshot).
  extraEventFields?: Record<string, unknown>;
};

export type ClockCoreInput = Omit<EmployeeClockPunchInput, "companyId" | "employeeId">;

export async function runClockPunch(actor: PunchActor, input: ClockCoreInput) {
  const { uid, companyId, employeeId, source } = actor;
  const isInOut = input.action === "in" || input.action === "out";
  const needsPin = isInOut || actor.pinOnBreaks;
  const queued = input.queuedAtMs !== undefined;
  // Queued but sent within FAST_SYNC_MAX_MS: server time minus the wait,
  // written like an online punch (see employeeClockQueued.ts).
  const fast = queued && isFastSync(input.waitMs);
  const companyRef = db.collection("companies").doc(companyId);
  const eventRef = companyRef.collection("clockEvents").doc(input.requestId);
  const employeeRef = companyRef.collection("employees").doc(employeeId);
  const ownPhotoPath = expectedPhotoPath(companyId, employeeId, input.requestId);
  const photoIsOwn = input.photoPath === ownPhotoPath;

  // Rejects the punch. Punch capture fix: the photo is removed only for a
  // LIVE punch refused for good (the employee retakes it with a new
  // requestId) - never for a queued punch (it is sent again with the same
  // photo) or a "generic" server hiccup (retried), never on a replay.
  const reject = async (err: HttpsError): Promise<never> => {
    const reason = (err.details as { reason?: string } | undefined)?.reason;
    if (isInOut && photoIsOwn && !queued && reason !== "generic") await deletePhoto(ownPhotoPath);
    throw err;
  };
  // What couldn't be captured on this (queued) punch.
  const issues = new Set<CaptureIssue>();

  // 3. double tap (not for a PIN check, which never writes an event)
  const existing = input.checkPinOnly ? null : await eventRef.get();
  const replay = existing ? replayOf(eventRef.id, existing.data() as EventData | undefined, employeeId, input.action, source) : null;
  if (replay) return withReplayFence(companyId, replay, existing?.data() as EventData | undefined);

  // 4. account
  const employeeSnap = await employeeRef.get();
  const employee = employeeSnap.data() as EmployeeDoc | undefined;
  const accountErr = actor.accountError(employee);
  // Punch capture fix: an inactive employee's queued punch is recorded,
  // flagged. A login that doesn't match (WHO unconfirmed) is still refused -
  // the punch stays on the device and the admin is told.
  if (accountErr === "inactive" && queued && employee) {
    issues.add("employeeInactive");
  } else if (accountErr || !employee) {
    if (queued && !input.checkPinOnly) {
      await createHeldPunchAlert({
        companyId,
        employeeId,
        requestId: input.requestId,
        name: employee?.name ?? null,
        action: input.action,
        eventMs: Math.min(input.queuedAtMs as number, Date.now()),
        nowMs: Date.now(),
      });
    }
    return reject(clockError(accountErr ?? "wrongAccount"));
  }
  // prod-readiness item 7: the PIN lives in employeePins now (old field as
  // the fallback until every employee is copied).
  if (needsPin) employee.pin = (await readEmployeePin(companyId, employeeId, employee)) ?? undefined;

  const nowMs = Date.now();

  // 4b. queued punch: its time (a fast sync gets server time, so the
  // phone's time is never used for it). B: never "too old". Punch capture
  // fix: a time in the future is no longer refused - expectedAtMs (last
  // server time + uptime) or the server's time is used, the phone's own
  // time is kept, timestampIssue.
  let punchAtMs = input.queuedAtMs as number;
  if (queued && !fast && queuedTimeProblem(punchAtMs, nowMs) === "badTime") {
    issues.add("timestampIssue");
    punchAtMs = futureTimeReplacement(input.expectedAtMs, nowMs);
  }

  let photoUrl: string | null = null;
  let oldPinAccepted = false;
  if (needsPin && queued && input.pin === undefined) {
    // Punch capture fix: the device no longer had the PIN - recorded,
    // flagged pinNotVerified.
    issues.add("pinNotVerified");
  } else if (needsPin && queued && (await isSyncBlocked(companyId, employeeId, nowMs))) {
    // 5q. The wrong-PIN cap: the PIN isn't checked at all (so the queue
    // can't be used to guess it) - recorded, flagged pinCheckFailed.
    issues.add("pinCheckFailed");
  } else if (needsPin && queued) {
    // 5q. PIN for a queued punch: no 3-strike lock, own 24 h count + cap.
    // The current PIN, or the one that was right at the punch's own time
    // (the same time the event gets, below; a fast sync = server time).
    const currentMatches = pinMatches(input.pin as string, employee.pin);
    if (!currentMatches) {
      const eventMs = fast ? nowMs - (input.waitMs as number) : queuedEventMs(punchAtMs, nowMs);
      const result = queuedPinCheck({
        pin: input.pin as string,
        currentMatches,
        history: readPinHistory((await pinHistoryRef(companyId, employeeId).get()).data()),
        eventMs,
        nowMs,
        phoneClockOff: isPhoneClockOff({ queuedAtMs: input.queuedAtMs as number, eventMs, fast, expectedAtMs: input.expectedAtMs }),
      });
      if (result !== "old") {
        // Punch capture fix: still counted (cap + syncWrongPin alert), but
        // the punch is recorded, flagged pinCheckFailed.
        await recordSyncWrongPin(companyId, employeeId, employee.name ?? "", nowMs);
        issues.add("pinCheckFailed");
      } else {
        oldPinAccepted = true;
      }
    }
  }
  if (needsPin && !queued) {
    // 5. PIN
    const pinErr = await actor.onlinePinError(input.pin as string, employee.pin, nowMs);
    if (pinErr) return reject(pinErr);
    if (input.checkPinOnly) return { pinOk: true, serverNowMs: Date.now() };
  }
  // B: a queued clock in/out whose photo the phone lost is recorded
  // without one and flagged (the schema allows photoMissing only then).
  if (isInOut && input.photoMissing !== true && !queued) {
    // 6. photo (live punch: all or nothing, as before)
    if (!photoIsOwn) return reject(clockError("photo"));
    photoUrl = await photoUrlFor(ownPhotoPath, nowMs);
    if (!photoUrl) return reject(clockError("photo"));
  } else if (isInOut && input.photoMissing !== true) {
    // 6q. Punch capture fix: a queued punch's photo problems are flags.
    if (input.photoPath === undefined || !photoIsOwn) {
      issues.add("photoUploadFailed");
    } else {
      const check = await checkPhoto(ownPhotoPath, nowMs);
      photoUrl = check.url;
      if (check.issue) issues.add(check.issue);
    }
  }
  if (isInOut && input.photoMissing === true) issues.add("photoMissing");
  // What the phone itself reported (only when it fits what arrived).
  for (const i of input.captureIssues ?? []) {
    if (i === "photoUploadFailed" && isInOut && !photoUrl && input.photoMissing !== true) issues.add(i);
    if (i === "pinNotVerified" && needsPin && input.pin === undefined) issues.add(i);
  }

  // 6b. location (Phase 6): kept only when the fix is from around the punch,
  // by the phone's clock (queuedAtMs; every current app punch sends it -
  // the phone's own time even when it was replaced, same clock as the fix).
  const location = locationForPunch(input.location, input.queuedAtMs ?? nowMs);

  // 7. site (see the header). Clock-in: its site now. Clock-out: what its
  // own fix says (null = no usable fix / Core: copy the clock-in site).
  const clockInSite = input.action === "in" ? await resolveClockInSite(companyId, employee, location) : null;
  const clockOutPick = input.action === "out" && location ? await detectForPro(companyId, employee, location) : null;
  // 7b. Phase 8 leave tracking fence (clock-in only, never rejects).
  const clockInFence = clockInSite && actor.leaveTracking ? await fenceForNewClockIn(companyId, clockInSite.siteId).catch(() => null) : null;

  // 8. state + write, atomically
  const eventsRef = companyRef.collection("clockEvents");
  // B: a queued punch's time is fixed here (a fast sync: server time minus
  // its wait), so the events around it can be read in the transaction.
  const plannedMs = fast ? nowMs - (input.waitMs as number) : queued ? queuedEventMs(punchAtMs, nowMs) : nowMs;
  const latestQuery = eventsRef
    .where("employeeId", "==", employeeId)
    .orderBy("timestamp", "desc")
    .limit(queued ? PLACEMENT_READ : 1);
  const beforeQuery = eventsRef
    .where("employeeId", "==", employeeId)
    .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(plannedMs))
    .orderBy("timestamp", "desc")
    .limit(PLACEMENT_READ);
  const afterQuery = eventsRef
    .where("employeeId", "==", employeeId)
    .where("timestamp", ">", admin.firestore.Timestamp.fromMillis(plannedMs))
    .orderBy("timestamp", "asc")
    .limit(PLACEMENT_READ);
  // The open shift's clock-in, for out/breaks to copy its site.
  const shiftInQuery = companyRef
    .collection("clockEvents")
    .where("employeeId", "==", employeeId)
    .where("type", "==", "in")
    .orderBy("timestamp", "desc")
    .limit(1);

  type TxResult = { kind: "written"; data: EventData } | { kind: "replay"; data: EventData } | { kind: "rejected"; err: HttpsError };
  let outcome: TxResult;
  try {
    outcome = await db.runTransaction<TxResult>(async (tx) => {
      const [again, empSnap, latestSnap, beforeSnap, afterSnap] = await Promise.all([
        tx.get(eventRef),
        tx.get(employeeRef),
        tx.get(latestQuery),
        queued ? tx.get(beforeQuery) : Promise.resolve(null),
        queued ? tx.get(afterQuery) : Promise.resolve(null),
      ]);
      if (again.exists) return { kind: "replay", data: again.data() as EventData };
      const emp = empSnap.data() as EmployeeDoc | undefined;
      const txAccountErr = actor.accountError(emp);
      const txIssues = new Set(issues);
      if (txAccountErr === "inactive" && queued && emp) txIssues.add("employeeInactive");
      else if (txAccountErr || !emp) return { kind: "rejected", err: clockError(txAccountErr ?? "wrongAccount") };

      const latest = latestSnap.empty ? undefined : (latestSnap.docs[0].data() as EventData);
      const latestType = latest?.type;
      const txNowMs = Date.now();
      const eventMs = queued ? plannedMs : txNowMs;
      // B: a queued punch is placed at its own time, never refused here.
      let placement: Placement | null = null;
      if (queued && beforeSnap && afterSnap) {
        placement = placeLatePunch({
          action: input.action,
          eventMs,
          before: beforeSnap.docs.map(placedFrom),
          after: afterSnap.docs.map(placedFrom),
        });
      } else {
        const message = wrongStateMessage(input.action, statusAfter(latestType));
        if (message) return { kind: "rejected", err: clockError("wrongState", message, { status: statusAfter(latestType) }) };
      }
      const removedIds = new Set((placement?.remove ?? []).map((e) => e.id));

      let site: Site = clockInSite ?? { siteId: null, siteName: NO_SITE_NAME };
      let clockOutDetected = false;
      if (!clockInSite) {
        // B: a queued punch copies the site of ITS shift's clock-in (the
        // nearest clock-in before it), not the newest one.
        let pickedIn: EventData | undefined;
        if (beforeSnap) {
          const ownIn = beforeSnap.docs.find((d) => d.get("type") === "in" && !removedIds.has(d.id));
          pickedIn = ownIn?.data() as EventData | undefined;
        } else {
          const inSnap = await tx.get(shiftInQuery);
          pickedIn = inSnap.empty ? undefined : (inSnap.docs[0].data() as EventData);
        }
        if (pickedIn?.siteId) site = { siteId: pickedIn.siteId, siteName: pickedIn.siteName || NO_SITE_NAME };
        if (input.action === "out") {
          const out = pickEmployeeClockOutSite(clockOutPick, site);
          site = { siteId: out.siteId, siteName: out.siteName || NO_SITE_NAME };
          clockOutDetected = out.autoDetected;
        }
      }

      const timestamp = admin.firestore.Timestamp.fromMillis(eventMs);
      const data: Record<string, unknown> = {
        employeeId,
        employeeName: emp.name ?? "",
        siteId: site.siteId,
        siteName: site.siteName,
        subcontractorId: emp.subcontractorId ?? null,
        subcontractorName: emp.subcontractorName ?? null,
        type: input.action,
        source,
        timestamp,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        createdByUid: uid,
        requestId: input.requestId,
      };
      if (photoUrl) data.photoUrl = photoUrl;
      if (actor.extraEventFields) Object.assign(data, actor.extraEventFields);
      // Phase 6. No location field from an older app = none written.
      if (location !== undefined) {
        data.location = location ? { lat: location.lat, lng: location.lng } : null;
        data.locationAccuracyM = location ? location.accuracyM : null;
        data.locationFixAtMs = location ? location.fixAtMs : null;
      }
      if (clockInSite && clockInFence) data.geofenceRadiusM = clockInFence.radiusM;
      if (clockOutDetected) data.siteAutoDetected = true;
      if (clockInSite?.autoDetected) {
        data.siteAutoDetected = true;
        // Same rule as the supervisor app's pin clock-in (geofencing.ts).
        if (isSiteMismatch(clockInSite.siteId, emp.assignedSiteIds)) data.siteMismatch = true;
      }
      if (queued && !fast) {
        data.queued = true;
        if (isSyncedLate(eventMs, txNowMs)) data.syncedLate = true;
      }
      if (queued && isPhoneClockOff({ queuedAtMs: input.queuedAtMs as number, eventMs, fast, expectedAtMs: input.expectedAtMs })) {
        data.phoneClockOff = true;
      }
      if (oldPinAccepted) data.oldPinAccepted = true;
      // B flags (latePunchTypes.ts). A faked time can only be earlier than
      // the real one, and the real one is before now - so a punch that
      // arrived 1 h+ late can't have its time proven.
      if (queued && !fast) {
        if (input.lastServerMs !== undefined) {
          data.offlineSinceMs = input.lastServerMs;
          // Made before the phone's last server contact: clock set back.
          if (eventMs < input.lastServerMs - PHONE_CLOCK_OFF_MS) data.phoneClockOff = true;
        }
        if (txNowMs - eventMs > TIME_NOT_PROVEN_AFTER_MS) data.timeNotProven = true;
      }
      if (input.photoMissing === true) data.photoMissing = true;
      // Punch capture fix: what couldn't be captured, and the phone's own
      // time when it was replaced.
      const captureIssues = normalizeIssues([...txIssues]);
      if (captureIssues.length > 0) data.captureIssues = captureIssues;
      if (txIssues.has("timestampIssue")) data.originalPhoneTimeMs = input.queuedAtMs;
      if (placement?.conflict) data.punchConflict = true;
      const replaced: ReplacedEvent[] = (placement?.remove ?? []).map((e) => ({ id: e.id, type: e.type, source: e.source, timestampMs: e.ms }));
      if (replaced.length > 0) data.replacedEvents = replaced;
      tx.create(eventRef, data);
      const employeeUpdate: Record<string, unknown> = { lastPunchRequestId: input.requestId, lastPunchAt: timestamp };
      if (placement && placement.remove.length > 0) {
        // Removed events (copies kept on this punch) and their approvals -
        // an approval is keyed by its shift's clock-in id.
        for (const e of placement.remove) {
          tx.delete(eventsRef.doc(e.id));
          if (e.type === "in") tx.delete(companyRef.collection("timesheetApprovals").doc(e.id));
        }
        // The status comes from what is left (onClockEventCreated only
        // moves it forward, so it can't step back past a removed event).
        const punchPlaced: PlacedEvent = { id: eventRef.id, type: input.action, source, ms: eventMs };
        const newest = newestAfterPlacement(latestSnap.docs.map(placedFrom), punchPlaced, placement.remove);
        const newestDoc = latestSnap.docs.find((d) => d.id === newest.id);
        const newestSite = newest.id === eventRef.id ? site : { siteId: newestDoc?.get("siteId") ?? null, siteName: newestDoc?.get("siteName") ?? "" };
        employeeUpdate.lastEventType = newest.type;
        employeeUpdate.lastEventTimestamp = admin.firestore.Timestamp.fromMillis(newest.ms);
        if (newest.type === "in" || newest.type === "out") {
          employeeUpdate.lastEventSiteId = newestSite.siteId;
          employeeUpdate.lastEventSiteName = newestSite.siteName;
        }
      }
      tx.update(employeeRef, employeeUpdate);
      return { kind: "written", data: data as EventData };
    });
  } catch (err) {
    log("transaction", String((err as { code?: unknown } | undefined)?.code ?? "unknown"));
    return reject(clockError("generic"));
  }

  if (outcome.kind === "rejected") return reject(outcome.err);
  if (outcome.kind === "replay") {
    const again = replayOf(eventRef.id, outcome.data, employeeId, input.action, source);
    if (again) return withReplayFence(companyId, again, outcome.data);
  }
  if (queued) {
    // B: the admin's late / needs-a-look alerts (never undo the punch).
    const d = outcome.data as EventData & Record<string, unknown>;
    await createLatePunchAlerts({
      companyId,
      employeeId,
      eventId: eventRef.id,
      name: (d.employeeName as string) || employee.name || "An employee",
      action: input.action,
      eventMs: d.timestamp ? d.timestamp.toMillis() : plannedMs,
      nowMs: Date.now(),
      offlineSinceMs: d.offlineSinceMs as number | undefined,
      phoneClockOff: d.phoneClockOff === true,
      photoMissing: d.photoMissing === true,
      punchConflict: d.punchConflict === true,
      replaced: d.replacedEvents as ReplacedEvent[] | undefined,
      captureIssues: Array.isArray(d.captureIssues) ? (d.captureIssues as string[]) : undefined,
      siteId: d.siteId ?? null,
      siteName: d.siteId ? d.siteName ?? null : null,
    });
  }
  return resultFrom(eventRef.id, outcome.data, false, clockInFence);
}

// ---- Employee App Home: where the next clock-in would land ----
//
// Read-only. The phone can't read crew codes, so Home asks the server for
// the site a clock-in would get right now - the SAME resolveEmployeeSite
// the punch uses (crew code site if active, else the single assigned site,
// else none). Home shows it top right while clocked out; while clocked in
// it shows the shift's clock-in site from the employee's own events.
export const getEmployeeHomeSite = onCall(async (request) => {
  if (!request.auth) throw clockError("notSignedIn");
  const role = request.auth.token.role as string | undefined;
  const companyId = request.auth.token.companyId as string | undefined;
  const employeeId = request.auth.token.employeeId as string | undefined;
  if (!isEmployeeAppToken({ role, appMode: request.auth.token.appMode }) || !companyId || !employeeId) throw clockError("wrongAccount");

  const employeeSnap = await db.collection("companies").doc(companyId).collection("employees").doc(employeeId).get();
  const employee = employeeSnap.data() as EmployeeDoc | undefined;
  if (!employee || employee.linkedUserId !== request.auth.uid) throw clockError("wrongAccount");

  const site = await resolveEmployeeSite(companyId, employee);
  // Phase 8: the fence a clock-in here would be watched with - the phone
  // keeps it for an offline clock-in (the server re-checks every exit).
  const fence = await fenceForNewClockIn(companyId, site.siteId).catch(() => null);
  return { siteId: site.siteId, siteName: site.siteId ? site.siteName : null, fence };
});

// ---- Employee App: the PIN check value for the phone (getMyPinVerifier) ----
//
// The signed-in employee's OWN PIN as a salted hash (lib/pinVerifier.ts),
// so the phone can check a typed PIN at once, online or offline. Same
// account check as the punch (role employee, claims, still linked to this
// login). Never returns the PIN itself, never logs anything about it. The
// phone asks on sign-in, app open, reconnect and after a wrong PIN at sync
// (an admin changed it).
export const getMyPinVerifier = onCall(async (request): Promise<PinVerifierResult> => {
  if (!request.auth) throw clockError("notSignedIn");
  const role = request.auth.token.role as string | undefined;
  const companyId = request.auth.token.companyId as string | undefined;
  const employeeId = request.auth.token.employeeId as string | undefined;
  if (!isEmployeeAppToken({ role, appMode: request.auth.token.appMode }) || !companyId || !employeeId) throw clockError("wrongAccount");
  const parsed = getMyPinVerifierSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw clockError("invalid");

  const employeeSnap = await db.collection("companies").doc(companyId).collection("employees").doc(employeeId).get();
  const employee = employeeSnap.data() as EmployeeDoc | undefined;
  if (!employee || employee.linkedUserId !== request.auth.uid) throw clockError("wrongAccount");
  if (employee.active !== true) return { status: "inactive" };
  return makePinVerifier((await readEmployeePin(companyId, employeeId, employee)) ?? undefined);
});

// ---- Employee App: the PIN on the Settings tab (getMyPin, Phase 10 A1) ----
//
// The signed-in employee's OWN current PIN. Same account check as
// getMyPinVerifier. Since D1 was revised (2026-11-06) the phone saves it in
// SecureStore (orbitworks-app/lib/pinCheck.js) and shows it plainly; it
// only asks here when its saved copy no longer matches a fresh
// getMyPinVerifier hash (none saved yet, or an admin changed the PIN).
// Never logged. At most PIN_REVEAL_MAX reads per login in
// PIN_REVEAL_WINDOW_MS (kept in pinReveals/{uid}, server-only:
// firestore.rules' catch-all denies every client).
// The PIN is read from the server-only employeePins doc (prod-readiness
// item 7, lib/employeePin.ts), with the old employee field as the fallback.
export const getMyPin = onCall(async (request): Promise<MyPinResult> => {
  if (!request.auth) throw clockError("notSignedIn");
  const role = request.auth.token.role as string | undefined;
  const companyId = request.auth.token.companyId as string | undefined;
  const employeeId = request.auth.token.employeeId as string | undefined;
  if (!isEmployeeAppToken({ role, appMode: request.auth.token.appMode }) || !companyId || !employeeId) throw clockError("wrongAccount");
  const parsed = getMyPinSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw clockError("invalid");

  const employeeSnap = await db.collection("companies").doc(companyId).collection("employees").doc(employeeId).get();
  const employee = employeeSnap.data() as EmployeeDoc | undefined;
  if (!employee || employee.linkedUserId !== request.auth.uid) throw clockError("wrongAccount");
  if (employee.active !== true) return { status: "inactive" };
  const myPin = await readEmployeePin(companyId, employeeId, employee);
  if (!myPin) return { status: "noPin" };

  const uid = request.auth.uid;
  const allowed = await db.runTransaction(async (tx) => {
    const ref = db.collection("pinReveals").doc(uid);
    const snap = await tx.get(ref);
    const nowMs = Date.now();
    const recent = ((snap.data()?.atMs as number[] | undefined) ?? []).filter((t) => nowMs - t < PIN_REVEAL_WINDOW_MS);
    if (recent.length >= PIN_REVEAL_MAX) return false;
    tx.set(ref, { atMs: [...recent, nowMs] });
    return true;
  });
  if (!allowed) {
    throw new HttpsError("resource-exhausted", "You've checked your PIN a lot. Try again in a few minutes.", { reason: "tooMany" });
  }
  return { status: "ok", pin: myPin };
});
