// Employee App Phase 4 - the rules behind the offline punch queue, with no
// React Native, Expo or Firebase imports so test/punchQueueLogic.test.js
// can run them under `node --test` (same pattern as employeeHome.js).
//
// Every punch is saved on the phone first (green screen at once) and the
// queue sends it, oldest first, with queuedAtMs = when the employee made
// it - straight away when online, later when not. A punch sent within
// 2 min in the same app run also carries its uptime wait, so the server
// uses its own time (fast sync). The server decides if it counts (see
// orbitworks-web/functions/src/employeeClockQueued.ts).

const { dayKey, effectiveMs, formatClockTime, sortEvents, toMs, weekKey } = require("./employeeHome");

const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const DAY_MS = 24 * HOUR_MS;

const PUNCH_TIMEOUT_MS = 5 * SECOND_MS;
// Fast sync (same as the server's FAST_SYNC_MAX_MS): a punch sent within
// this long gets server time minus its wait and looks like an online punch.
const FAST_SYNC_MAX_MS = 2 * 60 * SECOND_MS;
// The uptime wait and the wall-clock wait must agree this closely, else the
// phone slept or its clock was changed and the wait isn't sent.
const CLOCKS_AGREE_MS = 10 * SECOND_MS;
// Sync tab badge: a Waiting/Syncing punch counts only after this long, so a
// punch that syncs in a second never flashes "1". Failed always counts.
const BADGE_DELAY_MS = 10 * SECOND_MS;
// Same window as the server (QUEUED_MAX_AGE_MS): older than this can't be
// recorded, and a saved PIN is deleted.
const QUEUED_MAX_AGE_MS = DAY_MS;
// B (2026-11-21): no longer used - a punch PIN is kept until sent.
const PIN_KEEP_MS = DAY_MS;
// Sync tab (Phase 10 A2, D5 a): Synced rows show for THIS WEEK - Monday to
// today by punch time in the company's time zone (same week as History).
// Waiting / Syncing / Failed rows always show, however old. The phone
// keeps Synced rows 8 days by the clock, so on a Sunday Monday's rows are
// still there (cleanup doesn't know the time zone). SYNC_TAB_DAYS = the
// longest the week window can be.
const SYNC_TAB_DAYS = 7;
const SYNCED_KEEP_MS = 8 * DAY_MS;

const WILL_SYNC_NOTE = "Will sync when online";

// Punch capture fix (12/06): there is no Failed state any more. A punch
// that can't be sent waits (with a backoff) and is SKIPPED, so the punches
// after it keep sending; the server records any punch it can tie to WHO +
// WHEN and flags whatever couldn't be captured (captureIssues). The
// employee only ever sees a calm note, never red, never an action.
// status: "waiting" | "syncing" | "synced" ("failed" = rows saved by an
// older build - punchQueueDb.js turns them back into "waiting" on open,
// and every rule here treats one like "waiting").
const OPEN_STATUSES = ["waiting", "syncing", "failed"];

// Photo upload: after this many failed tries the punch is sent without it
// (photoUploadFailed) and the photo is retried on its own (attachClockPhoto).
const PHOTO_MAX_UPLOAD_TRIES = 3;
// The photo retry after the punch is recorded: at most this many tries
// (backoff between), then it stops - the admin already has the flag.
const PHOTO_RETRY_MAX = 20;
// A damaged photo is tried this many times, then left.
const PHOTO_CORRUPT_MAX = 3;

// Calm notes (never red, never an action - system fault wording).
const NOTE_PHOTO_PENDING = "Saved. Photo didn't upload - your admin will review.";
const NOTE_REVIEW = "Saved. Your admin will review this punch.";
const NOTE_RETRYING = "Saved on this phone. It will keep trying to send.";
const NOTE_HELD = "Saved on this phone. Your admin has been told.";

// ---- error sorting ----

