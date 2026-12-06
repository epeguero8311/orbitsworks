import * as SQLite from "expo-sqlite";
import * as SecureStore from "expo-secure-store";
import * as FileSystem from "expo-file-system/legacy";
import { serializePinProof, storedPinPayload } from "./kioskLogic";

// Task 5 Kiosk mode - punches made on the iPad, kept until the server has
// them. Like the supervisor app, EVERY kiosk punch is saved here first and
// sent right after (lib/kioskQueueSync.js), so a punch is never blocked by
// signal. Its own file (kiosk_punches.db) - the supervisor queue
// (orbitworks.db) and the Employee App queue (employee_punches.db) are never
// touched.
//
// A saved punch keeps only its PIN proof ({ salt, hash }, final audit A -
// never the PIN) in SecureStore under the punch's own key, deleted when it
// is sent. Never in SQLite, never logged. The photo is copied into the app's own
// folder so iOS can't clean it up first.
//
// kiosk_queue.status: waiting | syncing | synced (punch capture fix 12/06:
// no Failed state - an older build's "failed" rows go back to "waiting" on
// open; their PIN proof and photo were already deleted, so they send
// flagged pinNotVerified / photoMissing). A punch that can't be sent waits
// until nextAttemptAtMs (backoff) and is skipped meanwhile; a photo the
// server didn't get is attached later (photoState pending).

const PHOTO_DIR = `${FileSystem.documentDirectory}kiosk-queue/`;
const SECURE_OPTS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const pinKey = (requestId) => `kioskPin_${requestId}`;
const SYNCED_KEEP_MS = 24 * 60 * 60 * 1000;

let dbPromise = null;
let writeChain = Promise.resolve();
const listeners = new Set();

