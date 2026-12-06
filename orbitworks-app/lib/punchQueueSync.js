import { attachClockPhoto, isOnline, sendPunch, uploadClockPhoto } from "./employeeClockApi";
import { photoPathFor } from "./employeeHome";
import {
  PHOTO_MAX_UPLOAD_TRIES,
  backoffMs,
  fastWaitMs,
  needsPhotoRetry,
  nextToSend,
  photoRetryAfter,
  photosToRetry,
  sendErrorKind,
  withTimeout,
} from "./punchQueueLogic";
import { APP_RUN_ID, uptimeNow } from "./clockAnchor";
import { outcomeOf, recordSyncTiming } from "./punchTimings";
import {
  cleanupPunchQueue,
  getSavedPin,
  listAllPunches,
  markPhotoRetry,
  markPhotoUploaded,
  markRetryLater,
  markSynced,
  markSyncing,
  markUploadFailed,
  markWaiting,
  photoExists,
  resetBackoff,
  setLastSynced,
} from "./punchQueue";
import { noteSignalOk, noteWeakSignal } from "./punchQueueEvents";
import { refreshPinVerifier } from "./pinCheck";
import { drainComments } from "./commentQueueSync";
import { drainSiteExits } from "./siteExitQueueSync";
import { drainRemovedReports } from "./removedReportSync";
import { onClockInSynced } from "./siteTracking";
import { errorReason, reportPunchIssue } from "./punchSentry";

// Employee App Phase 4 - sends the signed-in employee's saved punches,
// oldest first, one at a time. Another employee's punches on this phone are
// never sent (they wait until that employee signs back in).
//
// Every punch from the app comes through here (online ones too, a moment
// after the green screen). Per punch: upload the photo (clock in/out,
// unless already uploaded) -> employeeClockPunch with queuedAtMs, plus
// waitMs when the uptime wait is known (fast sync: server time) and
// expectedAtMs (phoneClockOff) - see clockAnchor.js. Then:
//   accepted          -> Synced (PIN deleted, Last synced; the local photo
//                        is deleted unless the server still needs it)
//   signal / timeout  -> back to Waiting, stop; tried again later
//   anything else     -> punch capture fix (12/06): Waiting with a backoff
//                        (retried by the 30 s timer in usePunchQueueSync
//                        once due) and SKIPPED - the punches after it keep sending.
//                        There is no Failed state and no Remove: the server
//                        records any punch it can tie to WHO + WHEN and
//                        flags what couldn't be captured (captureIssues).
//                        A login that no longer matches (wrongAccount) is
//                        "held": kept here, the admin is told by the server.
// Photo: after PHOTO_MAX_UPLOAD_TRIES failed uploads the punch is sent
// without it (photoUploadFailed). No PIN on the phone (keychain lost it, or
// an older build's Failed row) = sent with pinNotVerified. After the punch
// is recorded, a photo the server doesn't have is uploaded again and
// attached (attachClockPhoto) by drainPhotos, with its own backoff.
// A resend after a timeout is safe: the requestId is the event id, so the
// server returns the first result instead of writing a second event.
// B (2026-11-21): a punch is never failed for its age any more (the server
// takes it at any age and flags it), and one whose photo the phone lost is
// sent without it (photoMissing - "photo missing, face not checked").
// lastServerMs (the phone's last server contact before the punch) goes with
// every queued punch, for the admin's time-not-proven / clock-set-back flags.

const UPLOAD_TIMEOUT_MS = 30000;
const SEND_TIMEOUT_MS = 30000;
// Safety stop for one run (a queue is a handful of punches).
const MAX_PER_RUN = 50;

let running = null;
let again = false;

export function isPunchSyncRunning() {
  return running !== null;
}