const NETWORK_CODES = [
  "timeout",
  "functions/unavailable",
  "functions/deadline-exceeded",
  "functions/internal",
  "unavailable",
  "deadline-exceeded",
  "internal",
];
// The server can't confirm WHO for these (the login no longer matches the
// employee): the punch is NOT recorded, it stays on the phone and the
// admin is told (server punchCorruption alert).
const HELD_REASONS = ["wrongAccount", "notKiosk"];
const PERMISSION_CODES = ["functions/permission-denied", "permission-denied"];

// What a send that didn't go through means (punch capture fix):
//   "signal" - no signal, a timeout or a server hiccup: back to Waiting and
//              stop this run (nothing else would get through either)
//   "held"   - WHO unconfirmed (wrongAccount / permission-denied with no
//              reason): Waiting with a long backoff, skipped
//   "skip"   - anything else: Waiting with a backoff, skipped - the punches
//              after it keep sending
function sendErrorKind(err) {
  const reason = err && err.details && err.details.reason;
  const code = err && typeof err.code === "string" ? err.code : "";
  if (HELD_REASONS.includes(reason)) return "held";
  if (!reason && PERMISSION_CODES.includes(code)) return "held";
  if (isNetworkError(err)) return "signal";
  return "skip";
}

function isNetworkError(err) {
  const reason = err && err.details && err.details.reason;
  const code = err && typeof err.code === "string" ? err.code : "";
  const message = err && typeof err.message === "string" ? err.message : "";
  if (reason && reason !== "generic") return false;
  return reason === "generic" || NETWORK_CODES.includes(code) || /network|timed? ?out|internet|offline|fetch/i.test(message);
}

// true = the online punch didn't get through for a signal reason, so the
// phone saves it instead of showing an error.
function isSignalError(err) {
  const reason = err && err.details && err.details.reason;
  if (reason === "notSignedIn") return false;
  return isNetworkError(err);
}

// Backoff before the next try of a punch that didn't go through:
// 30 s, 1, 2, 5, 15, 30 min, then hourly. "held" waits at least 15 min.
const BACKOFF_STEPS_MS = [30 * SECOND_MS, 60 * SECOND_MS, 2 * 60 * SECOND_MS, 5 * 60 * SECOND_MS, 15 * 60 * SECOND_MS, 30 * 60 * SECOND_MS, HOUR_MS];
function backoffMs(attempts, kind) {
  const i = Math.max(0, Math.min(BACKOFF_STEPS_MS.length - 1, (attempts || 1) - 1));
  const ms = BACKOFF_STEPS_MS[i];
  return kind === "held" ? Math.max(ms, 15 * 60 * SECOND_MS) : ms;
}

// ---- capture issues (what the server couldn't capture) ----

const PHOTO_RETRY_ISSUES = ["photoUploadFailed", "imageCorrupted"];

// true = the server recorded the punch without a usable photo, and the
// phone still has one to send later (attachClockPhoto).
function needsPhotoRetry(captureIssues, hasLocalPhoto) {
  return !!hasLocalPhoto && Array.isArray(captureIssues) && captureIssues.some((i) => PHOTO_RETRY_ISSUES.includes(i));
}

// The calm note under a Sync tab row, or "" (never red, no action).
function rowNote(item) {
  if (!item) return "";
  if (item.status === "synced") {
    if (item.photoState === "pending" || item.photoState === "gaveUp") return NOTE_PHOTO_PENDING;
    if (Array.isArray(item.captureIssues) && item.captureIssues.length > 0) return NOTE_REVIEW;
    return "";
  }
  if (item.lastErrorKind === "held") return NOTE_HELD;
  if (item.lastErrorKind === "skip") return NOTE_RETRYING;
  return "";
}

// Synced punches whose photo still has to be sent and attached, oldest
// first, due now.
function photosToRetry(items, companyId, employeeId, nowMs) {
  return mine(items, companyId, employeeId)
    .filter((i) => i.status === "synced" && i.photoState === "pending" && i.photoLocalUri && (!i.nextPhotoAtMs || i.nextPhotoAtMs <= nowMs))
    .sort(byQueuedTime);
}