function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync("kiosk_punches.db");
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS kiosk_queue (
          requestId TEXT PRIMARY KEY,
          companyId TEXT NOT NULL,
          kioskUid TEXT NOT NULL,
          employeeId TEXT NOT NULL,
          employeeName TEXT,
          action TEXT NOT NULL,
          queuedAtMs INTEGER NOT NULL,
          photoLocalUri TEXT,
          photoUploaded INTEGER NOT NULL DEFAULT 0,
          locationJson TEXT,
          uptimeAtMs INTEGER,
          expectedAtMs INTEGER,
          lastServerMs INTEGER,
          sessionId TEXT,
          status TEXT NOT NULL DEFAULT 'waiting',
          failMessage TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          createdAt INTEGER NOT NULL,
          syncedAt INTEGER
        );
        CREATE TABLE IF NOT EXISTS kiosk_meta (key TEXT PRIMARY KEY, value TEXT);
      `);
      // iPad round 1: the employee's optional clock in/out comment. Added to
      // tables made by build 32 (no rebuild, no row lost).
      const cols = await db.getAllAsync("PRAGMA table_info(kiosk_queue)");
      if (!cols.some((c) => c.name === "employeeComment")) {
        await db.execAsync("ALTER TABLE kiosk_queue ADD COLUMN employeeComment TEXT");
      }
      // Punch capture fix: backoff + skip, photo sent later.
      for (const [name, type] of [
        ["nextAttemptAtMs", "INTEGER"],
        ["lastErrorKind", "TEXT"],
        ["uploadFailures", "INTEGER NOT NULL DEFAULT 0"],
        ["captureIssues", "TEXT"],
        ["photoState", "TEXT"],
        ["photoAttempts", "INTEGER NOT NULL DEFAULT 0"],
        ["photoCorrupt", "INTEGER NOT NULL DEFAULT 0"],
        ["nextPhotoAtMs", "INTEGER"],
      ]) {
        if (!cols.some((c) => c.name === name)) await db.execAsync(`ALTER TABLE kiosk_queue ADD COLUMN ${name} ${type}`);
      }
      await db.execAsync(
        "UPDATE kiosk_queue SET status = 'waiting', photoUploaded = 0, failMessage = NULL, nextAttemptAtMs = NULL, lastErrorKind = NULL WHERE status = 'failed'"
      );
      return db;
    })().catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

function runWrite(fn) {
  const run = writeChain.then(() => fn());
  writeChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

function notify() {
  for (const l of listeners) {
    try {
      l();
    } catch {
      // ignore
    }
  }
}

export function subscribeKioskQueue(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function toItem(row) {
  let location;
  try {
    location = row.locationJson === null || row.locationJson === undefined ? undefined : JSON.parse(row.locationJson);
  } catch {
    location = null;
  }
  return {
    requestId: row.requestId,
    companyId: row.companyId,
    kioskUid: row.kioskUid,
    employeeId: row.employeeId,
    employeeName: row.employeeName || "",
    action: row.action,
    employeeComment: row.employeeComment || null,
    queuedAtMs: row.queuedAtMs,
    photoLocalUri: row.photoLocalUri || null,
    photoUploaded: row.photoUploaded === 1,
    location,
    uptimeAtMs: Number.isFinite(row.uptimeAtMs) ? row.uptimeAtMs : null,
    expectedAtMs: Number.isFinite(row.expectedAtMs) ? row.expectedAtMs : null,
    lastServerMs: Number.isFinite(row.lastServerMs) ? row.lastServerMs : null,
    sessionId: row.sessionId || null,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAtMs: Number.isFinite(row.nextAttemptAtMs) ? row.nextAttemptAtMs : null,
    lastErrorKind: row.lastErrorKind || null,
    uploadFailures: Number.isFinite(row.uploadFailures) ? row.uploadFailures : 0,
    photoState: row.photoState || null,
    photoAttempts: Number.isFinite(row.photoAttempts) ? row.photoAttempts : 0,
    photoCorrupt: Number.isFinite(row.photoCorrupt) ? row.photoCorrupt : 0,
    nextPhotoAtMs: Number.isFinite(row.nextPhotoAtMs) ? row.nextPhotoAtMs : null,
    createdAt: row.createdAt,
    syncedAt: row.syncedAt || null,
  };
}

async function keepPhoto(requestId, uri) {
  await FileSystem.makeDirectoryAsync(PHOTO_DIR, { intermediates: true }).catch(() => {});
  const dest = `${PHOTO_DIR}${requestId}.jpg`;
  if (uri === dest) return dest;
  await FileSystem.copyAsync({ from: uri, to: dest });
  return dest;
}

async function deleteFile(uri) {
  if (!uri) return;
  await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

// Saves one kiosk punch (PIN always - spec: PIN on every action; photo only
// for clock in/out). clock = punchClockFields() (lib/clockAnchor.js).
// employeeComment: already cleaned (kioskCommentFor) - in/out only.
export async function addKioskPunch({ requestId, companyId, kioskUid, employeeId, employeeName, action, pinProof, photoUri, location, clock, employeeComment }) {
  const photoLocalUri = photoUri ? await keepPhoto(requestId, photoUri) : null;
  await SecureStore.setItemAsync(pinKey(requestId), serializePinProof(pinProof), SECURE_OPTS);
  const db = await getDb();
  const now = Date.now();
  await runWrite(() =>
    db.runAsync(
      `INSERT OR IGNORE INTO kiosk_queue
        (requestId, companyId, kioskUid, employeeId, employeeName, action, queuedAtMs, photoLocalUri, locationJson, uptimeAtMs, expectedAtMs, lastServerMs, sessionId, status, createdAt, employeeComment)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)`,
      [
        requestId, companyId, kioskUid, employeeId, employeeName || "", action, now, photoLocalUri,
        location === undefined ? null : JSON.stringify(location),
        clock?.uptimeAtMs ?? null, clock?.expectedAtMs ?? null, clock?.lastServerMs ?? null, clock?.sessionId ?? null, now,
        employeeComment || null,
      ]
    )
  );
  notify();
}

export async function listKioskPunches(kioskUid) {
  const db = await getDb();
  const rows = await db.getAllAsync("SELECT * FROM kiosk_queue WHERE kioskUid = ? ORDER BY queuedAtMs ASC", [kioskUid]);
  return rows.map(toItem);
}

// { pinProof } (or { pin } from an older build), or null.
export async function getKioskPinPayload(requestId) {
  try {
    return storedPinPayload(await SecureStore.getItemAsync(pinKey(requestId), SECURE_OPTS));
  } catch {
    return null;
  }
}

async function update(requestId, sql, params) {
  const db = await getDb();
  await runWrite(() => db.runAsync(sql, [...params, requestId]));
  notify();
}

export function markKioskSyncing(requestId) {
  return update(requestId, "UPDATE kiosk_queue SET status = 'syncing', attempts = attempts + 1 WHERE requestId = ?", []);
}

export function markKioskWaiting(requestId) {
  return update(requestId, "UPDATE kiosk_queue SET status = 'waiting' WHERE requestId = ?", []);
}

export function markKioskPhotoUploaded(requestId) {
  return update(requestId, "UPDATE kiosk_queue SET photoUploaded = 1 WHERE requestId = ?", []);
}

// Synced. photoPending (punch capture fix): the server has no usable photo
// and the iPad still has one - the photo is KEPT and attached later.
export async function markKioskSynced(item, { captureIssues = [], photoPending = false } = {}) {
  await SecureStore.deleteItemAsync(pinKey(item.requestId), SECURE_OPTS).catch(() => {});
  if (!photoPending) await deleteFile(item.photoLocalUri);
  await update(
    item.requestId,
    `UPDATE kiosk_queue SET status = 'synced', syncedAt = ?, captureIssues = ?, lastErrorKind = NULL, nextAttemptAtMs = NULL,
     photoState = ?${photoPending ? "" : ", photoLocalUri = NULL"} WHERE requestId = ?`,
    [Date.now(), captureIssues.length ? JSON.stringify(captureIssues) : null, photoPending ? "pending" : null]
  );
  await setKioskMeta("lastSyncedAtMs", String(Date.now()));
}

// Punch capture fix: not sent - Waiting until nextAttemptAtMs, skipped
// meanwhile. kind: "skip" | "held".
export function markKioskRetryLater(requestId, kind, nextAttemptAtMs) {
  return update(requestId, "UPDATE kiosk_queue SET status = 'waiting', lastErrorKind = ?, nextAttemptAtMs = ? WHERE requestId = ?", [kind, nextAttemptAtMs]);
}

export function markKioskUploadFailed(requestId) {
  return update(requestId, "UPDATE kiosk_queue SET uploadFailures = uploadFailures + 1 WHERE requestId = ?", []);
}

// After a photo retry (punchQueueLogic photoRetryAfter).
export async function markKioskPhotoRetry(item, next) {
  const done = next.photoState !== "pending";
  await update(
    item.requestId,
    `UPDATE kiosk_queue SET photoState = ?, photoAttempts = ?, photoCorrupt = ?, nextPhotoAtMs = ?${done ? ", photoLocalUri = NULL" : ""} WHERE requestId = ?`,
    [next.photoState, next.photoAttempts, next.photoCorrupt, next.nextPhotoAtMs]
  );
  if (done) await deleteFile(item.photoLocalUri);
}

// Synced punches are kept a day (for the local status overlay) - longer
// (8 days) while their photo still waits to be attached.
export async function cleanupKioskQueue() {
  const db = await getDb();
  const rows = await db.getAllAsync(
    "SELECT requestId, photoLocalUri FROM kiosk_queue WHERE status = 'synced' AND ((photoState IS NULL OR photoState <> 'pending') AND syncedAt < ? OR syncedAt < ?)",
    [Date.now() - SYNCED_KEEP_MS, Date.now() - 8 * SYNCED_KEEP_MS]
  );
  for (const r of rows) {
    await deleteFile(r.photoLocalUri);
    await runWrite(() => db.runAsync("DELETE FROM kiosk_queue WHERE requestId = ?", [r.requestId]));
  }
}

export async function kioskUnsentCount(kioskUid) {
  const db = await getDb();
  const row = await db.getFirstAsync("SELECT COUNT(*) as c FROM kiosk_queue WHERE kioskUid = ? AND status IN ('waiting','syncing')", [kioskUid]);
  return row ? row.c : 0;
}

export async function setKioskMeta(key, value) {
  const db = await getDb();
  await runWrite(() => db.runAsync("INSERT OR REPLACE INTO kiosk_meta (key, value) VALUES (?, ?)", [key, value]));
  notify();
}

export async function getKioskMeta(key) {
  const db = await getDb();
  const row = await db.getFirstAsync("SELECT value FROM kiosk_meta WHERE key = ?", [key]);
  return row ? row.value : null;
}
