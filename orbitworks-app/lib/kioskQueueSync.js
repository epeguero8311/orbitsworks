import { httpsCallable } from "firebase/functions";
import { ref } from "firebase/storage";
import { functions, storage } from "./firebase";
import { uploadLocalFileToStorage } from "./storageUpload";
import { photoPathFor } from "./employeeHome";
import { APP_RUN_ID, uptimeNow, withAnchor } from "./clockAnchor";
import { PHOTO_MAX_UPLOAD_TRIES, backoffMs, fastWaitMs, needsPhotoRetry, photoRetryAfter, withTimeout } from "./punchQueueLogic";
import { isAlreadyUploaded, kioskCommentFor, kioskFailKind, nextKioskToSend } from "./kioskLogic";
import { getOrCreateDeviceId } from "./deviceId";
import { appVersionFields } from "./appVersionInfo";
import { attachClockPhoto } from "./employeeClockApi";
import { errorReason, reportPunchIssue } from "./punchSentry";
import {
  cleanupKioskQueue,
  getKioskPinPayload,
  listKioskPunches,
  markKioskPhotoRetry,
  markKioskPhotoUploaded,
  markKioskRetryLater,
  markKioskSynced,
  markKioskSyncing,
  markKioskUploadFailed,
  markKioskWaiting,
} from "./kioskQueue";

// Task 5 Kiosk mode - sends this kiosk login's saved punches, oldest first,
// one at a time (same order rules as the Employee App's punchQueueSync).
// Per punch: upload the photo (clock in/out) -> kioskPunch with queuedAtMs
// (+ waitMs when it's a fast send in the same app run, so it gets server
// time like an online punch), lastServerMs and the location. Then:
//   accepted                -> synced (PIN deleted; the photo too unless
//                              the server still needs it)
//   signal / server trouble -> back to waiting, stop; tried again later
//   kiosk locked (server)   -> back to waiting, stop
//   anything else           -> punch capture fix (12/06): waiting with a
//                              backoff, skipped - the others go on. No punch
//                              is ever refused for good on the tablet: the
//                              server records any queued punch it can tie
//                              to WHO + WHEN and flags what it couldn't
//                              capture (no / wrong PIN, inactive, photo).
// No PIN proof on the iPad any more = sent flagged pinNotVerified. After
// PHOTO_MAX_UPLOAD_TRIES failed uploads the punch is sent without its
// photo (photoUploadFailed); the photo is attached later (attachClockPhoto).
// A resend is safe: requestId is the event id, the server returns the first
// result.

const punchFn = httpsCallable(functions, "kioskPunch", { timeout: 30000 });
const UPLOAD_TIMEOUT_MS = 30000;
const SEND_TIMEOUT_MS = 30000;
const MAX_PER_RUN = 100;

let running = null;
let again = false;

function report(event, item, extra = {}) {
  reportPunchIssue("kioskPunch", event, { companyId: item.companyId, requestId: item.requestId, action: item.action, ...extra });
}

async function uploadPhoto(item) {
  const path = photoPathFor(item.companyId, item.employeeId, item.requestId);
  try {
    await withTimeout(uploadLocalFileToStorage(ref(storage, path), item.photoLocalUri, "image/jpeg", { foreground: true }), UPLOAD_TIMEOUT_MS);
  } catch (err) {
    // Already there from an earlier try (storage.rules: a kiosk only
    // writes where no file exists) - the server checks the file.
    if (!isAlreadyUploaded(err)) throw err;
  }
}