// After a photo retry: "pending" again (with its next time) or "gaveUp".
function photoRetryAfter(item, outcome, nowMs) {
  const tries = (item.photoAttempts || 0) + 1;
  const corrupt = (item.photoCorrupt || 0) + (outcome === "corrupted" ? 1 : 0);
  if (outcome === "attached") return { photoState: "attached", photoAttempts: tries, photoCorrupt: corrupt, nextPhotoAtMs: null };
  if (tries >= PHOTO_RETRY_MAX || corrupt >= PHOTO_CORRUPT_MAX) return { photoState: "gaveUp", photoAttempts: tries, photoCorrupt: corrupt, nextPhotoAtMs: null };
  return { photoState: "pending", photoAttempts: tries, photoCorrupt: corrupt, nextPhotoAtMs: nowMs + backoffMs(tries) };
}

// ---- time ----

// The time saved with a queued punch: the phone's time, but always after
// the last punch Home knows about (the server refuses one that isn't).
function queuedTimeFor(nowMs, lastEventMs) {
  if (typeof lastEventMs === "number" && lastEventMs >= nowMs) return lastEventMs + SECOND_MS;
  return nowMs;
}

function isTooOld(item, nowMs) {
  return nowMs - item.queuedAtMs > QUEUED_MAX_AGE_MS;
}

// ---- phone clock checks (fast sync + phoneClockOff) ----
//
// After every successful server call the phone saves an anchor:
// { serverMs, uptimeMs } (lib/clockAnchor.js). Uptime counts from the
// phone's start and can't be changed in Settings, but it pauses while the
// phone sleeps - so any time worked out from it can only lag the real time.

// Wall time "now" from the anchor: serverMs + uptime since. null with no
// anchor, or when uptime went backwards (the phone restarted since).
function expectedTimeFrom(anchor, uptimeNowMs) {
  if (!anchor || !Number.isFinite(anchor.serverMs) || !Number.isFinite(anchor.uptimeMs)) return null;
  if (!Number.isFinite(uptimeNowMs) || uptimeNowMs < anchor.uptimeMs) return null;
  return Math.round(anchor.serverMs + (uptimeNowMs - anchor.uptimeMs));
}

// How long a saved punch has waited, by the uptime clock - sent to the
// server so it can use its own time. Only when the punch was saved in this
// same app run (no kill, no restart), the wait is 2 min or less, and the
// phone's wall clock says the same (no sleep, no clock change). Else null:
// the normal queued rules apply.
function fastWaitMs(item, { sessionId, uptimeNowMs, wallNowMs }) {
  if (!item || !item.sessionId || item.sessionId !== sessionId) return null;
  if (!Number.isFinite(item.uptimeAtMs) || !Number.isFinite(uptimeNowMs) || uptimeNowMs < item.uptimeAtMs) return null;
  const waitMs = uptimeNowMs - item.uptimeAtMs;
  if (waitMs > FAST_SYNC_MAX_MS) return null;
  if (Math.abs(wallNowMs - item.createdAt - waitMs) > CLOCKS_AGREE_MS) return null;
  return Math.round(waitMs);
}

// Rejects with { code: "timeout" } if the promise takes longer than ms.
// The promise itself keeps running (a punch already sent can't be
// recalled - the server's requestId makes a resend safe).
function withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error("timed out");
      err.code = "timeout";
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ---- queue order ----

function byQueuedTime(a, b) {
  return a.queuedAtMs - b.queuedAtMs || a.createdAt - b.createdAt;
}

function mine(items, companyId, employeeId) {
  return items.filter((i) => i.companyId === companyId && i.employeeId === employeeId);
}

// The next punch to send for this employee, oldest first, skipping any
// still in its backoff (punch capture fix: nothing ever blocks the punches
// after it). null = nothing due. With no nowMs every open punch is due.
function nextToSend(items, companyId, employeeId, nowMs) {
  const due = mine(items, companyId, employeeId)
    .filter((i) => OPEN_STATUSES.includes(i.status))
    .filter((i) => typeof nowMs !== "number" || !i.nextAttemptAtMs || i.nextAttemptAtMs <= nowMs)
    .sort(byQueuedTime);
  return due[0] || null;
}

