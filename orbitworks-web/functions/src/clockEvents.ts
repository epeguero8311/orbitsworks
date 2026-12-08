import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import { onDocumentCreated, onDocumentUpdated, type FirestoreEvent } from "firebase-functions/v2/firestore";
import { defineBoolean } from "firebase-functions/params";
import * as admin from "firebase-admin";
import { Timestamp } from "firebase-admin/firestore";
import {
  db,
  localDateKey,
  COMPANY_TIMEZONE,
  OVERRIDE_REASON_MIN_LENGTH,
  OVERRIDE_REASON_MAX_LENGTH,
} from "./shared";
import { MAPBOX_TOKEN, haversineMeters, reverseGeocode } from "./geocoding";
import { classifyGeofence, geofenceForDetectedSite, geofenceForKeptSite, isSiteMismatch, loadDetectableSites, pickDetectedClockInSite, GeofenceStatus } from "./geofencing";
import { checkLateClockIn, checkEarlyClockOut, checkOutsideGeofence, checkSiteMismatch, createAlertIfNew } from "./alerts";
import { checkShiftPunch } from "./shiftAlerts";
import { closeOpenSiteExits } from "./employeeSiteExits";
import { APP_VERSION_REGEX } from "./appVersions";
import { checkFaceMatch, REKOGNITION_ACCESS_KEY_ID, REKOGNITION_SECRET_ACCESS_KEY } from "./rekognition";
import { correctClockEventSchema, CORRECTION_FUTURE_SLACK_MS, findCorrectionConflict, correctionConflictMessage } from "./clockCorrectionValidators";
import { reassignClockSessionSchema, collectSessionEvents, findOverlap, overlapMessage, type SessionEvent } from "./sessionReassignValidators";
import { loadAdminCaller, requirePermission, requireEventShiftSite, requireShiftSite, requireSite } from "./adminAccess";
import { rematchClockInSafe, stampClockOutsForEventSafe } from "./shiftJobMatch";

// Duplicated from lib/stripe/tiers.ts's isProPlan - see geocoding.ts for
// why this can't just be imported.
function isProPlan(planTier: string | undefined | null): boolean {
  return !!planTier && planTier.startsWith("pro_");
}

// Device Recognition Pro - dark-launched, default OFF. While false, every
// clock event is processed exactly as it is today; handleDeviceTracking
// below returns immediately, before reading or writing anything. Flip
// only after both the rules and this function are deployed.
export const DEVICE_TRACKING_ENABLED = defineBoolean("DEVICE_TRACKING_ENABLED", { default: false });

// Exported for updateEmployee.ts (Update Employee, mobile) - same
// device-id shape (a UUID v4 the app generates once per install, see
// orbitworks-app/lib/deviceId.js), same validation need.
export const DEVICE_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Device Recognition Pro. Stamps lastSeenAt/lastUserUid onto an EXISTING,
// already-named device doc (mobile Settings / web Devices name it first -
// see firestore.rules' devices/{deviceId} create rule) so the UI can show
// "last used by". Never creates a device doc for an unnamed device, and
// never touches the clock event itself - this is purely a side write for
// the device's own doc, kept fully isolated from the geofencing/approvals
// logic above. Every input here is untrusted (old app versions, other
// event sources, and non-Pro companies never send a usable deviceId), so
// every check below is a silent skip, not a throw - and the one try/catch
// wrapping all of it means a malformed field, a missing company doc, or a
// transaction conflict can never make the clock event itself fail to
// process, flag on or off.
async function handleDeviceTracking(
  event: FirestoreEvent<admin.firestore.QueryDocumentSnapshot | undefined, { companyId: string; eventId: string }>
): Promise<void> {
  const companyId = event.params?.companyId;
  const eventId = event.params?.eventId;
  try {
    if (!DEVICE_TRACKING_ENABLED.value()) return;

    const data = event.data?.data();
    if (!data || !companyId) return;

    const deviceId = data.deviceId;
    if (typeof deviceId !== "string" || !DEVICE_ID_REGEX.test(deviceId)) return;

    // "pin" is the real app's normal PIN+photo clock-in source; faceMatch
    // is kept for forward compatibility even though nothing sends it today.
    // "employeeApp" is left out on purpose: this tracks shared supervisor
    // devices, and an employee's own phone is not one of them. Task 5: a
    // kiosk tablet is a shared device too.
    const source = data.source;
    if (source !== "faceMatch" && source !== "supervisorOverride" && source !== "pin" && source !== "kiosk") return;

    const eventTimestamp = data.timestamp;
    // Modular Timestamp import, not admin.firestore.Timestamp - the
    // namespaced static comes back undefined inside the Functions
    // Emulator (firebase-admin/firebase-tools compat-layer bug local to
    // emulation; unaffected in deployed Cloud Functions).
    if (!(eventTimestamp instanceof Timestamp)) return;

    const companySnap = await db.collection("companies").doc(companyId).get();
    if (!isProPlan(companySnap.data()?.planTier as string | undefined)) return;

    const deviceRef = db
      .collection("companies")
      .doc(companyId)
      .collection("devices")
      .doc(deviceId);

    await db.runTransaction(async (tx) => {
      const deviceSnap = await tx.get(deviceRef);
      if (!deviceSnap.exists) return;

      const existing = deviceSnap.data() as { lastSeenAt?: admin.firestore.Timestamp } | undefined;
      if (existing?.lastSeenAt && existing.lastSeenAt.toMillis() >= eventTimestamp.toMillis()) {
        return;
      }

      const update: Record<string, unknown> = {
        lastSeenAt: eventTimestamp,
        lastUserUid: (data.createdByUid as string | undefined) ?? null,
      };
      // Task 6: the app version the punch came from (1.1.6+ sends it).
      if (typeof data.appVersion === "string" && APP_VERSION_REGEX.test(data.appVersion)) {
        update.appVersion = data.appVersion;
        if (data.appPlatform === "ios" || data.appPlatform === "android") update.appPlatform = data.appPlatform;
        update.appVersionAt = eventTimestamp;
      }
      tx.update(deviceRef, update);
    });
  } catch (err) {
    console.warn("Device tracking failed for clock event", eventId, companyId, err);
  }
}

// Phase 4 (see onClockEventCreated): the shift's clock-in is the latest
// "in" before this event; its timesheetApproval doc shares its id.
async function alertIfLateIntoApproved(
  companyId: string,
  employeeId: string,
  eventId: string,
  data: FirebaseFirestore.DocumentData
): Promise<void> {
  const eventTs: admin.firestore.Timestamp = data.timestamp ?? admin.firestore.Timestamp.now();
  const companyRef = db.collection("companies").doc(companyId);
  const inSnap = await companyRef
    .collection("clockEvents")
    .where("employeeId", "==", employeeId)
    .where("type", "==", "in")
    .where("timestamp", "<", eventTs)
    .orderBy("timestamp", "desc")
    .limit(1)
    .get();
  if (inSnap.empty) return;
  const approval = await companyRef.collection("timesheetApprovals").doc(inSnap.docs[0].id).get();
  const approvalStatus = approval.data()?.status;
  // Declined (12/08): same alert for a declined timesheet (same type, so the
  // phones' web-only filter keeps hiding it; only the message differs).
  if (approvalStatus !== "approved" && approvalStatus !== "declined") return;
  await createAlertIfNew(
    {
      companyId,
      alertType: "syncedLateApproved",
      employeeId,
      employeeName: (data.employeeName as string | undefined) ?? null,
      siteId: (data.siteId as string | null | undefined) ?? null,
      siteName: (data.siteName as string | undefined) ?? null,
      message:
        approvalStatus === "declined"
          ? "A punch saved offline synced into a timesheet that was declined. Please review it."
          : "A punch saved offline synced into a timesheet that was already approved. Please review it.",
      eventId,
      employeeUpdateId: null,
      dateKey: localDateKey(eventTs.toDate()),
    },
    eventTs
  );
}

// Session review (decided 2026-11-24, option A + server guard): an approved
// session is read-only - "Adjust time" and "Change" employee are refused
// until it is set back to Pending. The approval doc shares the clock-in's
// id; any other event belongs to the employee's latest clock-in at or
// before it (raw timestamp - same lookup as alertIfLateIntoApproved; index
// employeeId + type + timestamp). No approval doc (pre-cutover history) =
// not approved.
import { APPROVED_SESSION_MESSAGE, isLocked, lockedMessage } from "./approvalLock";
export { APPROVED_SESSION_MESSAGE };

