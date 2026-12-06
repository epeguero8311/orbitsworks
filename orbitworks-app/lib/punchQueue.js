import * as FileSystem from "expo-file-system/legacy";
import * as SecureStore from "expo-secure-store";
import { getPunchDb, runPunchWrite } from "./punchQueueDb";
import { kickPunchSync, notifyPunchQueue } from "./punchQueueEvents";
import { locationColumns, locationFromRow, pinsToDelete, syncedToDrop } from "./punchQueueLogic";

// Employee App Phase 4 - saving, reading and updating punches kept on the
// phone (offline, or slow signal). Sending them is lib/punchQueueSync.js.
//
// The typed PIN of a saved clock in/out goes ONLY into SecureStore (the
// phone's keychain), under the punch's own key. It is deleted when the
// punch syncs. Never in SQLite, never logged. Punch capture fix (12/06):
// nothing is ever removed from here by the employee - a punch that can't
// be sent waits and is retried; its photo can be attached later. The photo is copied out of the camera's cache into
// the app's own folder so the phone can't clean it up before it's sent.

const PHOTO_DIR = `${FileSystem.documentDirectory}punch-queue/`;
const SECURE_OPTS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

function pinKey(requestId) {
  return `punchPin_${requestId}`;
}

function lastSyncedKey(companyId, employeeId) {
  return `lastSynced:${companyId}:${employeeId}`;
}

function toItem(row) {
  return {
    requestId: row.requestId,
    companyId: row.companyId,
    employeeId: row.employeeId,
    action: row.action,
    queuedAtMs: row.queuedAtMs,
    siteName: row.siteName || "",
    photoLocalUri: row.photoLocalUri || null,
    photoUploaded: row.photoUploaded === 1,
    hasPin: row.hasPin === 1,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAtMs: Number.isFinite(row.nextAttemptAtMs) ? row.nextAttemptAtMs : null,
    lastErrorKind: row.lastErrorKind || null,
    uploadFailures: Number.isFinite(row.uploadFailures) ? row.uploadFailures : 0,
    captureIssues: parseIssues(row.captureIssues),
    photoState: row.photoState || null,
    photoAttempts: Number.isFinite(row.photoAttempts) ? row.photoAttempts : 0,
    photoCorrupt: Number.isFinite(row.photoCorrupt) ? row.photoCorrupt : 0,
    nextPhotoAtMs: Number.isFinite(row.nextPhotoAtMs) ? row.nextPhotoAtMs : null,
    createdAt: row.createdAt,
    syncedAt: row.syncedAt || null,
    uptimeAtMs: Number.isFinite(row.uptimeAtMs) ? row.uptimeAtMs : null,
    expectedAtMs: Number.isFinite(row.expectedAtMs) ? row.expectedAtMs : null,
    lastServerMs: Number.isFinite(row.lastServerMs) ? row.lastServerMs : null,
    sessionId: row.sessionId || null,
    location: locationFromRow(row),
  };
}

function parseIssues(text) {
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function deleteFile(uri) {
  if (!uri) return;
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // Already gone - nothing to clean up.
  }
}

async function deletePin(requestId) {
  try {
    await SecureStore.deleteItemAsync(pinKey(requestId));
  } catch {
    // Not there - fine.
  }
}

async function keepPhoto(requestId, uri) {
  await FileSystem.makeDirectoryAsync(PHOTO_DIR, { intermediates: true }).catch(() => {});
  const dest = `${PHOTO_DIR}${requestId}.jpg`;
  if (uri === dest) return dest;
  await FileSystem.copyAsync({ from: uri, to: dest });
  return dest;
}