// When the next backed-off punch is due (to wake the sync), or null.
function nextAttemptDueMs(items, companyId, employeeId, nowMs) {
  const times = mine(items, companyId, employeeId)
    .filter((i) => OPEN_STATUSES.includes(i.status) && i.nextAttemptAtMs && i.nextAttemptAtMs > nowMs)
    .map((i) => i.nextAttemptAtMs);
  return times.length ? Math.min(...times) : null;
}

// Sync tab badge: Waiting + Syncing once they are BADGE_DELAY_MS old (with
// no nowMs, every open punch counts).
function badgeCount(items, companyId, employeeId, nowMs) {
  return mine(items, companyId, employeeId).filter(
    (i) => OPEN_STATUSES.includes(i.status) && (typeof nowMs !== "number" || nowMs - i.createdAt >= BADGE_DELAY_MS)
  ).length;
}

// When the badge next changes on its own (a fresh punch turns 10 s old),
// or null.
function nextBadgeChangeMs(items, companyId, employeeId, nowMs) {
  const times = mine(items, companyId, employeeId)
    .filter((i) => OPEN_STATUSES.includes(i.status) && nowMs - i.createdAt < BADGE_DELAY_MS)
    .map((i) => i.createdAt + BADGE_DELAY_MS);
  return times.length ? Math.min(...times) : null;
}

// true = punches are still waiting on the phone (Waiting or Syncing).
function hasQueueAhead(items, companyId, employeeId) {
  return badgeCount(items, companyId, employeeId) > 0;
}

// "YYYY-MM-DD" of the first day the Sync tab shows: this week's Monday in
// timeZone (undefined = the phone's own zone).
function syncWindowStartKey(nowMs, timeZone) {
  return weekKey(nowMs, timeZone);
}

// Sync tab rows, newest first: every unsynced row, plus Synced rows made
// this week (Monday to today, company time zone).
function visibleItems(items, companyId, employeeId, nowMs, timeZone) {
  const startKey = syncWindowStartKey(nowMs, timeZone);
  return mine(items, companyId, employeeId)
    .filter((i) => i.status !== "synced" || dayKey(i.queuedAtMs, timeZone) >= startKey)
    .sort((a, b) => byQueuedTime(b, a));
}

// ---- cleanup ----

// Saved PINs to delete now (any employee): the punch synced.
function pinsToDelete(items, nowMs) {
  return items
    // B (2026-11-21): kept until the punch is sent - the server takes a
    // queued punch at any age, so its PIN must wait too.
    .filter((i) => i.hasPin && i.status === "synced")
    .map((i) => i.requestId);
}

// Synced rows to drop from the phone (any employee): 4 days after syncing.
function syncedToDrop(items, nowMs) {
  return items.filter((i) => i.status === "synced" && nowMs - (i.syncedAt || 0) >= SYNCED_KEEP_MS).map((i) => i.requestId);
}

// ---- Home ----

// Home status, timers and hours count punches still on the phone, so a
// clock-in made offline shows "Clocked in" right away. Each one becomes an
// event at its own time (punch capture fix: nothing is ever removed - Home
// shows what the employee did until the server has it). A punch the server already has
// is never counted twice; one synced in the last 10 minutes fills in until
// the live events catch up (after that the server's events are the truth,
// e.g. if an admin deleted it).
const SYNCED_FOLD_MS = 10 * 60 * 1000;

function foldQueuedEvents(serverEvents, items, companyId, employeeId, nowMs) {
  const known = new Set(serverEvents.map((e) => e.id));
  const extra = mine(items, companyId, employeeId)
    .filter((i) => !known.has(i.requestId))
    .filter((i) => i.status !== "synced" || nowMs - (i.syncedAt || 0) < SYNCED_FOLD_MS)
    .map((i) => ({
      id: i.requestId,
      type: i.action,
      timestamp: i.queuedAtMs,
      siteName: i.siteName || "",
      queued: true,
      localStatus: i.status,
    }));
  if (extra.length === 0) return serverEvents;
  return [...serverEvents, ...extra];
}

// Newest first (the order useMyClockEvents' recent list uses).
function newestFirst(events) {
  return sortEvents(events).reverse();
}