// Approved = locked: is `ms` inside an approved session of this employee
// (its clock-in at or before ms, its clock-out after ms or not yet)?
// Declined (12/08): returns the lock message (approved or declined) or null.
async function insideApprovedSession(companyId: string, employeeId: string, ms: number): Promise<string | null> {
  const companyRef = db.collection("companies").doc(companyId);
  const ts = admin.firestore.Timestamp.fromMillis(ms);
  const inSnap = await companyRef
    .collection("clockEvents")
    .where("employeeId", "==", employeeId)
    .where("type", "==", "in")
    .where("timestamp", "<=", ts)
    .orderBy("timestamp", "desc")
    .limit(1)
    .get();
  if (inSnap.empty) return null;
  const clockIn = inSnap.docs[0];
  // Declined (12/08): locked too.
  const approval = (await companyRef.collection("timesheetApprovals").doc(clockIn.id).get()).data();
  if (!isLocked(approval)) return null;
  const message = lockedMessage(approval);
  // Existing index (employeeId + timestamp ASC): the events after the
  // clock-in, first "out" or next "in" ends the session.
  const after = await companyRef
    .collection("clockEvents")
    .where("employeeId", "==", employeeId)
    .where("timestamp", ">", clockIn.data().timestamp)
    .orderBy("timestamp", "asc")
    .limit(50)
    .get();
  const end = after.docs.find((d) => d.data().type === "out" || d.data().type === "in");
  if (!end) return message; // still open
  return (end.data().timestamp as admin.firestore.Timestamp).toMillis() >= ms ? message : null;
}

// Approved = locked: does an approved session START between fromMs and toMs?
async function approvedSessionStartsBetween(companyId: string, employeeId: string, fromMs: number, toMs: number): Promise<string | null> {
  const companyRef = db.collection("companies").doc(companyId);
  // Existing index (employeeId + timestamp ASC), "in" filtered here.
  const evs = await companyRef
    .collection("clockEvents")
    .where("employeeId", "==", employeeId)
    .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(fromMs))
    .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(toMs))
    .orderBy("timestamp", "asc")
    .get();
  for (const d of evs.docs.filter((x) => x.data().type === "in")) {
    const approval = (await companyRef.collection("timesheetApprovals").doc(d.id).get()).data();
    if (isLocked(approval)) return lockedMessage(approval);
  }
  return null;
}

// Declined (12/08): returns the message to refuse with (approved or
// declined session), or null when the session is open to edits.
async function sessionLockMessage(
  companyId: string,
  eventId: string,
  event: { employeeId?: string; type?: string; timestamp?: admin.firestore.Timestamp }
): Promise<string | null> {
  const companyRef = db.collection("companies").doc(companyId);
  let clockInId: string | null = null;
  if (event.type === "in") {
    clockInId = eventId;
  } else if (typeof event.employeeId === "string" && event.employeeId && event.timestamp) {
    const inSnap = await companyRef
      .collection("clockEvents")
      .where("employeeId", "==", event.employeeId)
      .where("type", "==", "in")
      .where("timestamp", "<=", event.timestamp)
      .orderBy("timestamp", "desc")
      .limit(1)
      .get();
    if (!inSnap.empty) clockInId = inSnap.docs[0].id;
  }
  if (!clockInId) return null;
  const approval = (await companyRef.collection("timesheetApprovals").doc(clockInId).get()).data();
  return isLocked(approval) ? lockedMessage(approval) : null;
}

// Task 5: events whose site the SERVER already picked before the write
// (employeeClockPunch / kioskPunch share runClockPunch) - this trigger
// never re-detects or re-copies their site.
export function isServerSitedSource(source: unknown): boolean {
  return source === "employeeApp" || source === "kiosk";
}

// Phase 10 (D19 a): which events copy their shift's clock-in site.
export function copiesShiftSite(data: { type?: unknown; source?: unknown }): boolean {
  const isBreak = data.type === "breakStart" || data.type === "breakEnd";
  if (isBreak) return !isServerSitedSource(data.source) && data.source !== "adminManual";
  return data.type === "out" && data.source === "supervisorOverride";
}

// The site of the employee's newest clock-in at or before atTs (index:
// employeeId + type + timestamp desc). undefined = no clock-in found
// (nothing changes). A clock-in with no site gives "Not specified".
async function shiftClockInSite(
  companyId: string,
  employeeId: string,
  atTs: admin.firestore.Timestamp | undefined
): Promise<{ siteId: string | null; siteName: string } | undefined> {
  if (!atTs || typeof atTs.toMillis !== "function") return undefined;
  const snap = await db
    .collection("companies")
    .doc(companyId)
    .collection("clockEvents")
    .where("employeeId", "==", employeeId)
    .where("type", "==", "in")
    .where("timestamp", "<=", atTs)
    .orderBy("timestamp", "desc")
    .limit(1)
    .get()
    .catch(() => null);
  if (!snap || snap.empty) return undefined;
  const clockIn = snap.docs[0].data() as { siteId?: string | null; siteName?: string };
  const siteId = typeof clockIn.siteId === "string" && clockIn.siteId ? clockIn.siteId : null;
  return { siteId, siteName: siteId ? clockIn.siteName || "Not specified" : "Not specified" };
}