// Runs one sync for this employee. A call while one is running asks it to
// go round once more and returns the same promise.
// RC1: the supervisor app runs this too after a promotion, for the
// person's own leftovers - the server takes punches, comments, leave
// tracking and removal reports from their supervisor/admin token (RC1 C
// and its follow-up), so nothing is skipped there.
// opts.now (Sync Now): punches waiting out a backoff are tried right away.
export function syncPunchQueue(companyId, employeeId, opts = {}) {
  if (!companyId || !employeeId) return Promise.resolve();
  if (opts.now) {
    return resetBackoff(companyId, employeeId)
      .catch(() => {})
      .then(() => syncPunchQueue(companyId, employeeId));
  }
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        // Phase 5: comments go right after the punches, in the same run.
        // Each side's problems stay its own: a paused or failing punch
        // queue never holds back comments, and comments never touch punches.
        // Phase 8: leave tracking rows go last, same rule.
        // RC1 follow-up: "removed an unsent punch" reports (older builds
        // only - nothing is removed any more) go first.
        await drainRemovedReports(companyId, employeeId).catch(() => {});
        try {
          await drain(companyId, employeeId);
          await drainPhotos(companyId, employeeId).catch(() => {});
        } finally {
          await drainComments(companyId, employeeId).catch(() => {});
          await drainSiteExits(companyId, employeeId).catch(() => {});
        }
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function drain(companyId, employeeId) {
  await cleanupPunchQueue().catch(() => {});
  const tried = new Set();
  for (let i = 0; i < MAX_PER_RUN; i++) {
    // Punch capture fix: the oldest punch that is DUE - one still in its
    // backoff is skipped, so it never holds back the ones after it. Each
    // punch is tried at most once per run.
    const items = (await listAllPunches()).filter((p) => !tried.has(p.requestId));
    const next = nextToSend(items, companyId, employeeId, Date.now());
    if (!next) return;
    tried.add(next.requestId);
    if (!(await isOnline())) return;
    const outcome = await sendOne(next);
    // No signal: nothing else would get through either.
    if (outcome === "signal") return;
  }
}

async function waitFor(item) {
  return fastWaitMs(item, { sessionId: APP_RUN_ID, uptimeNowMs: await uptimeNow(), wallNowMs: Date.now() });
}

// -> "synced" | "signal" (stop this run) | "skipped" (backoff, go on)
async function sendOne(item) {
  await markSyncing(item.requestId);
  const isInOut = item.action === "in" || item.action === "out";
  const t0 = Date.now();
  let uploadMs = null;
  const phoneIssues = [];
  try {
    let pin;
    let photoPath;
    let photoMissing = false;
    if (isInOut) {
      // Throws if the keychain can't be read right now (phone locked):
      // a signal-type wait, tried again on the next run.
      pin = (await getSavedPin(item.requestId)) || undefined;
      if (!pin) phoneIssues.push("pinNotVerified");
      photoPath = photoPathFor(item.companyId, item.employeeId, item.requestId);
      if (!item.photoUploaded && !(await photoExists(item.photoLocalUri))) {
        // B: the photo is gone - sent without it, the admin is told.
        photoMissing = true;
        photoPath = undefined;
      } else if (!item.photoUploaded) {
        try {
          await withTimeout(
            uploadClockPhoto({ companyId: item.companyId, employeeId: item.employeeId, requestId: item.requestId, localUri: item.photoLocalUri }),
            UPLOAD_TIMEOUT_MS
          );
          await markPhotoUploaded(item.requestId);
          uploadMs = Date.now() - t0;
        } catch (uploadErr) {
          await markUploadFailed(item.requestId);
          const failures = (item.uploadFailures || 0) + 1;
          if (failures < PHOTO_MAX_UPLOAD_TRIES) throw uploadErr;
          // Bounded: send the punch without its photo; the photo is
          // retried on its own once the punch is recorded.
          photoPath = undefined;
          phoneIssues.push("photoUploadFailed");
          reportPunchIssue("employeePunch", "photoUploadGaveUp", {
            companyId: item.companyId,
            requestId: item.requestId,
            action: item.action,
            reason: errorReason(uploadErr),
            attempts: failures,
          });
        }
      }
    }
    const t1 = Date.now();
    // Measured right before sending, after any upload.
    const waitMs = await waitFor(item);
    const res = await withTimeout(
      sendPunch({
        action: item.action,
        requestId: item.requestId,
        pin,
        photoPath,
        queuedAtMs: item.queuedAtMs,
        waitMs,
        expectedAtMs: item.expectedAtMs,
        lastServerMs: item.lastServerMs,
        photoMissing,
        location: item.location,
        captureIssues: phoneIssues,
      }),
      SEND_TIMEOUT_MS
    );
    const issues = Array.isArray(res && res.captureIssues) ? res.captureIssues : [];
    const photoPending = isInOut && needsPhotoRetry(issues, !!item.photoLocalUri && (await photoExists(item.photoLocalUri)));
    await markSynced(item.requestId, res && res.siteName, { captureIssues: issues, photoPending });
    // Phase 8: the clock-in's real fence (or none) for leave tracking.
    // Never awaited by anything a punch needs, never throws.
    if (item.action === "in") onClockInSynced({ requestId: item.requestId, fence: res && res.fence }).catch(() => {});
    await setLastSynced(item.companyId, item.employeeId, Date.now());
    noteSignalOk();
    if (issues.length > 0) {
      reportPunchIssue("employeePunch", "sentFlagged", { companyId: item.companyId, requestId: item.requestId, action: item.action, issues, attempts: item.attempts + 1 });
      // The PIN didn't pass at sync = it probably changed: get the new one,
      // so new punches are checked against it on the phone.
      if (issues.includes("pinCheckFailed")) refreshPinVerifier(item.companyId, item.employeeId).catch(() => {});
    }
    recordSyncTiming(item.action, waitMs === null ? "synced (queued)" : "synced", {
      uploadMs,
      punchMs: Date.now() - t1,
      totalMs: Date.now() - item.createdAt,
    }).catch(() => {});
    return "synced";
  } catch (err) {
    recordSyncTiming(item.action, `sync ${outcomeOf(err)}`, { uploadMs, totalMs: Date.now() - item.createdAt }).catch(() => {});
    const kind = sendErrorKind(err);
    if (kind === "signal") {
      if (err && err.code === "timeout") noteWeakSignal();
      await markWaiting(item.requestId);
      return "signal";
    }
    const attempts = item.attempts + 1;
    await markRetryLater(item.requestId, kind, Date.now() + backoffMs(attempts, kind));
    reportPunchIssue("employeePunch", kind === "held" ? "held" : "skipped", {
      companyId: item.companyId,
      requestId: item.requestId,
      action: item.action,
      reason: errorReason(err),
      attempts,
    });
    return "skipped";
  }
}

// Punch capture fix: photos of recorded punches the server has no usable
// photo for - upload again, then attach to the punch (attachClockPhoto).
// Each has its own backoff; a damaged photo or too many tries stops it
// (the admin already has the flag). Never touches punches.
async function drainPhotos(companyId, employeeId) {
  const due = photosToRetry(await listAllPunches(), companyId, employeeId, Date.now());
  for (const item of due.slice(0, MAX_PER_RUN)) {
    if (!(await isOnline())) return;
    let outcome = "failed";
    let reason = null;
    try {
      await withTimeout(
        uploadClockPhoto({ companyId: item.companyId, employeeId: item.employeeId, requestId: item.requestId, localUri: item.photoLocalUri }),
        UPLOAD_TIMEOUT_MS
      );
      const res = await withTimeout(attachClockPhoto(item.requestId), SEND_TIMEOUT_MS);
      outcome = res && res.status === "corrupted" ? "corrupted" : "attached";
    } catch (err) {
      reason = errorReason(err);
    }
    const next = photoRetryAfter(item, outcome, Date.now());
    await markPhotoRetry(item.requestId, next);
    if (outcome !== "attached") {
      reportPunchIssue("employeePunch", next.photoState === "gaveUp" ? "photoAttachGaveUp" : "photoAttachRetry", {
        companyId: item.companyId,
        requestId: item.requestId,
        action: item.action,
        reason: reason || outcome,
        attempts: next.photoAttempts,
      });
    }
  }
}