// The last punch time Home knows about, for queuedTimeFor.
function lastEventMs(events) {
  const sorted = sortEvents(events);
  return sorted.length ? effectiveMs(sorted[sorted.length - 1]) : null;
}

// ---- Sync tab / Settings text ----

const ACTION_LABELS = { in: "Clock in", out: "Clock out", breakStart: "Break start", breakEnd: "Break end", comment: "Comment" };
// "failed" only on a row an older build saved, before it is reset: shown
// as Waiting (punch capture fix - no Failed state, no red).
const STATUS_LABELS = { waiting: "Waiting", syncing: "Syncing", synced: "Synced", failed: "Waiting" };
const STATUS_TONES = { waiting: "orange", syncing: "blue", synced: "green", failed: "orange" };

// "Today, 9:05 AM" / "Oct 29, 9:05 AM" in the company's timezone.
function formatWhen(ms, nowMs, timeZone) {
  const time = formatClockTime(ms, timeZone);
  if (dayKey(ms, timeZone) === dayKey(nowMs, timeZone)) return `Today, ${time}`;
  const date = new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(new Date(ms));
  return `${date}, ${time}`;
}

// ---- offline Home copy (lib/employeeHomeCache.js) ----

function isTimestampLike(value) {
  return !!value && typeof value === "object" && (typeof value.toMillis === "function" || typeof value.seconds === "number");
}

// Clock events as plain JSON for the phone's saved copy: Firestore
// timestamps become millis (toMs in employeeHome.js reads both).
function eventsForCache(events) {
  return events.map((e) => {
    const out = {};
    for (const [k, v] of Object.entries(e)) out[k] = isTimestampLike(v) ? toMs(v) : v;
    return out;
  });
}

// Phase 6: a punch's location in the punch_queue row and back.
//   location: undefined = not tried (rows saved before Phase 6, sent with no
//   location field, like an older app) | null = no fix | a fix
// -> [lat, lng, locationAccuracyM, locationFixAtMs, locationAttempted]
function locationColumns(location) {
  if (location === undefined) return [null, null, null, null, 0];
  if (!location) return [null, null, null, null, 1];
  return [location.lat, location.lng, location.accuracyM ?? null, location.fixAtMs, 1];
}

function locationFromRow(row) {
  if (row.locationAttempted !== 1) return undefined;
  if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng) || !Number.isFinite(row.locationFixAtMs)) return null;
  return {
    lat: row.lat,
    lng: row.lng,
    accuracyM: Number.isFinite(row.locationAccuracyM) ? row.locationAccuracyM : null,
    fixAtMs: row.locationFixAtMs,
  };
}

module.exports = {
  ACTION_LABELS,
  STATUS_LABELS,
  STATUS_TONES,
  formatWhen,
  eventsForCache,
  locationColumns,
  locationFromRow,
  PUNCH_TIMEOUT_MS,
  FAST_SYNC_MAX_MS,
  CLOCKS_AGREE_MS,
  BADGE_DELAY_MS,
  QUEUED_MAX_AGE_MS,
  PIN_KEEP_MS,
  SYNCED_KEEP_MS,
  SYNC_TAB_DAYS,
  WILL_SYNC_NOTE,
  PHOTO_MAX_UPLOAD_TRIES,
  PHOTO_RETRY_MAX,
  PHOTO_CORRUPT_MAX,
  NOTE_PHOTO_PENDING,
  NOTE_REVIEW,
  NOTE_RETRYING,
  NOTE_HELD,
  sendErrorKind,
  isSignalError,
  backoffMs,
  needsPhotoRetry,
  rowNote,
  photosToRetry,
  photoRetryAfter,
  nextAttemptDueMs,
  queuedTimeFor,
  isTooOld,
  expectedTimeFrom,
  fastWaitMs,
  withTimeout,
  nextToSend,
  badgeCount,
  nextBadgeChangeMs,
  hasQueueAhead,
  syncWindowStartKey,
  visibleItems,
  pinsToDelete,
  syncedToDrop,
  foldQueuedEvents,
  newestFirst,
  lastEventMs,
};