// Keeps employees/{employeeId}.lastEventType in sync with the most
// recent clock event, so getPinSyncTable can hand the mobile app a
// current-status snapshot without a separate per-employee query. This
// is what lets the app determine in/out/break offline.
export const onClockEventCreated = onDocumentCreated(
  {
    document: "companies/{companyId}/clockEvents/{eventId}",
    secrets: [MAPBOX_TOKEN, REKOGNITION_ACCESS_KEY_ID, REKOGNITION_SECRET_ACCESS_KEY],
  },
  async (event) => {
    const data = event.data?.data();
    if (!data || !data.employeeId) return;

    const companyId = event.params.companyId;
    const employeeId = data.employeeId as string;
    const employeesRef = db.collection("companies").doc(companyId).collection("employees");
    const jobSitesRef = db.collection("companies").doc(companyId).collection("jobSites");

    // Geolocation (Pro): data.location is only ever a raw {lat,lng}/null at
    // write time (mobile app / temp link) - the client never resolves an
    // address, a distance, a geofence classification, or (new, auto site
    // detection) the site itself - that would let a tampered client just
    // claim "inside" or pick whichever site it likes. The supervisor app
    // only attempts a fix for Pro companies, so its Core events have no
    // `location` key at all - checking that key, rather than the company's
    // plan, skips a company-doc read for them. Employee App punches
    // (Phase 6) carry a location on every plan; a Core one costs that one
    // read and then nothing else here (no geocode, no geofence).
    //
    // Admin manual entries (source: "adminManual") are exempt from
    // geofencing entirely, not just enforcement - there's no real GPS fix
    // to compare for one, so labeling it "outside" would be misleading.
    const locationAttempted = data.source !== "adminManual" && data.location !== undefined;
    let companyIsPro = false;
    // Phase 10 (D16 a): "Ask for job site each time" (website App Settings)
    // on keeps the supervisor's pick - the server never re-detects over it.
    // A company that never saved this setting (prod companyA at release)
    // keeps the pre-release behaviour: re-detect (prod-readiness item 6 A).
    // It moves to the saved value on its first Settings save (the website,
    // live and new, writes the whole map with the toggle), and
    // createCompany saves it for every new company.
    let askJobSiteEachTime = true;
    if (locationAttempted) {
      const companySnap = await db.collection("companies").doc(companyId).get();
      companyIsPro = isProPlan(companySnap.data()?.planTier as string | undefined);
      askJobSiteEachTime = resolveAskJobSiteEachTime(companySnap.data()?.appSettings);
    }

    // Auto site detection (Pro) - only the mobile app's own clock-in/out
    // (source "pin") ever has an ambiguous site to resolve; a temp link's
    // site is fixed at link-generation time (tempClockLinks.ts) and is
    // never auto-detected, and a supervisor override's site is whatever the
    // supervisor picked. resolvedSiteId stays undefined ("leave the
    // client's siteId alone") whenever detection doesn't apply at all - a
    // Core company, a Pro company with zero fenced sites (both must "keep
    // today's flow exactly"), or a non-pin/non-in/out event.
    // "employeeApp" is left out on purpose: employeeClockPunch already
    // picked its site before the write (Phase 6: Pro + a good fix inside a
    // site = that site, else crew code site -> single assigned -> none),
    // using the same detectClockInSite helper as this branch. Running this
    // branch for it would null the Phase 3 site on "no match".
    const isPinInOrOut =
      companyIsPro && data.source === "pin" && (data.type === "in" || data.type === "out");

    let resolvedSiteId: string | null | undefined;
    let resolvedSiteName: string | null | undefined;
    let siteCorrected = false;
    // false = the site was set back to the shift's clock-in site (a
    // supervisor clock-out that couldn't detect) - no Auto-detected tag.
    let resolvedAutoDetected = true;
    let siteMismatch = false;
    let resolvedGeofenceApplicable = false;
    let resolvedGeofenceStatus: GeofenceStatus | null = null;
    let resolvedDistanceM: number | null = null;

    let employeeData:
      | { assignedSiteIds?: string[]; lastEventSiteId?: string | null; lastEventSiteName?: string }
      | undefined;

    if (isPinInOrOut) {
      const employeeSnap = await employeesRef.doc(employeeId).get();
      employeeData = employeeSnap.data() as typeof employeeData;

      const rawLocation = data.location as { lat: number; lng: number } | null;
      const accuracyM = (data.locationAccuracyM as number | null | undefined) ?? null;
      const clientSiteId = (data.siteId as string | null | undefined) ?? null;

      if (data.type === "in") {
        // Attribution - every active, located site is a candidate here,
        // geofenced or not (Geofencing Part 5: "requireGeofence" controls
        // enforcement, not whether a site can be matched at all). A site
        // with no saved coordinates still can't be matched - see
        // SitesSection.tsx's own nudge for that remaining gap.
        // Phase 10 F1/F2 - the same pickDetectedClockInSite as the Employee
        // App clock-in (geofencing.ts):
        //   - "Ask for job site each time" on (D16 a): the pick is kept
        //   - detected: that site, even unassigned (siteMismatch flags it)
        //   - noMatch (fix 100 m or better, inside no site): no site
        //   - fallback (no usable fix D15 b, a 100-500 m fix inside none
        //     of the assigned sites D18 b): the pick is kept
        // A kept pick still gets its geofence badge (geofenceForKeptSite).
        const allCandidates = await loadDetectableSites(jobSitesRef);
        const hasLocatedSite = allCandidates.some((s) => typeof s.lat === "number" && typeof s.lng === "number");
        if (hasLocatedSite) {
          const pick = askJobSiteEachTime
            ? ({ kind: "fallback" } as const)
            : pickDetectedClockInSite(rawLocation, accuracyM, allCandidates, employeeData?.assignedSiteIds);
          const geofence =
            pick.kind === "fallback"
              ? geofenceForKeptSite(rawLocation, accuracyM, allCandidates, clientSiteId)
              : geofenceForDetectedSite(rawLocation, accuracyM, allCandidates, pick);
          if (pick.kind !== "fallback") {
            resolvedSiteId = pick.kind === "detected" ? pick.siteId : null;
            resolvedSiteName = pick.kind === "detected" ? pick.siteName : null;
            siteCorrected = resolvedSiteId !== clientSiteId;
            // Site mismatch (info-only) - shared with the Employee App
            // clock-in (geofencing.ts isSiteMismatch).
            siteMismatch = isSiteMismatch(resolvedSiteId, employeeData?.assignedSiteIds);
          }
          resolvedGeofenceApplicable = geofence.applicable;
          resolvedGeofenceStatus = geofence.status;
          resolvedDistanceM = geofence.distanceM;
        }
      } else {
        // type === "out" (fix round 2, F a): its own detection, same rule
        // as the clock-in (pickDetectedClockInSite). Its fallback is the
        // shift's clock-in site = the employee's lastEventSiteId (set by
        // clock-ins and clock-outs only, never breaks):
        //   - "Ask for job site each time" on: the clock-in site (there is
        //     no picker on a clock-out)
        //   - detected: that site, Auto-detected (never a mismatch flag -
        //     only a clock-in raises it, H a)
        //   - noMatch (fix 100 m or better inside no site): no site
        //   - fallback (no usable fix, a rough fix outside the assigned
        //     sites, no located site): the clock-in site, not tagged
        // Geofence badge (D a): the detected site's fence; noMatch = the
        // fenced-only check; fallback = the clock-in site's fence.
        // Gated on "any active site exists", same as before.
        const activeSitesExist = await jobSitesRef.where("active", "==", true).limit(1).get();
        if (!activeSitesExist.empty) {
          const allCandidates = await loadDetectableSites(jobSitesRef);
          const shiftSiteId = employeeData?.lastEventSiteId ?? null;
          const pick = askJobSiteEachTime
            ? ({ kind: "fallback" } as const)
            : pickDetectedClockInSite(rawLocation, accuracyM, allCandidates, employeeData?.assignedSiteIds);
          if (pick.kind === "fallback") {
            resolvedSiteId = shiftSiteId;
            resolvedSiteName = employeeData?.lastEventSiteName ?? null;
            resolvedAutoDetected = false;
          } else {
            resolvedSiteId = pick.kind === "detected" ? pick.siteId : null;
            resolvedSiteName = pick.kind === "detected" ? pick.siteName : null;
          }
          siteCorrected = resolvedSiteId !== clientSiteId;
          const geofence =
            pick.kind === "fallback"
              ? geofenceForKeptSite(rawLocation, accuracyM, allCandidates, shiftSiteId)
              : geofenceForDetectedSite(rawLocation, accuracyM, allCandidates, pick);
          resolvedGeofenceApplicable = geofence.applicable;
          resolvedGeofenceStatus = geofence.status;
          resolvedDistanceM = geofence.distanceM;
        }
      }
    }

    // Employee App clock-in (Phase 6): employeeClockPunch already set
    // siteMismatch with the same isSiteMismatch (detected site only), so
    // the site-mismatch alert below fires the same as for a pin punch.
    if (isServerSitedSource(data.source) && data.type === "in" && data.siteMismatch === true) {
      siteMismatch = true;
    }

    // Phase 10 (D19 a): a supervisor-app break (and the automatic break end
    // before a clock-out) and a supervisor override clock-out take the
    // site of that shift's clock-in - the same rule the Employee App
    // already follows, so one shift never shows two sites. Admin manual
    // entries keep the site the admin chose; Employee App events already
    // carry the shift's site (employeeClockPunch).
    const copiedSite = copiesShiftSite(data)
      ? await shiftClockInSite(companyId, employeeId, data.timestamp as admin.firestore.Timestamp | undefined)
      : undefined;

    const siteWasResolved = resolvedSiteId !== undefined;
    const finalSiteId = siteWasResolved
      ? resolvedSiteId
      : copiedSite
        ? copiedSite.siteId
        : ((data.siteId as string | null | undefined) ?? null);
    const finalSiteName = siteWasResolved
      ? (resolvedSiteName ?? "")
      : copiedSite
        ? copiedSite.siteName
        : ((data.siteName as string | undefined) ?? "");

    // Ordering guard (sync speed step 4): the mobile app now sends several
    // employees' events in parallel, and any phone can deliver an older
    // offline punch after a newer one has already landed. Only move
    // lastEventType forward - an event older than the stored
    // lastEventTimestamp must never overwrite a newer status (that would
    // e.g. flip someone who clocked out back to "in"). In a transaction so
    // two events for one employee landing together can't both pass the
    // check and finish in the wrong order. Equal timestamps still apply,
    // same as before. An event with no timestamp keeps the old behavior
    // (always applies, server time).
    //
    // Compares (and stores) the event's EFFECTIVE time - adjustedTimestamp
    // ?? timestamp, the same rule autoClockOut/autoBreak/clockStatus use -
    // so the stored lastEventTimestamp is always on the same basis as what
    // the next event is compared against.
    const eventTs = ((data.adjustedTimestamp as admin.firestore.Timestamp | undefined) ??
      (data.timestamp as admin.firestore.Timestamp | undefined)) as admin.firestore.Timestamp | undefined;
    await db
      .runTransaction(async (tx) => {
        const employeeRef = employeesRef.doc(employeeId);
        const employeeSnap = await tx.get(employeeRef);
        // Employee doc may not exist in edge cases (e.g. deleted between
        // event write and this trigger firing) - nothing to update, this
        // field is a denormalized convenience, not the source of truth.
        if (!employeeSnap.exists) return;
        const stored = employeeSnap.get("lastEventTimestamp") as admin.firestore.Timestamp | null | undefined;
        if (
          eventTs &&
          typeof eventTs.toMillis === "function" &&
          stored &&
          typeof stored.toMillis === "function" &&
          eventTs.toMillis() < stored.toMillis()
        ) {
          console.info("lastEventType kept: older event arrived after a newer one", {
            companyId,
            eventId: event.params.eventId,
            employeeId,
            eventType: data.type,
            eventMs: eventTs.toMillis(),
            storedMs: stored.toMillis(),
          });
          return;
        }
        // Breaks have nothing to do with site: they keep the clock-in's
        // site as the employee's current site, so the clock-out after a
        // break can still check its geofence against it.
        const isBreak = data.type === "breakStart" || data.type === "breakEnd";
        tx.update(employeeRef, {
          lastEventType: data.type,
          lastEventTimestamp: eventTs ?? admin.firestore.FieldValue.serverTimestamp(),
          ...(isBreak ? {} : { lastEventSiteId: finalSiteId, lastEventSiteName: finalSiteName }),
        });
      })
      .catch((err) => {
        console.warn("Failed to update employee lastEventType", { companyId, eventId: event.params.eventId, error: String(err) });
      });

    const copiedChanged =
      !!copiedSite && (copiedSite.siteId !== ((data.siteId as string | null | undefined) ?? null) || copiedSite.siteName !== data.siteName);
    if (copiedChanged) {
      await event.data!.ref.update({ siteId: copiedSite!.siteId, siteName: copiedSite!.siteName }).catch((err) => {
        console.error("Failed to copy the shift site onto clock event", event.params.eventId, err);
      });
    }

    if (siteWasResolved || resolvedGeofenceApplicable) {
      const eventUpdates: Record<string, unknown> = {};
      if (siteWasResolved) {
        eventUpdates.siteId = resolvedSiteId;
        eventUpdates.siteName = resolvedSiteName ?? "";
        if (resolvedAutoDetected) eventUpdates.siteAutoDetected = true;
        if (siteCorrected) eventUpdates.siteCorrected = true;
        if (siteMismatch) eventUpdates.siteMismatch = true;
      }
      if (resolvedGeofenceApplicable) {
        eventUpdates.geofenceStatus = resolvedGeofenceStatus;
        eventUpdates.distanceFromSiteM = resolvedDistanceM;
      }
      await event.data!.ref.update(eventUpdates).catch((err) => {
        console.error("Failed to apply site resolution to clock event", event.params.eventId, err);
      });
    }

    // Every new clock-in starts a session that needs admin review before
    // it can appear in an approved Excel export. Only fires for
    // type == "in" - breakStart/breakEnd/out belong to a session whose
    // approval doc was already created when that session's "in" fired.
    // NOTE: date is derived from the function's server timezone - a
    // clock-in right around midnight could land on the "wrong" date row.
    const isReasonedOverride =
      data.source === "supervisorOverride" &&
      typeof data.reason === "string" &&
      data.reason.length >= OVERRIDE_REASON_MIN_LENGTH &&
      data.reason.length <= OVERRIDE_REASON_MAX_LENGTH &&
      !!data.overrideEventId;

    if (data.type === "in") {
      const ts: Date = data.timestamp ? data.timestamp.toDate() : new Date();
      const dateKey = localDateKey(ts);

      await db
        .collection("companies")
        .doc(companyId)
        .collection("timesheetApprovals")
        .doc(event.params.eventId)
        .set({
          employeeId,
          employeeName: data.employeeName ?? "",
          date: dateKey,
          siteId: finalSiteId,
          siteName: finalSiteName,
          status: "pending",
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          ...(isReasonedOverride
            ? {
                flags: [
                  {
                    type: "SUPERVISOR_OVERRIDE",
                    severity: "info",
                    overrideEventId: data.overrideEventId,
                    // FieldValue.serverTimestamp() can't be used inside an
                    // array element, so this uses a concrete timestamp
                    // instead - it's set at function-execution time, which
                    // is effectively "now" on the server either way.
                    createdAt: admin.firestore.Timestamp.now(),
                  },
                ],
              }
            : {}),
        })
        .catch((err) => {
          console.error("Failed to create timesheetApproval for", event.params.eventId, err);
        });

      // Scheduling V1 Step 6: match this clock-in to the employee's shift
      // (by its own punch time - a late-synced offline punch is matched by
      // when it happened, not when it arrived) and save shiftId +
      // scheduledJobId. Uses the site this trigger just settled on. Never
      // throws; skipped if the session is somehow already approved.
      await rematchClockInSafe(companyId, event.params.eventId, { siteId: finalSiteId ?? null });
    }

    // Employee App Phase 4: a punch queued on the phone (queued - synced
    // late or not) can land in a shift whose timesheet an admin already
    // approved. It stays approved (decided 2026-10-28) - the admin just gets
    // a syncedLateApproved alert (web only, no push) to take a look. A late
    // clock-in starts its own new pending approval above, so only
    // out/breaks can hit an approved one.
    if (data.queued === true && data.type !== "in") {
      await alertIfLateIntoApproved(companyId, employeeId, event.params.eventId, data).catch((err) => {
        console.warn("Late-sync approved-timesheet check failed", event.params.eventId, err);
      });
    }

    // Supervisor overrides: upsert the shared overrideEvents doc for this
    // batch - arrayUnion on employeeIds is safe against out-of-order or
    // concurrent writes from the same multi-employee override batch, since
    // each ClockEvent in the batch carries the same overrideEventId. For a
    // clock-in, the timesheetApproval doc was just created above; any other
    // direction targets a session that's already open, so find that
    // session's clock-in event and flag its existing approval doc instead.
    if (isReasonedOverride) {
      const overrideEventId = data.overrideEventId as string;

      await db
        .collection("companies")
        .doc(companyId)
        .collection("overrideEvents")
        .doc(overrideEventId)
        .set(
          {
            companyId,
            siteId: data.siteId ?? null,
            siteName: data.siteName ?? "",
            supervisorId: data.authorizedById ?? null,
            supervisorName: data.authorizedByName ?? null,
            action: data.type,
            reason: data.reason,
            employeeIds: admin.firestore.FieldValue.arrayUnion(employeeId),
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        )
        .catch((err) => {
          console.error("Failed to upsert overrideEvent", overrideEventId, err);
        });

      if (data.type !== "in") {
        const eventTs: admin.firestore.Timestamp =
          data.timestamp ?? admin.firestore.Timestamp.now();

        const openSessionSnap = await db
          .collection("companies")
          .doc(companyId)
          .collection("clockEvents")
          .where("employeeId", "==", employeeId)
          .where("type", "==", "in")
          .where("timestamp", "<", eventTs)
          .orderBy("timestamp", "desc")
          .limit(1)
          .get()
          .catch((err) => {
            console.error("Failed to find open session for override flag", employeeId, err);
            return null;
          });

        const clockInDoc =
          openSessionSnap && !openSessionSnap.empty ? openSessionSnap.docs[0] : null;

        if (clockInDoc) {
          await db
            .collection("companies")
            .doc(companyId)
            .collection("timesheetApprovals")
            .doc(clockInDoc.id)
            .update({
              flags: admin.firestore.FieldValue.arrayUnion({
                type: "SUPERVISOR_OVERRIDE",
                severity: "info",
                overrideEventId,
                createdAt: admin.firestore.Timestamp.now(),
              }),
            })
            .catch((err) => {
              console.error(
                "Failed to flag timesheetApproval for override",
                clockInDoc.id,
                err
              );
            });
        }
      }
    }

    // Reverse geocode the raw fix into a human-readable "near" address, and
    // (for anything the auto-detection resolution above didn't already
    // handle - temp link, supervisor override, or any other non-pin/
    // non-in-out source) fall back to the original single-site distance/
    // geofenceStatus lookup by whatever siteId the client wrote. Runs after
    // everything else above so a slow/failed geocode never delays the
    // timesheetApproval/overrideEvent writes those features depend on.
    if (locationAttempted && companyIsPro) {
      const rawLocation = data.location as { lat: number; lng: number } | null;
      const hasFix =
        !!rawLocation && typeof rawLocation.lat === "number" && typeof rawLocation.lng === "number";

      const updates: Record<string, unknown> = {};

      if (hasFix) {
        const { lat, lng } = rawLocation as { lat: number; lng: number };
        const locationAddress = await reverseGeocode(lat, lng);
        if (locationAddress) updates.locationAddress = locationAddress;
      }

      // Employee App (Phase 6) saves a location on breaks too, but breaks
      // never get a geofence badge (a supervisor break has no location at
      // all). Its clock in/out do, against the site the punch was given.
      const isEmployeeAppBreak = isServerSitedSource(data.source) && data.type !== "in" && data.type !== "out";
      if (!isPinInOrOut && !isEmployeeAppBreak) {
        // finalSiteId: the event's own site, or the shift's clock-in site
        // copied above (Phase 10 D19 a - an override clock-out).
        const siteId = finalSiteId;
        const siteSnap = siteId ? await jobSitesRef.doc(siteId).get() : null;
        const site = siteSnap?.data() as
          | { lat?: number; lng?: number; radiusMeters?: number; requireGeofence?: boolean }
          | undefined;

        if (hasFix) {
          const { lat, lng } = rawLocation as { lat: number; lng: number };
          let distanceFromSiteM: number | null = null;
          if (site && typeof site.lat === "number" && typeof site.lng === "number") {
            distanceFromSiteM = Math.round(haversineMeters(lat, lng, site.lat, site.lng));
          }
          updates.distanceFromSiteM = distanceFromSiteM;
        }

        const fix = hasFix ? (rawLocation as { lat: number; lng: number }) : null;
        const fixAccuracyM = (data.locationAccuracyM as number | null | undefined) ?? null;
        // Phase 10 (E3 b): an Employee App clock-in with no site ("Not
        // specified") gets the same fenced-only check as a supervisor
        // clock-in that matched no site - someone nowhere near a geofenced
        // site is still flagged "outside", with the distance to the
        // nearest one.
        // Fix round 2 (D a): an Employee App clock-out that matched no site
        // gets the same check.
        const noSiteEmployeeClockIn = isServerSitedSource(data.source) && (data.type === "in" || data.type === "out") && !siteId;
        const geofence = noSiteEmployeeClockIn
          ? geofenceForKeptSite(fix, fixAccuracyM, await loadDetectableSites(jobSitesRef), null)
          : classifyGeofence(fix, fixAccuracyM, site);
        if (noSiteEmployeeClockIn && geofence.applicable) updates.distanceFromSiteM = geofence.distanceM;
        if (geofence.applicable) {
          updates.geofenceStatus = geofence.status;
        }
        // Feeds the alert-generation call at the bottom of this trigger -
        // the pin in/out path above already set these from its own
        // detection, this is the equivalent for temp link/supervisor
        // override/any other non-pin source.
        resolvedGeofenceApplicable = geofence.applicable;
        resolvedGeofenceStatus = geofence.status;
        resolvedDistanceM = geofence.distanceM;
      }

      if (Object.keys(updates).length > 0) {
        await event.data!.ref.update(updates).catch((err) => {
          console.error("Failed to enrich clock event location", event.params.eventId, err);
        });
      }
    }

    // Device Recognition Pro - runs last, fully isolated from everything
    // above. handleDeviceTracking never throws (its own try/catch
    // swallows everything), so this can never fail the trigger; the
    // extra .catch here is belt-and-suspenders against a future edit to
    // that function accidentally removing its internal guard.
    await handleDeviceTracking(event).catch(() => {});

    // Employee App Phase 8 (leave tracking): any clock-out - the phone's,
    // a supervisor's, an admin's or an auto clock-out - ends the employee's
    // open "left" / "tracking off" stretches at the clock-out time. Fully
    // isolated: it only ever touches siteExits, never this event, and never
    // throws (closeOpenSiteExits catches everything).
    if (data.type === "out") {
      const outMs = (data.adjustedTimestamp ?? data.timestamp)?.toMillis?.() ?? Date.now();
      await closeOpenSiteExits(companyId, employeeId, outMs, data.source === "autoClockOut" ? "autoClockOut" : "clockOut");
      // 12/02: the shift this clock-out ended (Approvals "Clocked out
      // early" flag). Never throws.
      await stampClockOutsForEventSafe(companyId, event.params.eventId);
    }

    // Phone sync always wins (Auto Clock-Out) - fully isolated from
    // everything above: never blocks or rejects the real punch that just
    // landed, since that write already succeeded before this trigger ever
    // ran. Only a non-auto "out" event can close out an auto clock-out, so
    // this returns immediately for every other event (including the auto
    // event's own create, which must never try to override itself).
    // "That shift" is matched by the latest clock-in whose own effective
    // time is <= this out event's effective time - not "the employee's
    // most recent clock-in" - so a late-arriving offline punch for an
    // earlier shift can never be matched against a newer shift that
    // already started (e.g. the auto-out fired Monday, the employee got
    // clocked in again Tuesday before Monday's real punch finally synced).
    if (data.type === "out" && data.source !== "autoClockOut") {
      try {
        const outTs: admin.firestore.Timestamp = data.timestamp ?? admin.firestore.Timestamp.now();
        const matchSnap = await db
          .collection("companies")
          .doc(companyId)
          .collection("clockEvents")
          .where("employeeId", "==", employeeId)
          .where("type", "==", "in")
          .where("timestamp", "<=", outTs)
          .orderBy("timestamp", "desc")
          .limit(1)
          .get();

        if (!matchSnap.empty) {
          const clockInDoc = matchSnap.docs[0];
          const autoOutRef = db
            .collection("companies")
            .doc(companyId)
            .collection("clockEvents")
            .doc(`auto-${clockInDoc.id}`);
          const autoOutSnap = await autoOutRef.get();

          if (autoOutSnap.exists) {
            const batch = db.batch();
            batch.delete(autoOutRef);
            batch.delete(
              db
                .collection("companies")
                .doc(companyId)
                .collection("clockEvents")
                .doc(`auto-break-${clockInDoc.id}`)
            );
            await batch.commit();

            // Mirrors functions/src/autoClockOut.ts's own alert id exactly
            // (buildAlertId's `autoout-<clockInEventId>-<dateKey>`, where
            // dateKey is the clock-in's own effective date) - there's no
            // other way to look this alert up, since it isn't keyed by the
            // auto-out event's id at all.
            const clockInData = clockInDoc.data() as {
              timestamp?: admin.firestore.Timestamp;
              adjustedTimestamp?: admin.firestore.Timestamp;
            };
            const clockInTs = clockInData.adjustedTimestamp ?? clockInData.timestamp ?? outTs;
            const dateKey = localDateKey(clockInTs.toDate());
            await db
              .collection("companies")
              .doc(companyId)
              .collection("alerts")
              .doc(`autoout-${clockInDoc.id}-${dateKey}`)
              .delete()
              .catch((err) => {
                console.warn("Failed to clear autoClockOut alert after real punch synced", {
                  companyId,
                  clockInEventId: clockInDoc.id,
                  error: String(err),
                });
              });
          }
        }
      } catch (err) {
        console.warn("Phone-sync-wins check failed", { eventId: event.params.eventId, companyId, error: String(err) });
      }
    }

    // Alert generation - fully isolated from everything above: runs AFTER
    // the real clock-event logic, each check in its own try/catch, and
    // never declines/flags/modifies the clock event itself. A failure
    // here is swallowed, not rethrown - a bad alert must never break
    // clock-in/out.
    // Scheduling V1 Step 10: true = this punch belongs to a scheduled shift
    // and its shift alert toggle is on, so the business-hours late / early
    // alert is skipped (never two alerts for one punch). A failure = false.
    let shiftAlertHandled = false;
    try {
      shiftAlertHandled = await checkShiftPunch(companyId, event.params.eventId, data);
    } catch (err) {
      console.warn("Shift alert failed", { eventId: event.params.eventId, companyId, error: String(err) });
    }
    try {
      if (!shiftAlertHandled) await checkLateClockIn(companyId, event.params.eventId, data);
    } catch (err) {
      console.warn("Alert generation failed", { eventId: event.params.eventId, companyId, error: String(err) });
    }
    try {
      if (!shiftAlertHandled) await checkEarlyClockOut(companyId, event.params.eventId, data);
    } catch (err) {
      console.warn("Alert generation failed", { eventId: event.params.eventId, companyId, error: String(err) });
    }
    try {
      await checkOutsideGeofence(
        companyId,
        event.params.eventId,
        data,
        { applicable: resolvedGeofenceApplicable, status: resolvedGeofenceStatus, distanceM: resolvedDistanceM },
        { siteId: finalSiteId ?? null, siteName: finalSiteName || null }
      );
    } catch (err) {
      console.warn("Alert generation failed", { eventId: event.params.eventId, companyId, error: String(err) });
    }
    try {
      await checkSiteMismatch(
        companyId,
        event.params.eventId,
        data,
        siteMismatch,
        { siteId: finalSiteId ?? null, siteName: finalSiteName || null }
      );
    } catch (err) {
      console.warn("Alert generation failed", { eventId: event.params.eventId, companyId, error: String(err) });
    }

    // Face Verification (Pro) - runs last, fully isolated from every check
    // above: its own try/catch, never rethrows (checkFaceMatch already
    // never throws internally either - this is belt-and-suspenders, same
    // as handleDeviceTracking's extra .catch above). A slow or failed AWS
    // call can never delay or fail the clock event write, the
    // timesheetApproval/overrideEvent writes, or any alert check above
    // it. checkFaceMatch re-fetches the event itself and does its own
    // Pro/enabled/pfp guards - see functions/src/rekognition.ts.
    // No source filter: every source with a clock photo goes through it,
    // including "employeeApp" (Pro + clock photo + reference selfie = check;
    // no selfie or Core = no check).
    // claim: the mobile app now attaches the photo after the doc (sync
    // speed step 3), so onClockEventPhotoAdded below may also see it -
    // the claim makes sure only one of the two runs the check. For an
    // event created without a photo this returns early (no photoUrl yet)
    // and onClockEventPhotoAdded does the check once the photo lands.
    try {
      await checkFaceMatch(companyId, event.params.eventId, { claim: true });
    } catch (err) {
      console.warn("Face check failed", { eventId: event.params.eventId, companyId, error: String(err) });
    }
  }
);

// Face check for a photo that arrives after its clock event (sync speed
// step 3: the mobile app writes the event doc first with photoPending:
// true and no photoUrl, uploads the photo, then merges photoUrl in).
// Fires on every clock event update, so it exits on the first line for
// anything but "photoUrl went from absent/empty to set". Old app versions
// write photoUrl at create time, which never matches here - their check
// stays in onClockEventCreated, exactly as before.
export const onClockEventPhotoAdded = onDocumentUpdated(
  {
    document: "companies/{companyId}/clockEvents/{eventId}",
    secrets: [REKOGNITION_ACCESS_KEY_ID, REKOGNITION_SECRET_ACCESS_KEY],
  },
  async (event) => {
    const before = event.data?.before.data() as { photoUrl?: string | null } | undefined;
    const after = event.data?.after.data() as { photoUrl?: string | null; faceCheck?: unknown } | undefined;
    if (!after?.photoUrl || before?.photoUrl || after.faceCheck) return;
    try {
      await checkFaceMatch(event.params.companyId, event.params.eventId, { claim: true });
    } catch (err) {
      console.warn("Face check failed", { eventId: event.params.eventId, companyId: event.params.companyId, error: String(err) });
    }
  }
);

export const correctClockEvent = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  // Same input the live website has always sent ({ eventId, newTimestamp,
  // reason? }) - see clockCorrectionValidators.ts.
  const parsed = correctClockEventSchema.safeParse(request.data ?? {});
  if (!parsed.success) {
    throw new HttpsError("invalid-argument", parsed.error.issues[0]?.message ?? "Invalid correction.");
  }
  const { eventId, newTimestamp: newTimestampMs, reason } = parsed.data;
  // Task 4: only shifts on the caller's sites (rule 1).
  await requireEventShiftSite(caller, eventId);

  if (newTimestampMs > Date.now() + CORRECTION_FUTURE_SLACK_MS) {
    throw new HttpsError("invalid-argument", "That time is in the future. Pick a time that has already happened.");
  }

  const eventsCol = db.collection("companies").doc(callerCompanyId).collection("clockEvents");
  const eventRef = eventsCol.doc(eventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) {
    throw new HttpsError("not-found", "Clock event not found.");
  }
  const event = eventSnap.data() as {
    employeeId?: string;
    type?: string;
    timestamp?: admin.firestore.Timestamp;
    adjustedTimestamp?: admin.firestore.Timestamp;
    adjustmentHistory?: Array<Record<string, unknown>>;
  };

  const previousValue = event.adjustedTimestamp ?? event.timestamp;
  if (!previousValue) {
    throw new HttpsError("failed-precondition", "Clock event has no existing timestamp to correct.");
  }

  {
    const lockMessage = await sessionLockMessage(callerCompanyId, eventId, event);
    if (lockMessage) throw new HttpsError("failed-precondition", lockMessage);
  }

  // Order check: the corrected time must stay strictly between this
  // employee's previous and next events (by effective time). Only events
  // whose effective time lies between the old and the new time can be
  // crossed, so only that span is read - padded by a week on the raw
  // timestamp to catch an event an earlier correction moved into it
  // (uses the existing employeeId + timestamp index).
  if (typeof event.employeeId === "string" && event.employeeId) {
    const currentMs = previousValue.toMillis();
    const pad = 7 * 24 * 60 * 60 * 1000;
    const lo = Math.min(currentMs, newTimestampMs) - pad;
    const hi = Math.max(currentMs, newTimestampMs) + pad;
    const span = await eventsCol
      .where("employeeId", "==", event.employeeId)
      .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(lo))
      .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(hi))
      .orderBy("timestamp", "asc")
      .get();
    const others = span.docs.map((d) => {
      const data = d.data() as { type?: string; timestamp?: admin.firestore.Timestamp; adjustedTimestamp?: admin.firestore.Timestamp };
      const eff = data.adjustedTimestamp ?? data.timestamp;
      return { id: d.id, type: String(data.type ?? ""), ms: eff ? eff.toMillis() : NaN };
    });
    const conflict = findCorrectionConflict(others, eventId, currentMs, newTimestampMs);
    if (conflict) {
      throw new HttpsError("failed-precondition", correctionConflictMessage(String(event.type ?? ""), conflict));
    }
  }

  const newTimestamp = admin.firestore.Timestamp.fromMillis(newTimestampMs);

  let changedByName = "Admin";
  const callerSnap = await db.collection("users").doc(request.auth.uid).get();
  if (callerSnap.exists) {
    const callerData = callerSnap.data() as { name?: string };
    if (callerData.name) {
      changedByName = callerData.name;
    }
  }

  const adjustment = {
    fieldChanged: "timestamp",
    previousValue,
    newValue: newTimestamp,
    changedByUid: request.auth.uid,
    changedByName,
    changedAt: admin.firestore.Timestamp.now(),
    ...(reason ? { reason } : {}),
  };

  await eventRef.update({
    adjustedTimestamp: newTimestamp,
    adjustmentHistory: admin.firestore.FieldValue.arrayUnion(adjustment),
  });

  // Scheduling V1 Step 6 (decision 11): a moved clock-in may now match
  // another shift (pending only - the approved check above already ran).
  // 12/02: a moved clock-out -> its clock-out check again.
  if (event.type === "in") await rematchClockInSafe(callerCompanyId, eventId);
  else await stampClockOutsForEventSafe(callerCompanyId, eventId);

  return { success: true };
});

