import * as SQLite from "expo-sqlite";

// Employee App Phase 4 - the phone's store for punches saved offline. Its
// own file (employee_punches.db), separate from the supervisor app's
// orbitworks.db (lib/db.js), so the two never share a lock or a schema.
// The PIN is NEVER stored here - only in SecureStore (lib/punchQueue.js).
//
// punch_queue: one row per saved punch. requestId is also the server's
// event id, so a resend can never write a second event.
//   status: waiting | syncing | synced (punch capture fix 12/06: no
//           Failed state - an older build's "failed" rows are turned back
//           into "waiting" on open, photoUploaded = 0, see below)
//   failKind / failReason / failMessage: older builds only, cleared
//   photoUploaded: 1 once the photo is in Storage for this attempt
//   nextAttemptAtMs: a punch that didn't go through waits until then
//                    (backoff) and is skipped meanwhile
//   lastErrorKind: "skip" | "held" (punchQueueLogic sendErrorKind) - the
//                  calm note on the Sync tab
//   uploadFailures: failed photo uploads; at PHOTO_MAX_UPLOAD_TRIES the
//                   punch is sent without its photo
//   captureIssues: JSON list of what the server couldn't capture
//   photoState: pending | attached | gaveUp - a photo still to attach to
//               the recorded punch (attachClockPhoto), with photoAttempts,
//               photoCorrupt and nextPhotoAtMs
// punch_meta: small key/value rows (Last synced per employee).
// comment_queue (Phase 5): one row per shift comment (lib/commentQueue.js).
// requestId is also the shiftNotes doc id, so a resend can never write a
// second comment.
//   status: waiting | syncing | synced (punch capture fix: an older
//   build's "failed" = Not synced rows go back to "waiting"; a comment that
//   can't be sent waits with a backoff - nextAttemptAtMs, lastErrorKind)
// site_fence (Phase 8): one row per tracked shift (clockInEventId), its
// state as JSON (lib/siteExitLogic.js). Holds the site's place and radius,
// never the worker's own trail.
// site_exit_queue (Phase 8): one row per start / end of a "left" or
// "tracking off" stretch (lib/siteExitStore.js), sent by the same sync run
// after comments. requestId = exitId:phase. notBeforeMs holds a "left"
// start back until its 2 minutes have passed.
//   status: waiting | syncing | synced | failed (failed = dropped for good)
// removed_report_queue (RC1 follow-up): one row per Failed punch / Not
// synced comment the employee removed (lib/removedReports.js), written in
// the same transaction that deletes it. Sent to reportRemovedItem (the
// admin's punchRemoved alert), then deleted. requestId = the removed item's.
//   status: waiting | syncing | failed (failed = refused input, kept)

let dbPromise = null;

