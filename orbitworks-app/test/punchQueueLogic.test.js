// Employee App Phase 4 - offline punch queue rules (lib/punchQueueLogic.js):
// error sorting, sync order (skip + backoff, punch capture fix), the PIN
// cleanup, the photo retry and how queued
// punches show on Home. Run: node --test test/punchQueueLogic.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const q = require("../lib/punchQueueLogic");
const h = require("../lib/employeeHome");

const C = "co1";
const E = "emp1";
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const NOW = Date.parse("2026-11-01T15:00:00Z");

let seq = 0;
function item(fields) {
  seq += 1;
  return {
    requestId: `r${seq}`,
    companyId: C,
    employeeId: E,
    action: "in",
    queuedAtMs: NOW - HOUR,
    createdAt: NOW - HOUR,
    status: "waiting",
    hasPin: false,
    syncedAt: null,
        siteName: "",
    ...fields,
  };
}
const err = (reason, code = "functions/failed-precondition", message = "x") => ({ code, message, details: reason ? { reason } : undefined });

// ---- error sorting ----

// Phase 5: no Redo. The server already accepts the PIN that was right at
// the punch's time, so a wrong PIN at sync is a lost punch like any other.
// Punch capture fix (12/06): no Failed state. The server records a queued
// punch whenever WHO + WHEN are known, so on the phone a send that didn't
// go through is only ever "signal" (stop this run), "held" (WHO
// unconfirmed - long backoff) or "skip" (backoff, the others go on).
test("error sorting: signal, timeout and server hiccups stop the run (stay Waiting)", () => {
  assert.equal(q.sendErrorKind({ code: "timeout", message: "timed out" }), "signal");
  assert.equal(q.sendErrorKind({ code: "functions/unavailable", message: "unavailable" }), "signal");
  assert.equal(q.sendErrorKind({ code: "functions/internal", message: "internal" }), "signal");
  assert.equal(q.sendErrorKind(err("generic", "functions/internal")), "signal");
  assert.equal(q.sendErrorKind(new Error("Network request failed")), "signal");
});

test("error sorting: a login that no longer matches = held; anything else = skip (never Failed)", () => {
  assert.equal(q.sendErrorKind(err("wrongAccount", "functions/permission-denied")), "held");
  assert.equal(q.sendErrorKind({ code: "functions/permission-denied", message: "denied" }), "held");
  for (const r of ["wrongPin", "photo", "tooOld", "superseded", "inactive", "invalid", "wrongState", "badTime", "syncBlocked", "locked", "notSignedIn"]) {
    assert.equal(q.sendErrorKind(err(r)), "skip", r);
  }
  assert.equal(q.sendErrorKind(new Error("Photo upload failed with status 403")), "skip");
  assert.equal(q.sendErrorKind(null), "skip");
  assert.equal(q.failKind, undefined);
  assert.equal(q.NOT_RECORDED_MESSAGE, undefined);
  assert.equal(q.COULDNT_SYNC_MESSAGE, undefined);
});

test("backoff: 30 s, 1, 2, 5, 15, 30 min, then hourly; held waits at least 15 min", () => {
  const S = 1000;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map((n) => q.backoffMs(n)), [30 * S, MIN, 2 * MIN, 5 * MIN, 15 * MIN, 30 * MIN, HOUR, HOUR]);
  assert.equal(q.backoffMs(1, "held"), 15 * MIN);
  assert.equal(q.backoffMs(7, "held"), HOUR);
});

test("signal errors save the online punch; real errors don't", () => {
  assert.equal(q.isSignalError({ code: "timeout", message: "timed out" }), true);
  assert.equal(q.isSignalError({ code: "functions/internal", message: "internal" }), true);
  assert.equal(q.isSignalError(new Error("Network request failed")), true);
  assert.equal(q.isSignalError(err("generic", "functions/internal")), true);
  assert.equal(q.isSignalError(err("wrongPin")), false);
  assert.equal(q.isSignalError(err("wrongState")), false);
  assert.equal(q.isSignalError(err("notSignedIn", "functions/unauthenticated")), false);
});