// Face Verification (Pro) secrets are bound here too (6.6) - reassigning
// re-runs checkFaceMatch directly below, rather than relying on a trigger
// re-fire that onCreate (unlike onDocumentWritten) can never give it.
export const reassignClockEvent = onCall({ secrets: [REKOGNITION_ACCESS_KEY_ID, REKOGNITION_SECRET_ACCESS_KEY] }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const eventId = (request.data && request.data.eventId ? String(request.data.eventId) : "").trim();
  // Task 4: only shifts on the caller's sites (rule 1).
  await requireEventShiftSite(caller, eventId);
  const newEmployeeId = (request.data && request.data.newEmployeeId ? String(request.data.newEmployeeId) : "").trim();
  const reason = request.data && typeof request.data.reason === "string"
    ? request.data.reason.trim()
    : undefined;

  if (!eventId) {
    throw new HttpsError("invalid-argument", "eventId is required.");
  }
  if (!newEmployeeId) {
    throw new HttpsError("invalid-argument", "newEmployeeId is required.");
  }

  const eventRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("clockEvents")
    .doc(eventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) {
    throw new HttpsError("not-found", "Clock event not found.");
  }
  const event = eventSnap.data() as {
    employeeId?: string;
    employeeName?: string;
    type?: string;
    timestamp?: admin.firestore.Timestamp;
    adjustmentHistory?: Array<Record<string, unknown>>;
  };

  if (event.employeeId === newEmployeeId) {
    throw new HttpsError("failed-precondition", "Event is already assigned to that employee.");
  }

  {
    const lockMessage = await sessionLockMessage(callerCompanyId, eventId, event);
    if (lockMessage) throw new HttpsError("failed-precondition", lockMessage);
  }

  const newEmployeeRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("employees")
    .doc(newEmployeeId);
  const newEmployeeSnap = await newEmployeeRef.get();
  if (!newEmployeeSnap.exists) {
    throw new HttpsError("not-found", "Target employee not found.");
  }
  const newEmployee = newEmployeeSnap.data() as {
    name?: string;
    active?: boolean;
    subcontractorId?: string | null;
    subcontractorName?: string | null;
  };
  if (!newEmployee.active) {
    throw new HttpsError("failed-precondition", "Target employee is not active.");
  }

  let changedByName = "Admin";
  const callerSnap = await db.collection("users").doc(request.auth.uid).get();
  if (callerSnap.exists) {
    const callerData = callerSnap.data() as { name?: string };
    if (callerData.name) {
      changedByName = callerData.name;
    }
  }

  const adjustment = {
    fieldChanged: "employeeId",
    previousValue: event.employeeName ?? "Unknown",
    newValue: newEmployee.name ?? "Unknown",
    changedByUid: request.auth.uid,
    changedByName,
    changedAt: admin.firestore.Timestamp.now(),
    ...(reason ? { reason } : {}),
  };

  // Reassigning an event to a different employee also re-snapshots
  // that employee's current subcontractor onto the event. This keeps
  // subcontractor payroll reports correct: the event should follow
  // whichever company the *new* employee belongs to, not whatever the
  // original employee's company was.
  //
  // Face Verification (Pro) 6.6 - the old faceCheck compared the WRONG
  // person, so it's deleted here rather than left stale. onClockEventCreated
  // only fires on CREATE, so nothing else will ever redo this check after a
  // reassign - checkFaceMatch is called directly below instead.
  await eventRef.update({
    employeeId: newEmployeeId,
    employeeName: newEmployee.name ?? "Unknown",
    subcontractorId: newEmployee.subcontractorId ?? null,
    subcontractorName: newEmployee.subcontractorName ?? null,
    adjustmentHistory: admin.firestore.FieldValue.arrayUnion(adjustment),
    faceCheck: admin.firestore.FieldValue.delete(),
  });

  // Isolated from the reassign itself, same reasoning as
  // onClockEventCreated's own face check - a slow/failed AWS call must
  // never fail the reassign call the admin is waiting on.
  try {
    await checkFaceMatch(callerCompanyId, eventId);
  } catch (err) {
    console.warn("Face check failed after reassign", { eventId, companyId: callerCompanyId, error: String(err) });
  }

  // Scheduling V1 Step 6: a clock-in on another employee = their shifts.
  if (event.type === "in") await rematchClockInSafe(callerCompanyId, eventId);
  else await stampClockOutsForEventSafe(callerCompanyId, eventId);

  return { success: true };
});