// -> "synced" | "stop" | "skipped"
async function sendOne(item, deviceId) {
  const pinPayload = await getKioskPinPayload(item.requestId);
  const phoneIssues = [];
  if (!pinPayload) phoneIssues.push("pinNotVerified");
  await markKioskSyncing(item.requestId);
  const isInOut = item.action === "in" || item.action === "out";
  const data = {
    action: item.action,
    requestId: item.requestId,
    employeeId: item.employeeId,
    ...(pinPayload || {}), // { pinProof } - never the PIN (final audit A); { pin } only from an older build
    queuedAtMs: Math.round(item.queuedAtMs),
  };
  if (deviceId) data.deviceId = deviceId;
  if (Number.isFinite(item.lastServerMs) && item.lastServerMs > 0) data.lastServerMs = Math.round(item.lastServerMs);
  if (Number.isFinite(item.expectedAtMs)) data.expectedAtMs = Math.round(item.expectedAtMs);
  if (item.location !== undefined) data.location = item.location;
  Object.assign(data, appVersionFields()); // Task 6: Devices list app version
  const comment = kioskCommentFor(item.action, item.employeeComment);
  if (comment) data.employeeComment = comment;
  try {
    if (isInOut) {
      let photoOk = item.photoUploaded;
      if (item.photoLocalUri && !item.photoUploaded) {
        try {
          await uploadPhoto(item);
          await markKioskPhotoUploaded(item.requestId);
          photoOk = true;
        } catch (uploadErr) {
          await markKioskUploadFailed(item.requestId);
          const failures = (item.uploadFailures || 0) + 1;
          if (failures < PHOTO_MAX_UPLOAD_TRIES) throw uploadErr;
          phoneIssues.push("photoUploadFailed");
          report("photoUploadGaveUp", item, { reason: errorReason(uploadErr), attempts: failures });
        }
      }
      if (photoOk) data.photoPath = photoPathFor(item.companyId, item.employeeId, item.requestId);
      else if (!item.photoLocalUri) data.photoMissing = true;
    }
    if (phoneIssues.length > 0) data.captureIssues = phoneIssues;
    const waitMs = fastWaitMs(item, { sessionId: APP_RUN_ID, uptimeNowMs: await uptimeNow(), wallNowMs: Date.now() });
    if (waitMs !== null) data.waitMs = waitMs;
    const res = await withTimeout(withAnchor(() => punchFn(data)), SEND_TIMEOUT_MS);
    const issues = Array.isArray(res && res.data && res.data.captureIssues) ? res.data.captureIssues : [];
    const photoPending = isInOut && needsPhotoRetry(issues, !!item.photoLocalUri);
    await markKioskSynced(item, { captureIssues: issues, photoPending });
    if (issues.length > 0) report("sentFlagged", item, { issues, attempts: item.attempts + 1 });
    return "synced";
  } catch (err) {
    const kind = kioskFailKind(err);
    if (kind === "retry" || kind === "wait") {
      await markKioskWaiting(item.requestId);
      return "stop";
    }
    const attempts = item.attempts + 1;
    await markKioskRetryLater(item.requestId, kind, Date.now() + backoffMs(attempts, kind));
    report(kind === "held" ? "held" : "skipped", item, { reason: errorReason(err), attempts });
    return "skipped";
  }
}

// Punch capture fix: photos of recorded punches the server has no usable
// photo for - upload, then attach (attachClockPhoto), with a backoff.
async function drainKioskPhotos(kioskUid) {
  const nowMs = Date.now();
  const due = (await listKioskPunches(kioskUid)).filter(
    (i) => i.status === "synced" && i.photoState === "pending" && i.photoLocalUri && (!i.nextPhotoAtMs || i.nextPhotoAtMs <= nowMs)
  );
  for (const item of due.slice(0, MAX_PER_RUN)) {
    let outcome = "failed";
    let reason = null;
    try {
      await uploadPhoto(item);
      const res = await withTimeout(attachClockPhoto(item.requestId), SEND_TIMEOUT_MS);
      outcome = res && res.status === "corrupted" ? "corrupted" : "attached";
    } catch (err) {
      reason = errorReason(err);
    }
    const next = photoRetryAfter(item, outcome, Date.now());
    await markKioskPhotoRetry(item, next);
    if (outcome !== "attached") report(next.photoState === "gaveUp" ? "photoAttachGaveUp" : "photoAttachRetry", item, { reason: reason || outcome, attempts: next.photoAttempts });
  }
}

// Sends what's waiting. Calls while one runs make it go round once more.
export function syncKioskQueue(kioskUid) {
  if (!kioskUid) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        const deviceId = await getOrCreateDeviceId().catch(() => null);
        const tried = new Set();
        let stopped = false;
        for (let sent = 0; sent < MAX_PER_RUN; sent++) {
          const items = await listKioskPunches(kioskUid);
          // A "syncing" row left by a killed app is sent again (safe: requestId).
          // Punch capture fix: one in its backoff is skipped; never blocks.
          const next = nextKioskToSend(items, Date.now(), tried);
          if (!next) break;
          tried.add(next.requestId);
          const outcome = await sendOne(next, deviceId);
          if (outcome === "stop") {
            stopped = true;
            break;
          }
        }
        if (!stopped) await drainKioskPhotos(kioskUid).catch(() => {});
        if (stopped) return;
      } while (again);
      await cleanupKioskQueue().catch(() => {});
    } finally {
      running = null;
    }
  })();
  return running;
}