test("calm notes: never red, never an action, system-fault wording", () => {
  assert.equal(q.rowNote(item({ status: "synced", photoState: "pending" })), "Saved. Photo didn't upload - your admin will review.");
  assert.equal(q.rowNote(item({ status: "synced", photoState: "gaveUp" })), "Saved. Photo didn't upload - your admin will review.");
  assert.equal(q.rowNote(item({ status: "synced", captureIssues: ["pinNotVerified"] })), "Saved. Your admin will review this punch.");
  assert.equal(q.rowNote(item({ status: "synced", captureIssues: [] })), "");
  assert.equal(q.rowNote(item({ status: "waiting", lastErrorKind: "skip" })), "Saved on this phone. It will keep trying to send.");
  assert.equal(q.rowNote(item({ status: "waiting", lastErrorKind: "held" })), "Saved on this phone. Your admin has been told.");
  assert.equal(q.rowNote(item({ status: "waiting" })), "");
  for (const n of [q.NOTE_PHOTO_PENDING, q.NOTE_REVIEW, q.NOTE_RETRYING, q.NOTE_HELD]) assert.doesNotMatch(n, /tell your admin|not recorded|not synced|failed|wrong/i);
  // An older build's "failed" row shows as Waiting, orange - never red.
  assert.equal(q.STATUS_LABELS.failed, "Waiting");
  assert.equal(q.STATUS_TONES.failed, "orange");
  assert.ok(!Object.values(q.STATUS_TONES).includes("red"));
  assert.equal(q.rowAction, undefined);
});

test("photo retry: only when the server has no usable photo and the phone still has one", () => {
  assert.equal(q.needsPhotoRetry(["photoUploadFailed"], true), true);
  assert.equal(q.needsPhotoRetry(["imageCorrupted", "pinNotVerified"], true), true);
  assert.equal(q.needsPhotoRetry(["photoUploadFailed"], false), false);
  assert.equal(q.needsPhotoRetry(["photoTooOld"], true), false, "the punch already has its photo");
  assert.equal(q.needsPhotoRetry(["pinNotVerified"], true), false);
  assert.equal(q.needsPhotoRetry([], true), false);
  assert.equal(q.PHOTO_MAX_UPLOAD_TRIES, 3);
});

test("photo retry: due rows only, backoff after a miss, gives up after too many tries or damaged files", () => {
  const due = item({ status: "synced", photoState: "pending", photoLocalUri: "file://a.jpg", queuedAtMs: NOW - 2 * HOUR });
  const later = item({ status: "synced", photoState: "pending", photoLocalUri: "file://b.jpg", nextPhotoAtMs: NOW + MIN });
  const done = item({ status: "synced", photoState: "attached", photoLocalUri: null });
  const noFile = item({ status: "synced", photoState: "pending", photoLocalUri: null });
  const other = item({ employeeId: "emp2", status: "synced", photoState: "pending", photoLocalUri: "file://c.jpg" });
  assert.deepEqual(q.photosToRetry([due, later, done, noFile, other], C, E, NOW).map((i) => i.requestId), [due.requestId]);

  assert.deepEqual(q.photoRetryAfter(item({ photoAttempts: 0 }), "attached", NOW), { photoState: "attached", photoAttempts: 1, photoCorrupt: 0, nextPhotoAtMs: null });
  const miss = q.photoRetryAfter(item({ photoAttempts: 1 }), "failed", NOW);
  assert.equal(miss.photoState, "pending");
  assert.equal(miss.nextPhotoAtMs, NOW + q.backoffMs(2));
  assert.equal(q.photoRetryAfter(item({ photoAttempts: q.PHOTO_RETRY_MAX - 1 }), "failed", NOW).photoState, "gaveUp");
  assert.equal(q.photoRetryAfter(item({ photoCorrupt: q.PHOTO_CORRUPT_MAX - 1 }), "corrupted", NOW).photoState, "gaveUp");
});

test("Home error text knows the new server reasons", () => {
  const e = { code: "functions/failed-precondition", message: "The server's own text.", details: { reason: "tooOld" } };
  assert.equal(h.clockErrorMessage(e, true), "The server's own text.");
});

// ---- sync order ----