// Session review (Timesheet Approvals): the wrong-PIN fix. Moves EVERY event
// of one finished session (clock-in, breaks, clock-out) to another employee
// in a single transaction - all or nothing, so a session can never end up
// split between two people. Refused when the session is approved, or when
// the target employee has time overlapping it. Each moved event gets the
// same "employeeId" adjustmentHistory entry reassignClockEvent writes, the
// session's approval doc, site exits and shift comments follow the new
// employee in the same transaction, and the face check is
// re-run against the new employee's reference photo (a failed match shows
// up as the usual red "Face mismatch" warning).
export const reassignClockSession = onCall({ secrets: [REKOGNITION_ACCESS_KEY_ID, REKOGNITION_SECRET_ACCESS_KEY] }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const parsed = reassignClockSessionSchema.safeParse(request.data ?? {});
  if (!parsed.success) {
    throw new HttpsError("invalid-argument", parsed.error.issues[0]?.message ?? "Invalid request.");
  }
  const { clockInEventId, newEmployeeId, reason } = parsed.data;
  // Task 4: only shifts on the caller's sites (rule 1).
  await requireShiftSite(caller, clockInEventId);

  let changedByName = "Admin";
  const callerSnap = await db.collection("users").doc(request.auth.uid).get();
  if (callerSnap.exists) {
    const callerData = callerSnap.data() as { name?: string };
    if (callerData.name) changedByName = callerData.name;
  }

  const companyRef = db.collection("companies").doc(callerCompanyId);
  const eventsCol = companyRef.collection("clockEvents");
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  type RawEvent = {
    employeeId?: string;
    employeeName?: string;
    type?: string;
    photoUrl?: string;
    timestamp?: admin.firestore.Timestamp;
    adjustedTimestamp?: admin.firestore.Timestamp;
  };
  const toSessionEvent = (d: FirebaseFirestore.QueryDocumentSnapshot): SessionEvent => {
    const data = d.data() as RawEvent;
    const eff = data.adjustedTimestamp ?? data.timestamp;
    return { id: d.id, type: String(data.type ?? ""), ms: eff ? eff.toMillis() : NaN };
  };

  const movedIds = await db.runTransaction(async (tx) => {
    const inRef = eventsCol.doc(clockInEventId);
    const inSnap = await tx.get(inRef);
    if (!inSnap.exists) {
      throw new HttpsError("not-found", "Clock event not found.");
    }
    const clockIn = inSnap.data() as RawEvent;
    if (clockIn.type !== "in" || !clockIn.timestamp || !clockIn.employeeId) {
      throw new HttpsError("failed-precondition", "That event is not a clock-in.");
    }
    const fromEmployeeId = clockIn.employeeId;
    if (fromEmployeeId === newEmployeeId) {
      throw new HttpsError("failed-precondition", "This session already belongs to that employee.");
    }

    const approvalRef = companyRef.collection("timesheetApprovals").doc(clockInEventId);
    const approvalSnap = await tx.get(approvalRef);
    if (isLocked(approvalSnap.data())) {
      throw new HttpsError("failed-precondition", lockedMessage(approvalSnap.data()));
    }

    const newEmployeeSnap = await tx.get(companyRef.collection("employees").doc(newEmployeeId));
    if (!newEmployeeSnap.exists) {
      throw new HttpsError("not-found", "Target employee not found.");
    }
    const newEmployee = newEmployeeSnap.data() as {
      name?: string;
      active?: boolean;
      subcontractorId?: string | null;
      subcontractorName?: string | null;
    };
    if (!newEmployee.active) {
      throw new HttpsError("failed-precondition", "Target employee is not active.");
    }
    const newEmployeeName = newEmployee.name ?? "Unknown";

    // The session: the source employee's events around the clock-in, padded
    // a week on the raw timestamp to catch events an earlier "Adjust time"
    // moved (same padding as correctClockEvent's order check).
    const inRawMs = clockIn.timestamp.toMillis();
    const sourceSnap = await tx.get(
      eventsCol
        .where("employeeId", "==", fromEmployeeId)
        .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(inRawMs - WEEK_MS))
        .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(inRawMs + WEEK_MS))
        .orderBy("timestamp", "asc")
    );
    const session = collectSessionEvents(sourceSnap.docs.map(toSessionEvent), clockInEventId);
    if (!session.ok) {
      throw new HttpsError("failed-precondition", session.error);
    }

    // Overlap: the target's events around the session, reaching back to
    // their latest clock-in before it so an old still-open session counts.
    const latestTargetIn = await tx.get(
      eventsCol
        .where("employeeId", "==", newEmployeeId)
        .where("type", "==", "in")
        .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(session.outMs + WEEK_MS))
        .orderBy("timestamp", "desc")
        .limit(1)
    );
    const latestInRawMs = latestTargetIn.empty
      ? Infinity
      : (latestTargetIn.docs[0].data() as RawEvent).timestamp?.toMillis() ?? Infinity;
    const targetLo = Math.min(session.inMs - WEEK_MS, latestInRawMs);
    const targetSnap = await tx.get(
      eventsCol
        .where("employeeId", "==", newEmployeeId)
        .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(targetLo))
        .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(session.outMs + WEEK_MS))
        .orderBy("timestamp", "asc")
    );
    const overlap = findOverlap(targetSnap.docs.map(toSessionEvent), session.inMs, session.outMs);
    if (overlap) {
      throw new HttpsError("failed-precondition", overlapMessage(newEmployeeName, overlap), {
        overlapStartMs: overlap.startMs,
        overlapEndMs: overlap.endMs,
      });
    }

    // Decision 6B: the session's job-site stretches and the employee's shift
    // comments follow it too (both keyed by the clock-in id), in this same
    // transaction. Only records still on the original employee are moved.
    const exitsSnap = await tx.get(companyRef.collection("siteExits").where("clockInEventId", "==", clockInEventId));
    const notesSnap = await tx.get(companyRef.collection("shiftNotes").where("clockEventId", "==", clockInEventId));

    const fromNameById = new Map(sourceSnap.docs.map((d) => [d.id, (d.data() as RawEvent).employeeName ?? "Unknown"]));
    const changedAt = admin.firestore.Timestamp.now();
    for (const id of session.ids) {
      const adjustment = {
        fieldChanged: "employeeId",
        previousValue: fromNameById.get(id) ?? "Unknown",
        newValue: newEmployeeName,
        changedByUid: request.auth!.uid,
        changedByName,
        changedAt,
        ...(reason ? { reason } : {}),
      };
      tx.update(eventsCol.doc(id), {
        employeeId: newEmployeeId,
        employeeName: newEmployeeName,
        subcontractorId: newEmployee.subcontractorId ?? null,
        subcontractorName: newEmployee.subcontractorName ?? null,
        adjustmentHistory: admin.firestore.FieldValue.arrayUnion(adjustment),
        faceCheck: admin.firestore.FieldValue.delete(),
      });
    }
    if (approvalSnap.exists) {
      tx.update(approvalRef, { employeeId: newEmployeeId, employeeName: newEmployeeName });
    }
    for (const d of exitsSnap.docs) {
      if (d.data().employeeId !== fromEmployeeId) continue;
      tx.update(d.ref, { employeeId: newEmployeeId, employeeName: newEmployeeName });
    }
    for (const d of notesSnap.docs) {
      if (d.data().employeeId !== fromEmployeeId) continue;
      tx.update(d.ref, { employeeId: newEmployeeId });
    }
    return session.ids;
  });

  // Face check against the NEW employee's reference photo, after the
  // commit and isolated from it (same reasoning as reassignClockEvent).
  // checkFaceMatch skips events without a photo and non-Pro companies.
  await Promise.all(
    movedIds.map((id) =>
      checkFaceMatch(callerCompanyId, id).catch((err) =>
        console.warn("Face check failed after session reassign", { eventId: id, companyId: callerCompanyId, error: String(err) })
      )
    )
  );

  // Scheduling V1 Step 6: the session now matches the new employee's shifts.
  await rematchClockInSafe(callerCompanyId, clockInEventId);

  return { success: true, movedEventIds: movedIds };
});