// Saves one punch. pin / photoUri only for clock in/out. clock = the
// punch's uptime / expected time / app run (lib/clockAnchor.js).
// location (Phase 6): the fix taken at save (lib/punchLocation.js) or null.
export async function enqueuePunch({ companyId, employeeId, action, requestId, queuedAtMs, siteName, pin, photoUri, photoUploaded, clock, location }) {
  const photoLocalUri = photoUri ? await keepPhoto(requestId, photoUri) : null;
  if (pin) await SecureStore.setItemAsync(pinKey(requestId), pin, SECURE_OPTS);
  const db = await getPunchDb();
  const c = clock || {};
  await runPunchWrite(() =>
    db.runAsync(
      `INSERT OR REPLACE INTO punch_queue
        (requestId, companyId, employeeId, action, queuedAtMs, siteName, photoLocalUri, photoUploaded, hasPin, status, attempts, createdAt,
         uptimeAtMs, expectedAtMs, sessionId, lat, lng, locationAccuracyM, locationFixAtMs, locationAttempted, lastServerMs)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        companyId,
        employeeId,
        action,
        queuedAtMs,
        siteName || "",
        photoLocalUri,
        photoUploaded ? 1 : 0,
        pin ? 1 : 0,
        Date.now(),
        Number.isFinite(c.uptimeAtMs) ? c.uptimeAtMs : null,
        Number.isFinite(c.expectedAtMs) ? c.expectedAtMs : null,
        c.sessionId || null,
        ...locationColumns(location),
        Number.isFinite(c.lastServerMs) ? c.lastServerMs : null,
      ]
    )
  );
  notifyPunchQueue();
  kickPunchSync();
}

export async function listAllPunches() {
  const db = await getPunchDb();
  const rows = await db.getAllAsync("SELECT * FROM punch_queue");
  return rows.map(toItem);
}

export async function getPunch(requestId) {
  const db = await getPunchDb();
  const row = await db.getFirstAsync("SELECT * FROM punch_queue WHERE requestId = ?", [requestId]);
  return row ? toItem(row) : null;
}

// null = no PIN saved. Throws if the keychain can't be read right now
// (e.g. phone locked) - the sync then leaves the punch Waiting.
export function getSavedPin(requestId) {
  return SecureStore.getItemAsync(pinKey(requestId));
}

async function update(requestId, sql, params) {
  const db = await getPunchDb();
  await runPunchWrite(() => db.runAsync(`UPDATE punch_queue SET ${sql} WHERE requestId = ?`, [...params, requestId]));
  notifyPunchQueue();
}

export function markSyncing(requestId) {
  return update(requestId, "status = 'syncing', attempts = attempts + 1", []);
}

export function markPhotoUploaded(requestId) {
  return update(requestId, "photoUploaded = 1", []);
}

// Back to Waiting after a signal problem (sent again on the next run).
export function markWaiting(requestId) {
  return update(requestId, "status = 'waiting'", []);
}

// Punch capture fix: didn't go through for another reason - Waiting until
// nextAttemptAtMs, skipped meanwhile. kind: "skip" | "held".
export function markRetryLater(requestId, kind, nextAttemptAtMs) {
  return update(requestId, "status = 'waiting', lastErrorKind = ?, nextAttemptAtMs = ?", [kind, nextAttemptAtMs]);
}

// Sync Now: this employee's waiting punches (and photos) are due right away.
export async function resetBackoff(companyId, employeeId) {
  const db = await getPunchDb();
  await runPunchWrite(() =>
    db.runAsync(
      "UPDATE punch_queue SET nextAttemptAtMs = NULL, nextPhotoAtMs = NULL WHERE companyId = ? AND employeeId = ? AND (status IN ('waiting','syncing') OR photoState = 'pending')",
      [companyId, employeeId]
    )
  );
  notifyPunchQueue();
}

// One more failed photo upload (PHOTO_MAX_UPLOAD_TRIES = send without it).
export function markUploadFailed(requestId) {
  return update(requestId, "uploadFailures = uploadFailures + 1, photoUploaded = 0", []);
}

// Synced: the PIN is deleted, the row stays 8 days. captureIssues = what
// the server couldn't capture. photoPending = the server has no usable
// photo and the phone still has one: the local photo is KEPT and sent
// later (attachClockPhoto); otherwise it is deleted.
export async function markSynced(requestId, siteName, { captureIssues = [], photoPending = false } = {}) {
  const item = await getPunch(requestId);
  await deletePin(requestId);
  await update(
    requestId,
    `status = 'synced', syncedAt = ?, hasPin = 0, siteName = COALESCE(?, siteName), captureIssues = ?, lastErrorKind = NULL, nextAttemptAtMs = NULL,
     photoState = ?, nextPhotoAtMs = NULL${photoPending ? "" : ", photoLocalUri = NULL"}`,
    [Date.now(), siteName || null, captureIssues.length ? JSON.stringify(captureIssues) : null, photoPending ? "pending" : null]
  );
  if (item && !photoPending) await deleteFile(item.photoLocalUri);
}

// After a photo retry (punchQueueLogic photoRetryAfter). attached / gaveUp
// delete the local photo.
export async function markPhotoRetry(requestId, next) {
  const item = await getPunch(requestId);
  const done = next.photoState !== "pending";
  await update(
    requestId,
    `photoState = ?, photoAttempts = ?, photoCorrupt = ?, nextPhotoAtMs = ?${done ? ", photoLocalUri = NULL" : ""}`,
    [next.photoState, next.photoAttempts, next.photoCorrupt, next.nextPhotoAtMs]
  );
  if (done && item) await deleteFile(item.photoLocalUri);
}

// Housekeeping for every employee on this phone (signed in or not):
// deletes PINs no longer needed, drops synced rows after 8 days (and a
// photo still waiting to attach with them), and (startup only) puts a
// punch left "Syncing" by a killed app back to Waiting.
export async function cleanupPunchQueue({ resetSyncing = false } = {}) {
  const now = Date.now();
  const items = await listAllPunches();
  const db = await getPunchDb();
  let changed = false;

  for (const requestId of pinsToDelete(items, now)) {
    await deletePin(requestId);
    await runPunchWrite(() => db.runAsync("UPDATE punch_queue SET hasPin = 0 WHERE requestId = ?", [requestId]));
    changed = true;
  }
  for (const requestId of syncedToDrop(items, now)) {
    const item = items.find((i) => i.requestId === requestId);
    await runPunchWrite(() => db.runAsync("DELETE FROM punch_queue WHERE requestId = ?", [requestId]));
    if (item) await deleteFile(item.photoLocalUri);
    changed = true;
  }
  if (resetSyncing && items.some((i) => i.status === "syncing")) {
    await runPunchWrite(() => db.runAsync("UPDATE punch_queue SET status = 'waiting' WHERE status = 'syncing'"));
    changed = true;
  }
  if (changed) notifyPunchQueue();
}

// "Last synced": the time the server last accepted a punch from this
// employee on this phone, sent online or from the queue.
export async function getLastSynced(companyId, employeeId) {
  const db = await getPunchDb();
  const row = await db.getFirstAsync("SELECT value FROM punch_meta WHERE key = ?", [lastSyncedKey(companyId, employeeId)]);
  const ms = row ? Number(row.value) : 0;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export async function setLastSynced(companyId, employeeId, ms) {
  if (!companyId || !employeeId) return;
  const db = await getPunchDb();
  await runPunchWrite(() =>
    db.runAsync("INSERT OR REPLACE INTO punch_meta (key, value) VALUES (?, ?)", [lastSyncedKey(companyId, employeeId), String(ms)])
  );
  notifyPunchQueue();
}

export async function photoExists(uri) {
  if (!uri) return false;
  try {
    const info = await FileSystem.getInfoAsync(uri);
    return info.exists;
  } catch {
    return false;
  }
}