test("sync order: oldest punch first, by punch time not save time", () => {
  const out = item({ action: "out", queuedAtMs: NOW - 10 * MIN, createdAt: NOW - 10 * MIN });
  const brk = item({ action: "breakStart", queuedAtMs: NOW - 30 * MIN, createdAt: NOW - 5 * MIN });
  const inn = item({ action: "in", queuedAtMs: NOW - 2 * HOUR, createdAt: NOW - 2 * HOUR });
  assert.equal(q.nextToSend([out, brk, inn], C, E).requestId, inn.requestId);
  inn.status = "synced";
  assert.equal(q.nextToSend([out, brk, inn], C, E).requestId, brk.requestId);
  brk.status = "synced";
  assert.equal(q.nextToSend([out, brk, inn], C, E).requestId, out.requestId);
  out.status = "synced";
  assert.equal(q.nextToSend([out, brk, inn], C, E), null);
});

test("sync order: a punch left Syncing (app killed) is sent again first", () => {
  const a = item({ status: "syncing", queuedAtMs: NOW - 2 * HOUR });
  const b = item({ queuedAtMs: NOW - HOUR });
  assert.equal(q.nextToSend([b, a], C, E).requestId, a.requestId);
});

test("sync order: a punch that can't be sent waits out its backoff and is SKIPPED - never blocks the ones after it", () => {
  const a = item({ queuedAtMs: NOW - 2 * HOUR, nextAttemptAtMs: NOW + 5 * MIN, lastErrorKind: "skip" });
  const b = item({ action: "breakStart", queuedAtMs: NOW - HOUR });
  const c = item({ action: "breakEnd", queuedAtMs: NOW - 30 * MIN });
  assert.equal(q.nextToSend([a, b, c], C, E, NOW).requestId, b.requestId);
  b.status = "synced";
  assert.equal(q.nextToSend([a, b, c], C, E, NOW).requestId, c.requestId);
  c.status = "synced";
  assert.equal(q.nextToSend([a, b, c], C, E, NOW), null);
  // Once due it goes again (still oldest first).
  assert.equal(q.nextToSend([a, b, c], C, E, NOW + 6 * MIN).requestId, a.requestId);
  assert.equal(q.isPaused, undefined);
  assert.equal(q.nextAttemptDueMs([a, b, c], C, E, NOW), NOW + 5 * MIN);
});

test("sync order: an older build's Failed row is sent again like a Waiting one", () => {
  const a = item({ status: "failed", queuedAtMs: NOW - 2 * HOUR });
  const b = item({ queuedAtMs: NOW - HOUR });
  assert.equal(q.nextToSend([a, b], C, E, NOW).requestId, a.requestId);
});

test("sync order: only the signed-in employee's punches are sent", () => {
  const other = item({ employeeId: "emp2", queuedAtMs: NOW - 3 * HOUR });
  const otherCo = item({ companyId: "co2", queuedAtMs: NOW - 3 * HOUR });
  const mineItem = item({ queuedAtMs: NOW - HOUR });
  assert.equal(q.nextToSend([other, otherCo, mineItem], C, E).requestId, mineItem.requestId);
  assert.equal(q.nextToSend([other, otherCo], C, E), null);
});

test("badge counts Waiting + Syncing (an older build's Failed row counts as Waiting)", () => {
  const items = [
    item({ status: "waiting" }),
    item({ status: "syncing" }),
    item({ status: "failed" }),
    item({ status: "synced", syncedAt: NOW - MIN }),
    item({ employeeId: "emp2" }),
  ];
  assert.equal(q.badgeCount(items, C, E), 3);
  assert.equal(q.hasQueueAhead(items, C, E), true);
  assert.equal(q.hasQueueAhead([item({ status: "synced", syncedAt: NOW })], C, E), false);
});