// Admin/owner-only. Fixes a session whose clock-in resolved to "no job
// site detected" (auto-detection found no fenced site to match its
// location - see useTimesheetApprovals.ts's hasNoSiteDetectedWarning).
// Applies the chosen site to every event in the session (in/out/breaks
// alike, so they all agree) and recomputes each one's own
// geofenceStatus/distanceFromSiteM against its already-captured location,
// the same way onClockEventCreated would have. siteAutoDetected flips to
// false on every event - once an admin picks it, it isn't auto-detected
// anymore.
export const assignSessionSite = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const approvalId = (request.data?.approvalId ? String(request.data.approvalId) : "").trim();
  const eventIds = Array.isArray(request.data?.eventIds)
    ? (request.data.eventIds as unknown[]).map((id) => String(id)).filter(Boolean)
    : [];
  const siteId = (request.data?.siteId ? String(request.data.siteId) : "").trim();
  // Task 4: the shift's current site AND the new one must be the caller's.
  if (approvalId) await requireShiftSite(caller, approvalId);
  if (siteId) requireSite(caller, siteId);
  if (!approvalId) {
    throw new HttpsError("invalid-argument", "approvalId is required.");
  }
  if (eventIds.length === 0) {
    throw new HttpsError("invalid-argument", "eventIds is required.");
  }
  if (!siteId) {
    throw new HttpsError("invalid-argument", "siteId is required.");
  }

  const jobSitesRef = db.collection("companies").doc(callerCompanyId).collection("jobSites");
  const eventsRef = db.collection("companies").doc(callerCompanyId).collection("clockEvents");
  const approvalRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("timesheetApprovals")
    .doc(approvalId);

  const [siteSnap, approvalSnap] = await Promise.all([jobSitesRef.doc(siteId).get(), approvalRef.get()]);
  if (!siteSnap.exists) {
    throw new HttpsError("not-found", "Job site not found.");
  }
  if (!approvalSnap.exists) {
    throw new HttpsError("not-found", "Timesheet approval not found.");
  }
  // Approved = locked (Nov 29): the job site too.
  if (isLocked(approvalSnap.data())) {
    throw new HttpsError("failed-precondition", lockedMessage(approvalSnap.data()));
  }
  const site = siteSnap.data() as {
    name?: string;
    lat?: number;
    lng?: number;
    radiusMeters?: number;
    requireGeofence?: boolean;
  };
  const siteName = site.name ?? "";

  const batch = db.batch();

  for (const eventId of eventIds) {
    const eventSnap = await eventsRef.doc(eventId).get();
    if (!eventSnap.exists) continue;
    const eventData = eventSnap.data() as {
      location?: { lat: number; lng: number } | null;
      locationAccuracyM?: number | null;
    };

    const updates: Record<string, unknown> = {
      siteId,
      siteName,
      siteAutoDetected: false,
    };

    const rawLocation = eventData.location ?? null;
    const hasFix =
      !!rawLocation && typeof rawLocation.lat === "number" && typeof rawLocation.lng === "number";
    const classification = classifyGeofence(
      hasFix ? (rawLocation as { lat: number; lng: number }) : null,
      eventData.locationAccuracyM ?? null,
      site
    );
    if (classification.applicable) {
      updates.geofenceStatus = classification.status;
      updates.distanceFromSiteM = classification.distanceM;
    }

    batch.update(eventsRef.doc(eventId), updates);
  }

  batch.update(approvalRef, { siteId, siteName });

  await batch.commit();
  // Scheduling V1 Step 6: the site picks between overlapping shifts.
  await rematchClockInSafe(callerCompanyId, approvalId);
  return { success: true };
});