export function getPunchDb() {
  if (!dbPromise) {
    dbPromise = openDb().catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

let writeChain = Promise.resolve();

// One write at a time on this file (same reason as runExclusive in
// lib/db.js). Reads don't wait - WAL lets them run beside a write.
export function runPunchWrite(fn) {
  const run = writeChain.then(() => fn());
  writeChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

async function openDb() {
  const db = await SQLite.openDatabaseAsync("employee_punches.db");
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS punch_queue (
      requestId TEXT PRIMARY KEY,
      companyId TEXT NOT NULL,
      employeeId TEXT NOT NULL,
      action TEXT NOT NULL,
      queuedAtMs INTEGER NOT NULL,
      siteName TEXT,
      photoLocalUri TEXT,
      photoUploaded INTEGER NOT NULL DEFAULT 0,
      hasPin INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'waiting',
      failKind TEXT,
      failReason TEXT,
      failMessage TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      syncedAt INTEGER
    );

    CREATE TABLE IF NOT EXISTS punch_meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS comment_queue (
      requestId TEXT PRIMARY KEY,
      companyId TEXT NOT NULL,
      employeeId TEXT NOT NULL,
      clockEventId TEXT NOT NULL,
      note TEXT NOT NULL,
      madeAtMs INTEGER NOT NULL,
      createdByName TEXT,
      status TEXT NOT NULL DEFAULT 'waiting',
      failReason TEXT,
      failMessage TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      syncedAt INTEGER
    );

    CREATE TABLE IF NOT EXISTS site_fence (
      clockInEventId TEXT PRIMARY KEY,
      companyId TEXT NOT NULL,
      employeeId TEXT NOT NULL,
      state TEXT NOT NULL,
      updatedAt INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS site_exit_queue (
      requestId TEXT PRIMARY KEY,
      exitId TEXT NOT NULL,
      clockInEventId TEXT NOT NULL,
      companyId TEXT NOT NULL,
      employeeId TEXT NOT NULL,
      kind TEXT NOT NULL,
      phase TEXT NOT NULL,
      atMs INTEGER NOT NULL,
      notBeforeMs INTEGER NOT NULL,
      offReason TEXT,
      lat REAL,
      lng REAL,
      accuracyM REAL,
      fixAtMs INTEGER,
      status TEXT NOT NULL DEFAULT 'waiting',
      failReason TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      syncedAt INTEGER
    );

    CREATE TABLE IF NOT EXISTS removed_report_queue (
      requestId TEXT PRIMARY KEY,
      companyId TEXT NOT NULL,
      employeeId TEXT NOT NULL,
      kind TEXT NOT NULL,
      action TEXT,
      madeAtMs INTEGER NOT NULL,
      removedAtMs INTEGER NOT NULL,
      failMessage TEXT,
      clockEventId TEXT,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'waiting',
      attempts INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL
    );
  `);
  // Added after Phase 4 (lib/clockAnchor.js): the punch's uptime, expected
  // time and app run id. Older rows keep NULL = normal queued rules.
  // Phase 6: the punch's location (lat, lng, accuracy, fix time) and
  // locationAttempted (1 = tried; older rows NULL = sent with no location).
  const cols = await db.getAllAsync("PRAGMA table_info(punch_queue)");
  const have = new Set(cols.map((c) => c.name));
  for (const [name, type] of [
    ["uptimeAtMs", "INTEGER"],
    ["expectedAtMs", "INTEGER"],
    // B (2026-11-21): the phone's last server contact before the punch.
    ["lastServerMs", "INTEGER"],
    ["sessionId", "TEXT"],
    ["lat", "REAL"],
    ["lng", "REAL"],
    ["locationAccuracyM", "REAL"],
    ["locationFixAtMs", "INTEGER"],
    ["locationAttempted", "INTEGER"],
  ]) {
    if (!have.has(name)) await db.execAsync(`ALTER TABLE punch_queue ADD COLUMN ${name} ${type}`);
  }
  // Punch capture fix (12/06): backoff + skip, photo sent later.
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
    if (!have.has(name)) await db.execAsync(`ALTER TABLE punch_queue ADD COLUMN ${name} ${type}`);
  }
  const commentCols = new Set((await db.getAllAsync("PRAGMA table_info(comment_queue)")).map((c) => c.name));
  for (const [name, type] of [
    ["nextAttemptAtMs", "INTEGER"],
    ["lastErrorKind", "TEXT"],
  ]) {
    if (!commentCols.has(name)) await db.execAsync(`ALTER TABLE comment_queue ADD COLUMN ${name} ${type}`);
  }
  // Punch capture fix migration: no punch or comment is ever Failed for
  // good any more. Rows an older build failed go back to Waiting; a punch's
  // photo is uploaded again (its local file was kept). Its PIN was deleted
  // when it failed, so it is sent with pinNotVerified (the server records
  // it and flags it). Runs on every open - a no-op once there are none.
  await db.execAsync(`
    UPDATE punch_queue SET status = 'waiting', photoUploaded = 0, failKind = NULL, failReason = NULL, failMessage = NULL,
      nextAttemptAtMs = NULL, lastErrorKind = NULL WHERE status = 'failed';
    UPDATE comment_queue SET status = 'waiting', failReason = NULL, failMessage = NULL,
      nextAttemptAtMs = NULL, lastErrorKind = NULL WHERE status = 'failed';
  `);
  return db;
}