test("Sync tab: newest first, synced rows for THIS WEEK only (Monday, company zone); unsent always", () => {
  // NOW = Sun Nov 1 2026, 10:00 AM in Chicago -> the week started Mon Oct 26.
  const TZ = "America/Chicago";
  assert.equal(q.syncWindowStartKey(NOW, TZ), "2026-10-26");
  const monEarly = item({ status: "synced", queuedAtMs: Date.parse("2026-10-26T05:30:00Z"), syncedAt: NOW - 140 * HOUR }); // Mon 12:30 AM CT
  const sunLate = item({ status: "synced", queuedAtMs: Date.parse("2026-10-26T04:30:00Z"), syncedAt: NOW - 140 * HOUR }); // Sun Oct 25 11:30 PM CT
  const recent = item({ status: "synced", queuedAtMs: NOW - 3 * HOUR, syncedAt: NOW - 2 * HOUR });
  const waiting = item({ queuedAtMs: NOW - MIN });
  const oldFailed = item({ status: "waiting", lastErrorKind: "skip", queuedAtMs: NOW - 30 * 24 * HOUR });
  const lastWeekFailed = item({ status: "waiting", lastErrorKind: "held", queuedAtMs: Date.parse("2026-10-20T15:00:00Z") });
  const oldWaiting = item({ status: "waiting", queuedAtMs: NOW - 9 * 24 * HOUR });
  const rows = q.visibleItems([monEarly, sunLate, recent, waiting, oldFailed, lastWeekFailed, oldWaiting], C, E, NOW, TZ);
  assert.deepEqual(
    rows.map((r) => r.requestId),
    [waiting.requestId, recent.requestId, monEarly.requestId, oldWaiting.requestId, lastWeekFailed.requestId, oldFailed.requestId]
  );
});

test("Sync tab: a Wednesday and a Monday both start on that week's Monday", () => {
  const wed = Date.parse("2026-11-04T18:00:00Z"); // Wed noon in Chicago
  assert.equal(q.syncWindowStartKey(wed, "America/Chicago"), "2026-11-02");
  const mon = Date.parse("2026-11-02T06:30:00Z"); // Mon 12:30 AM in Chicago
  assert.equal(q.syncWindowStartKey(mon, "America/Chicago"), "2026-11-02");
  assert.equal(q.syncWindowStartKey(Date.parse("2026-11-02T05:30:00Z"), "America/Chicago"), "2026-10-26", "Sun 11:30 PM CT is last week");
  assert.equal(q.syncWindowStartKey(Date.parse("2026-03-01T12:00:00Z"), "UTC"), "2026-02-23");
});

test("cleanup keeps synced rows 8 days, so nothing the Sync tab shows is deleted (Sunday still sees Monday)", () => {
  const old = item({ status: "synced", queuedAtMs: NOW - 194 * HOUR, syncedAt: NOW - 193 * HOUR });
  const kept = item({ status: "synced", queuedAtMs: NOW - 7 * 24 * HOUR, syncedAt: NOW - 7 * 24 * HOUR });
  const waiting = item({ queuedAtMs: NOW - MIN });
  const backedOff = item({ status: "waiting", lastErrorKind: "skip", queuedAtMs: NOW - 40 * 24 * HOUR });
  assert.deepEqual(q.syncedToDrop([old, kept, waiting, backedOff], NOW), [old.requestId]);
  assert.ok(q.SYNCED_KEEP_MS >= (q.SYNC_TAB_DAYS + 1) * 24 * HOUR - 1);
});

// ---- 24 h PIN cleanup ----

test("saved PIN: deleted once synced - kept while it still has to send (even backed off)", () => {
  const synced = item({ hasPin: true, status: "synced", createdAt: NOW - MIN });
  const backedOff = item({ hasPin: true, status: "waiting", lastErrorKind: "skip", createdAt: NOW - MIN });
  const waiting = item({ hasPin: true, status: "waiting", createdAt: NOW - MIN });
  assert.deepEqual(q.pinsToDelete([synced, backedOff, waiting], NOW), [synced.requestId]);
});

test("saved PIN: B - kept at any age until the punch is sent (the server takes it at any age)", () => {
  const week = item({ hasPin: true, status: "waiting", createdAt: NOW - 7 * 24 * HOUR });
  const otherEmp = item({ hasPin: true, employeeId: "emp2", status: "waiting", createdAt: NOW - 40 * 24 * HOUR });
  assert.deepEqual(q.pinsToDelete([week, otherEmp], NOW), []);
});