// Admin creates a full missing session (in/out, optional break) for a day
// that has zero clock events at all. Writing the "in" event triggers
// onClockEventCreated above, which auto-creates the pending
// timesheetApproval - no separate approval-doc logic needed here.
export const addManualTimestamp = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const d = request.data ?? {};
  const employeeId = (d.employeeId ? String(d.employeeId) : "").trim();
  const date = (d.date ? String(d.date) : "").trim();
  const clockInTime = (d.clockInTime ? String(d.clockInTime) : "").trim();
  const clockOutTime = (d.clockOutTime ? String(d.clockOutTime) : "").trim();
  const breakStartTime = d.breakStartTime ? String(d.breakStartTime).trim() : null;
  const breakEndTime = d.breakEndTime ? String(d.breakEndTime).trim() : null;
  const siteId = d.siteId ? String(d.siteId) : null;
  // Task 4: the new shift's site must be one of the caller's (null = Unassigned).
  requireSite(caller, siteId);
  const reason = (d.reason ? String(d.reason) : "").trim();

  // Company override is optional and tri-state: key absent -> use the
  // employee's current subcontractor assignment (old behavior); key
  // present with a string -> attribute this session to that
  // subcontractor; key present as null/"" -> attribute to the main
  // company regardless of the employee's current assignment.
  const hasCompanyOverride = Object.prototype.hasOwnProperty.call(d, "subcontractorId");
  const subcontractorIdOverride = hasCompanyOverride
    ? (d.subcontractorId ? String(d.subcontractorId) : null)
    : undefined;

  if (!employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new HttpsError("invalid-argument", "employeeId and a valid date are required.");
  }
  if (!/^\d{2}:\d{2}$/.test(clockInTime) || !/^\d{2}:\d{2}$/.test(clockOutTime)) {
    throw new HttpsError("invalid-argument", "Clock in/out times must be HH:MM.");
  }
  if (clockOutTime <= clockInTime) {
    throw new HttpsError("invalid-argument", "Clock out must be after clock in.");
  }
  if ((breakStartTime && !breakEndTime) || (!breakStartTime && breakEndTime)) {
    throw new HttpsError("invalid-argument", "Break start and end must both be provided or both omitted.");
  }
  if (breakStartTime && breakEndTime && breakEndTime <= breakStartTime) {
    throw new HttpsError("invalid-argument", "Break end must be after break start.");
  }
  if (!reason) {
    throw new HttpsError("invalid-argument", "Reason is required.");
  }

  const employeeRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("employees")
    .doc(employeeId);
  const employeeSnap = await employeeRef.get();
  if (!employeeSnap.exists) {
    throw new HttpsError("not-found", "Employee not found.");
  }
  const employee = employeeSnap.data() as {
    name?: string;
    subcontractorId?: string | null;
    subcontractorName?: string | null;
  };

  let authorizedByName = "Admin";
  const callerSnap = await db.collection("users").doc(request.auth.uid).get();
  if (callerSnap.exists) {
    const callerData = callerSnap.data() as { name?: string };
    if (callerData.name) {
      authorizedByName = callerData.name;
    }
  }

  let sessionSubcontractorId = employee.subcontractorId ?? null;
  let sessionSubcontractorName = employee.subcontractorName ?? null;
  if (hasCompanyOverride) {
    if (subcontractorIdOverride) {
      const subSnap = await db
        .collection("companies")
        .doc(callerCompanyId)
        .collection("subcontractors")
        .doc(subcontractorIdOverride)
        .get();
      sessionSubcontractorId = subcontractorIdOverride;
      sessionSubcontractorName = subSnap.exists
        ? (subSnap.data() as { name?: string }).name ?? null
        : null;
    } else {
      sessionSubcontractorId = null;
      sessionSubcontractorName = null;
    }
  }

  let siteName = "";
  if (siteId) {
    const siteSnap = await db
      .collection("companies")
      .doc(callerCompanyId)
      .collection("jobSites")
      .doc(siteId)
      .get();
    if (siteSnap.exists) {
      siteName = (siteSnap.data() as { name?: string }).name ?? "";
    }
  }

  function zonedTimeToUtc(dateStr: string, timeStr: string, timeZone: string): Date {
    const [year, month, day] = dateStr.split("-").map(Number);
    const [hour, minute] = timeStr.split(":").map(Number);
    const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute));
    const asIfLocal = new Date(utcGuess.toLocaleString("en-US", { timeZone }));
    const offset = utcGuess.getTime() - asIfLocal.getTime();
    return new Date(utcGuess.getTime() + offset);
  }

  const toTimestamp = (time: string) =>
    admin.firestore.Timestamp.fromDate(zonedTimeToUtc(date, time, COMPANY_TIMEZONE));

  const base = {
    employeeId,
    employeeName: employee.name ?? "",
    siteId,
    siteName,
    source: "adminManual" as const,
    note: reason,
    createdByUid: request.auth.uid,
    authorizedById: request.auth.uid,
    authorizedByName,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    subcontractorId: sessionSubcontractorId,
    subcontractorName: sessionSubcontractorName,
  };

  // Approved = locked (Nov 29): a manual session may not land inside, or
  // wrap around, an approved session of this employee.
  {
    const inMs = toTimestamp(clockInTime).toMillis();
    const outMs = clockOutTime ? toTimestamp(clockOutTime).toMillis() : inMs;
    const lockMessage =
      (await insideApprovedSession(callerCompanyId, employeeId, inMs)) ??
      (await insideApprovedSession(callerCompanyId, employeeId, outMs)) ??
      (await approvedSessionStartsBetween(callerCompanyId, employeeId, Math.min(inMs, outMs), Math.max(inMs, outMs)));
    if (lockMessage) throw new HttpsError("failed-precondition", lockMessage);
  }

  const eventsRef = db.collection("companies").doc(callerCompanyId).collection("clockEvents");
  const batch = db.batch();

  batch.set(eventsRef.doc(), { ...base, type: "in", timestamp: toTimestamp(clockInTime) });
  if (breakStartTime && breakEndTime) {
    batch.set(eventsRef.doc(), { ...base, type: "breakStart", timestamp: toTimestamp(breakStartTime) });
    batch.set(eventsRef.doc(), { ...base, type: "breakEnd", timestamp: toTimestamp(breakEndTime) });
  }
  batch.set(eventsRef.doc(), { ...base, type: "out", timestamp: toTimestamp(clockOutTime) });

  await batch.commit();

  return { success: true };
});

// See the Phase 10 (D16 a) note in onClockEventCreated: only a saved true
// keeps the pick; saved false or never saved (legacy) re-detects.
export function resolveAskJobSiteEachTime(appSettings: unknown): boolean {
  if (!appSettings || typeof appSettings !== "object") return false;
  return (appSettings as { askJobSiteEachTime?: unknown }).askJobSiteEachTime === true;
}