test("older than 24 h can't be recorded", () => {
  assert.equal(q.isTooOld(item({ queuedAtMs: NOW - 24 * HOUR - 1 }), NOW), true);
  assert.equal(q.isTooOld(item({ queuedAtMs: NOW - 23 * HOUR }), NOW), false);
});

// ---- time ----

test("queued time: phone time, but always after the last punch", () => {
  assert.equal(q.queuedTimeFor(NOW, NOW - MIN), NOW);
  assert.equal(q.queuedTimeFor(NOW, null), NOW);
  assert.equal(q.queuedTimeFor(NOW, NOW), NOW + 1000);
  assert.equal(q.queuedTimeFor(NOW, NOW + 30 * 1000), NOW + 31 * 1000);
});

test("withTimeout: rejects with code timeout, passes a fast result through", async () => {
  await assert.rejects(q.withTimeout(new Promise((r) => setTimeout(r, 200)), 20), (e) => e.code === "timeout");
  assert.equal(await q.withTimeout(Promise.resolve(7), 50), 7);
  await assert.rejects(q.withTimeout(Promise.reject(new Error("boom")), 50), /boom/);
});

// ---- Home ----

const serverEv = (id, type, ms) => ({ id, type, timestamp: { toMillis: () => ms } });

test("Home: an offline clock-in shows Clocked in right away", () => {
  const TZ = "America/Chicago";
  const server = [serverEv("e1", "out", NOW - 20 * HOUR)];
  const inn = item({ action: "in", queuedAtMs: NOW - 30 * MIN, siteName: "Main St" });
  const events = q.foldQueuedEvents(server, [inn], C, E, NOW);
  const home = h.deriveHomeState(events, NOW, TZ);
  assert.equal(home.status, "in");
  assert.equal(home.shiftInMs, NOW - 30 * MIN);
  assert.equal(home.shiftSiteName, "Main St");
  assert.equal(home.workedMs, 30 * MIN);
});

test("Home: offline in, break, out all count, and buttons follow", () => {
  const TZ = "America/Chicago";
  const items = [
    item({ action: "in", queuedAtMs: NOW - 3 * HOUR }),
    item({ action: "breakStart", queuedAtMs: NOW - 2 * HOUR }),
  ];
  let home = h.deriveHomeState(q.foldQueuedEvents([], items, C, E, NOW), NOW, TZ);
  assert.equal(home.status, "break");
  assert.deepEqual(h.buttonsFor(home.status, true), ["endBreak"]);
  items.push(item({ action: "breakEnd", queuedAtMs: NOW - HOUR }));
  items.push(item({ action: "out", queuedAtMs: NOW - 10 * MIN }));
  home = h.deriveHomeState(q.foldQueuedEvents([], items, C, E, NOW), NOW, TZ);
  assert.equal(home.status, "done");
});

test("Home: a punch the server already has is not counted twice", () => {
  const a = item({ action: "in", queuedAtMs: NOW - HOUR, status: "synced", syncedAt: NOW });
  const server = [serverEv(a.requestId, "in", NOW - HOUR)];
  assert.equal(q.foldQueuedEvents(server, [a], C, E, NOW).length, 1);
  // Synced but not in the live list yet: shown for 10 min, then the server wins.
  const b = item({ action: "in", status: "synced", syncedAt: NOW - 5 * MIN });
  assert.equal(q.foldQueuedEvents([], [b], C, E, NOW).length, 1);
  b.syncedAt = NOW - 11 * MIN;
  assert.equal(q.foldQueuedEvents([], [b], C, E, NOW).length, 0);
});

test("Home: a backed-off clock-in still counts until it is sent; other employees never", () => {
  const backedOff = item({ action: "in", status: "waiting", lastErrorKind: "skip", nextAttemptAtMs: NOW + HOUR });
  const other = item({ action: "in", employeeId: "emp2" });
  const events = q.foldQueuedEvents([], [backedOff, other], C, E, NOW);
  assert.deepEqual(events.map((e) => e.id), [backedOff.requestId]);
  assert.equal(events[0].localStatus, "waiting");
});

test("Sync tab / Last synced time text", () => {
  const TZ = "America/Chicago";
  // NOW = Nov 1 2026 9:00 AM in Chicago (CST, UTC-6 - clocks went back at
  // 2 AM that day); a day earlier was still CDT, UTC-5.
  assert.equal(q.formatWhen(NOW - 55 * MIN, NOW, TZ), "Today, 8:05 AM");
  assert.equal(q.formatWhen(NOW - 24 * HOUR, NOW, TZ), "Oct 31, 10:00 AM");
  assert.equal(q.STATUS_LABELS.waiting, "Waiting");
  assert.equal(q.STATUS_TONES.failed, "orange");
});

test("offline Home copy: timestamps saved as millis, Home reads them the same", () => {
  const TZ = "America/Chicago";
  const live = [
    { id: "e2", type: "breakStart", siteName: "A", timestamp: { toMillis: () => NOW - HOUR } },
    { id: "e1", type: "in", siteName: "A", timestamp: { seconds: (NOW - 3 * HOUR) / 1000, nanoseconds: 0 }, adjustedTimestamp: null },
  ];
  const saved = JSON.parse(JSON.stringify(q.eventsForCache(live)));
  assert.equal(saved[0].timestamp, NOW - HOUR);
  assert.equal(saved[1].timestamp, NOW - 3 * HOUR);
  assert.equal(saved[1].adjustedTimestamp, null);
  assert.deepEqual(h.deriveHomeState(saved, NOW, TZ), h.deriveHomeState(live, NOW, TZ));
});

test("Home: last punch time includes queued punches", () => {
  const server = [serverEv("e1", "in", NOW - 2 * HOUR)];
  const brk = item({ action: "breakStart", queuedAtMs: NOW - HOUR });
  const events = q.foldQueuedEvents(server, [brk], C, E, NOW);
  assert.equal(q.lastEventMs(events), NOW - HOUR);
  assert.equal(q.newestFirst(events)[0].id, brk.requestId);
  assert.equal(q.lastEventMs([]), null);
});

// ---- fast sync, phone clock checks, badge delay ----

const SEC = 1000;
const RUN = "run-1";

test("expected time: anchor server time + uptime since; none after a restart or with no anchor", () => {
  const anchor = { serverMs: NOW, uptimeMs: 5000 * SEC };
  assert.equal(q.expectedTimeFrom(anchor, 5000 * SEC + 90 * SEC), NOW + 90 * SEC);
  assert.equal(q.expectedTimeFrom(anchor, 100 * SEC), null); // uptime went back = restarted
  assert.equal(q.expectedTimeFrom(null, 5000 * SEC), null);
  assert.equal(q.expectedTimeFrom(anchor, null), null);
});

test("fast wait: same app run, up to 2 min, clocks agree -> the uptime wait", () => {
  const it = item({ createdAt: NOW, uptimeAtMs: 1000 * SEC, sessionId: RUN });
  assert.equal(q.fastWaitMs(it, { sessionId: RUN, uptimeNowMs: 1003 * SEC, wallNowMs: NOW + 3 * SEC }), 3 * SEC);
  assert.equal(q.fastWaitMs(it, { sessionId: RUN, uptimeNowMs: 1120 * SEC, wallNowMs: NOW + 120 * SEC }), 120 * SEC);
});

test("fast wait: none after an app kill, over 2 min, phone asleep, clock changed, or old rows", () => {
  const it = item({ createdAt: NOW, uptimeAtMs: 1000 * SEC, sessionId: RUN });
  // killed app = new run id
  assert.equal(q.fastWaitMs(it, { sessionId: "run-2", uptimeNowMs: 1003 * SEC, wallNowMs: NOW + 3 * SEC }), null);
  // over 2 min
  assert.equal(q.fastWaitMs(it, { sessionId: RUN, uptimeNowMs: 1121 * SEC, wallNowMs: NOW + 121 * SEC }), null);
  // phone slept 10 min: uptime moved 30 s, wall clock 10 min
  assert.equal(q.fastWaitMs(it, { sessionId: RUN, uptimeNowMs: 1030 * SEC, wallNowMs: NOW + 10 * MIN }), null);
  // wall clock set back 1 h after the punch
  assert.equal(q.fastWaitMs(it, { sessionId: RUN, uptimeNowMs: 1005 * SEC, wallNowMs: NOW - HOUR }), null);
  // restarted (uptime lower)
  assert.equal(q.fastWaitMs(it, { sessionId: RUN, uptimeNowMs: 10 * SEC, wallNowMs: NOW + 5 * SEC }), null);
  // a row saved before this build (no uptime / run id)
  assert.equal(q.fastWaitMs(item({ createdAt: NOW }), { sessionId: RUN, uptimeNowMs: 1003 * SEC, wallNowMs: NOW + 3 * SEC }), null);
});

// T15: clock set back 1 h, punch offline, app killed, clock fixed, sync.
test("T15: clock set back, offline punch, app killed -> no fast wait, expected time is 1 h after the phone time", () => {
  const anchor = { serverMs: NOW, uptimeMs: 2000 * SEC }; // saved at the last online call
  const uptimeAtPunch = 2000 * SEC + 10 * MIN; // 10 min later, phone clock now 1 h behind
  const phoneTime = NOW + 10 * MIN - HOUR;
  const punch = item({
    queuedAtMs: phoneTime,
    createdAt: phoneTime,
    uptimeAtMs: uptimeAtPunch,
    expectedAtMs: q.expectedTimeFrom(anchor, uptimeAtPunch),
    sessionId: RUN,
  });
  assert.equal(punch.expectedAtMs, NOW + 10 * MIN);
  // App killed and reopened (new run), clock fixed, synced 20 min later.
  const wait = q.fastWaitMs(punch, { sessionId: "run-2", uptimeNowMs: uptimeAtPunch + 20 * MIN, wallNowMs: NOW + 30 * MIN });
  assert.equal(wait, null);
  // The server flags phoneClockOff when the phone time is 2+ min earlier
  // than expected (functions test "expected time: ... phoneClockOff").
  assert.ok(punch.expectedAtMs - punch.queuedAtMs > 2 * MIN);
});

test("badge: a Waiting/Syncing punch counts only once 10 s old (no Failed special case); next change time", () => {
  const items = [
    item({ status: "waiting", createdAt: NOW - 2 * SEC }),
    item({ status: "syncing", createdAt: NOW - 20 * SEC }),
    item({ status: "waiting", lastErrorKind: "skip", createdAt: NOW - SEC }),
  ];
  assert.equal(q.badgeCount(items, C, E, NOW), 1);
  assert.equal(q.badgeCount(items, C, E), 3);
  assert.equal(q.nextBadgeChangeMs(items, C, E, NOW), NOW + 8 * SEC);
  assert.equal(q.nextBadgeChangeMs([items[2]], C, E, NOW), NOW + 9 * SEC);
  assert.equal(q.nextBadgeChangeMs([item({ status: "synced", syncedAt: NOW })], C, E, NOW), null);
});

// ---- Phase 6: punch location in the queue row ----

test("location columns: fix, no fix, and rows saved before Phase 6", () => {
  const fix = { lat: 29.95, lng: -90.07, accuracyM: 12, fixAtMs: 1762300000000 };
  const [lat, lng, acc, at, tried] = q.locationColumns(fix);
  const row = { lat, lng, locationAccuracyM: acc, locationFixAtMs: at, locationAttempted: tried };
  assert.deepEqual(q.locationFromRow(row), fix);

  const noAcc = q.locationColumns({ ...fix, accuracyM: null });
  assert.equal(q.locationFromRow({ lat: noAcc[0], lng: noAcc[1], locationAccuracyM: noAcc[2], locationFixAtMs: noAcc[3], locationAttempted: noAcc[4] }).accuracyM, null);

  assert.deepEqual(q.locationColumns(null), [null, null, null, null, 1]);
  assert.equal(q.locationFromRow({ lat: null, lng: null, locationFixAtMs: null, locationAttempted: 1 }), null);

  assert.deepEqual(q.locationColumns(undefined), [null, null, null, null, 0]);
  assert.equal(q.locationFromRow({ locationAttempted: 0 }), undefined);
  assert.equal(q.locationFromRow({}), undefined);
  assert.equal(q.locationFromRow({ locationAttempted: null }), undefined);
});
