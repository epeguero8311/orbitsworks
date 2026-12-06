// Employee App Phase 4 - queued (offline) punches through employeeClockPunch
// (functions/src/employeeClock.ts + employeeClockQueued.ts), plus checks
// that ONLINE punches are unchanged. Same harness as employeeClock.test.js:
// the REAL compiled functions against the Firestore emulator, Storage an
// in-memory fake, AWS stubbed. Each test uses its own company.
//
// Run: firebase emulators:exec --only firestore "node --test test/employeeClockQueued.test.js"
process.env.GCLOUD_PROJECT = "orbitworks-employeeclockqueued-test";
// Port must match firebase.json's emulators.firestore.port.
process.env.FIRESTORE_EMULATOR_HOST = "localhost:8090";
process.env.REKOGNITION_ACCESS_KEY_ID = "test-access-key";
process.env.REKOGNITION_SECRET_ACCESS_KEY = "test-secret-key";
process.env.MAPBOX_TOKEN = "";
process.env.ALERTS_FEED_ENABLED = "false";
process.env.DEVICE_TRACKING_ENABLED = "false";
process.env.PUSH_NOTIFICATIONS_ENABLED = "false";

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const admin = require("firebase-admin");
const { RekognitionClient } = require("@aws-sdk/client-rekognition");

let awsCalls = 0;
RekognitionClient.prototype.send = async function () {
  awsCalls++;
  return { FaceMatches: [{ Similarity: 98.1 }], UnmatchedFaces: [] };
};

const { db } = require("../lib/shared.js");
const funcs = require("../lib/index.js");

// ---- in-memory Storage fake ----
const files = new Map();
const deleted = [];
function notFound() {
  const e = new Error("No such object");
  e.code = 404;
  return e;
}
admin.storage().bucket = () => ({
  name: "test-bucket",
  file: (p) => ({
    getMetadata: async () => {
      if (!files.has(p)) throw notFound();
      return [files.get(p)];
    },
    setMetadata: async (m) => {
      const f = files.get(p);
      f.metadata = { ...(f.metadata || {}), ...(m.metadata || {}) };
      return [f];
    },
    delete: async () => {
      if (!files.has(p)) throw notFound();
      files.delete(p);
      deleted.push(p);
    },
    download: async () => [Buffer.from("fake-image-bytes")],
  }),
});

function addPhoto(p, { ageMs = 0, contentType = "image/jpeg", size = 2000 } = {}) {
  files.set(p, {
    contentType,
    size: String(size),
    timeCreated: new Date(Date.now() - ageMs).toISOString(),
    metadata: { firebaseStorageDownloadTokens: "tok-" + p.length },
  });
}

const REFERENCE_PHOTO_URL =
  "https://firebasestorage.googleapis.com/v0/b/test.appspot.com/o/companies%2Ftest%2Femployees%2Femp1%2Freference.jpg?alt=media&token=ref";
const PIN = "1234";

// Company with 3 sites and one linked, active employee (emp1, PIN 1234,
// assigned to site1, with a reference selfie).
async function seed(c, { plan = "pro_tier1", employee = {} } = {}) {
  const co = db.collection("companies").doc(c);
  await co.set({ name: "Co " + c, planTier: plan });
  await co.collection("jobSites").doc("site1").set({ name: "Site One", active: true });
  await co.collection("jobSites").doc("site2").set({ name: "Site Two", active: true });
  await co.collection("jobSites").doc("siteOff").set({ name: "Closed Site", active: false });
  await co.collection("employees").doc("emp1").set({
    name: "Ana",
    active: true,
    pin: PIN,
    hourlyRate: 25,
    dob: "1990-01-01",
    email: "ana@example.com",
    linkedUserId: "uid1",
    assignedSiteIds: ["site1"],
    photoUrl: REFERENCE_PHOTO_URL,
    subcontractorId: null,
    subcontractorName: null,
    ...employee,
  });
}

const employeeAuth = (c, token = {}) => ({ uid: "uid1", token: { role: "employee", companyId: c, employeeId: "emp1", ...token } });

function callPunch(c, data, auth = employeeAuth(c)) {
  return funcs.employeeClockPunch.run({ data, auth, rawRequest: {} });
}

// in/out need a PIN and a fresh photo at the punch's own path.
async function punch(c, action, { pin = PIN, photo = true, requestId = randomUUID(), auth, extra = {} } = {}) {
  const isInOut = action === "in" || action === "out";
  const data = { action, requestId, ...extra };
  if (isInOut) {
    data.pin = pin;
    data.photoPath = `companies/${c}/clockEvents/emp1/${requestId}.jpg`;
    if (photo) addPhoto(data.photoPath);
  }
  return callPunch(c, data, auth);
}

function reasonIs(reason) {
  return (err) => {
    assert.equal(err.details?.reason, reason, `expected ${reason}, got ${err.details?.reason}: ${err.message}`);
    return true;
  };
}

async function events(c) {
  const snap = await db.collection("companies").doc(c).collection("clockEvents").get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// Runs onClockEventCreated for one written event, like the real trigger.
async function runTrigger(c, eventId) {
  const ref = db.collection("companies").doc(c).collection("clockEvents").doc(eventId);
  const data = (await ref.get()).data();
  awsCalls = 0;
  await funcs.onClockEventCreated.run({ params: { companyId: c, eventId }, data: { data: () => data, ref } });
  return (await ref.get()).data();
}

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

// A queued punch: same as punch() plus the phone's time.
function queuedPunch(c, action, queuedAtMs, opts = {}) {
  return punch(c, action, { ...opts, extra: { ...(opts.extra || {}), queuedAtMs } });
}

// An event written straight to Firestore (e.g. an auto clock-out).
async function addEvent(c, id, type, ms, source = "autoClockOut") {
  await db
    .collection("companies")
    .doc(c)
    .collection("clockEvents")
    .doc(id)
    .set({ employeeId: "emp1", employeeName: "Ana", type, source, timestamp: admin.firestore.Timestamp.fromMillis(ms), siteId: "site1", siteName: "Site One" });
}

async function alertsOf(c, type) {
  const snap = await db.collection("companies").doc(c).collection("alerts").where("alertType", "==", type).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

const lockDoc = (c) => db.doc(`companies/${c}/employeePinLocks/emp1`);
const failDoc = (c) => db.doc(`companies/${c}/syncPinFailures/emp1`);

// ===================== online punches are unchanged =====================

test("online: server time, no syncedLate, nothing queued-only written", async () => {
  const c = "q-online";
  await seed(c);
  const before = Date.now();
  const res = await punch(c, "in");
  const [ev] = await events(c);
  assert.equal(ev.syncedLate, undefined);
  assert.equal(ev.queued, undefined);
  assert.ok(ev.timestamp.toMillis() >= before && ev.timestamp.toMillis() <= Date.now());
  assert.equal(res.timestampMs, ev.timestamp.toMillis());
  assert.equal((await failDoc(c).get()).exists, false);
});

test("online: wrong PIN still uses the 3-strike lock and never the sync count", async () => {
  const c = "q-online-lock";
  await seed(c);
  await assert.rejects(punch(c, "in", { pin: "0000" }), (err) => {
    reasonIs("wrongPin")(err);
    assert.equal(err.details.attemptsLeft, 2);
    assert.equal(err.details.queued, undefined);
    return true;
  });
  await assert.rejects(punch(c, "in", { pin: "0000" }), reasonIs("wrongPin"));
  await assert.rejects(punch(c, "in", { pin: "0000" }), reasonIs("locked"));
  assert.equal((await failDoc(c).get()).exists, false);
});

test("online: PIN check, clock in, breaks and clock out are unchanged", async () => {
  const c = "q-online-flow";
  await seed(c);
  const rid = randomUUID();
  assert.equal((await callPunch(c, { action: "in", requestId: rid, pin: PIN, checkPinOnly: true })).pinOk, true);
  await punch(c, "in", { requestId: rid });
  await punch(c, "breakStart");
  await punch(c, "breakEnd");
  await punch(c, "out");
  const evs = await events(c);
  assert.equal(evs.length, 4);
  assert.ok(evs.every((e) => e.syncedLate === undefined && e.queued === undefined));
});

// ===================== queued: time =====================

test("queued: clock in, break, clock out land with the phone's times, queued and syncedLate", async () => {
  const c = "q-chain";
  await seed(c);
  const now = Date.now();
  const tIn = now - 3 * HOUR;
  const tBs = now - 2 * HOUR;
  const tBe = now - 90 * MIN;
  const tOut = now - 10 * MIN;
  const rIn = await queuedPunch(c, "in", tIn);
  await queuedPunch(c, "breakStart", tBs);
  await queuedPunch(c, "breakEnd", tBe);
  const rOut = await queuedPunch(c, "out", tOut);
  assert.equal(rIn.timestampMs, tIn);
  assert.equal(rOut.timestampMs, tOut);
  assert.equal(rOut.status, "out");
  const evs = (await events(c)).sort((a, b) => a.timestamp.toMillis() - b.timestamp.toMillis());
  assert.deepEqual(
    evs.map((e) => [e.type, e.timestamp.toMillis(), e.queued, e.syncedLate]),
    [
      ["in", tIn, true, true],
      ["breakStart", tBs, true, true],
      ["breakEnd", tBe, true, true],
      ["out", tOut, true, true],
    ]
  );
  assert.equal(evs[0].source, "employeeApp");
  assert.equal(evs[0].siteId, "site1");
  assert.equal(evs[3].siteId, "site1");
});

test("queued: synced under 5 min after its time = queued but NOT synced late; 5 min or more = synced late", async (t) => {
  const c = "q-late5";
  await seed(c);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-30T15:00:00Z") });
  await queuedPunch(c, "in", Date.now() - 5 * MIN + 1000);
  await queuedPunch(c, "breakStart", Date.now() - MIN);
  await queuedPunch(c, "breakEnd", Date.now() - 5 * 1000);
  t.mock.timers.tick(5 * MIN);
  await queuedPunch(c, "out", Date.now() - 5 * MIN);
  const evs = (await events(c)).sort((a, b) => a.timestamp.toMillis() - b.timestamp.toMillis());
  assert.deepEqual(
    evs.map((e) => [e.type, e.queued, e.syncedLate]),
    [
      ["in", true, undefined],
      ["breakStart", true, undefined],
      ["breakEnd", true, undefined],
      ["out", true, true],
    ]
  );
});

test("queued: up to 2 min in the future is accepted (kept at server now); more = recorded with timestampIssue (capture fix)", async () => {
  const c = "q-future";
  await seed(c);
  const res = await queuedPunch(c, "in", Date.now() + 2 * MIN - 2000);
  assert.ok(res.timestampMs <= Date.now());
  assert.deepEqual(res.captureIssues, []);
  const [first] = await events(c);
  assert.equal(first.queued, true);
  assert.equal(first.syncedLate, undefined);
  // More than 2 min ahead, no expectedAtMs: recorded at the server's time,
  // the phone's own time kept, flagged - never refused, photo kept.
  const rid = randomUUID();
  const phoneMs = Date.now() + 2 * MIN + 5000;
  const before = Date.now();
  const res2 = await queuedPunch(c, "out", phoneMs, { requestId: rid });
  assert.deepEqual(res2.captureIssues, ["timestampIssue"]);
  assert.ok(res2.timestampMs >= before && res2.timestampMs <= Date.now());
  const out = (await evDoc(c, rid).get()).data();
  assert.equal(out.originalPhoneTimeMs, phoneMs);
  assert.deepEqual(out.captureIssues, ["timestampIssue"]);
  assert.ok(!deleted.includes(`companies/${c}/clockEvents/emp1/${rid}.jpg`));
  assert.match((await alertsOf(c, "punchCorruption"))[0].message, /device's clock was wrong - the time was estimated/);
});

test("capture fix: a future time with expectedAtMs uses expectedAtMs", async () => {
  const c = "q-future-expected";
  await seed(c);
  const expected = Date.now() - 20 * MIN;
  const res = await queuedPunch(c, "in", Date.now() + HOUR, { extra: { expectedAtMs: expected } });
  assert.equal(res.timestampMs, expected);
  assert.deepEqual(res.captureIssues, ["timestampIssue"]);
});

// ===================== B (2026-11-21): late punches never refused =====================

const DAY = 24 * HOUR;
const empDoc = (c) => db.doc(`companies/${c}/employees/emp1`);
const evDoc = (c, id) => db.doc(`companies/${c}/clockEvents/${id}`);

test("B case 1: 49 h late -> recorded at its time, synced late, time not proven, punchSyncedLate alert", async () => {
  const c = "b-late";
  await seed(c);
  const now = Date.now();
  const r = await queuedPunch(c, "in", now - 49 * HOUR, { extra: { lastServerMs: now - 64 * HOUR } });
  assert.equal(r.status, "in");
  const out = await queuedPunch(c, "out", now - 41 * HOUR, { extra: { lastServerMs: now - 64 * HOUR } });
  const e = (await evDoc(c, out.eventId).get()).data();
  assert.equal(e.timestamp.toMillis(), now - 41 * HOUR);
  assert.equal(e.syncedLate, true);
  assert.equal(e.timeNotProven, true);
  assert.equal(e.offlineSinceMs, now - 64 * HOUR);
  assert.equal(e.phoneClockOff, undefined);
  const late = await alertsOf(c, "punchSyncedLate");
  assert.equal(late.length, 2);
  assert.match(late.find((a) => a.eventId === out.eventId).message, /Ana's clock-out from .* reached the server 41 h late \(phone offline since .*\)/);
  assert.equal((await alertsOf(c, "punchSyncedVeryLate")).length, 0);
  assert.equal((await alertsOf(c, "punchFlagged")).length, 0);
});

test("B: a punch under 24 h late gets the tag but no alert; under 1 h late its time counts as proven", async () => {
  const c = "b-short";
  await seed(c);
  const now = Date.now();
  const a = await queuedPunch(c, "in", now - 3 * HOUR);
  assert.equal((await evDoc(c, a.eventId).get()).data().timeNotProven, true);
  const b = await queuedPunch(c, "breakStart", now - 20 * MIN);
  const bd = (await evDoc(c, b.eventId).get()).data();
  assert.equal(bd.syncedLate, true);
  assert.equal(bd.timeNotProven, undefined);
  assert.equal((await alertsOf(c, "punchSyncedLate")).length, 0);
});

test("B case 2: 31 days late -> recorded, urgent punchSyncedVeryLate (pay may be done)", async () => {
  const c = "b-verylate";
  await seed(c);
  const now = Date.now();
  const r = await queuedPunch(c, "in", now - 31 * DAY);
  const very = await alertsOf(c, "punchSyncedVeryLate");
  assert.equal(very.length, 1);
  assert.equal(very[0].severity, "urgent");
  assert.equal(very[0].eventId, r.eventId);
  assert.match(very[0].message, /31 days late.*Pay for that period may already be done/);
  assert.equal((await alertsOf(c, "punchSyncedLate")).length, 0);
});

test("B case 4: weekend punches go in between later real punches - nothing removed, no conflict", async () => {
  const c = "b-between";
  await seed(c);
  const now = Date.now();
  await addEvent(c, "fri-in", "in", now - 72 * HOUR, "pin");
  await addEvent(c, "fri-out", "out", now - 64 * HOUR, "pin");
  await addEvent(c, "mon-in", "in", now - HOUR, "pin");
  await empDoc(c).update({ lastEventType: "in", lastEventTimestamp: admin.firestore.Timestamp.fromMillis(now - HOUR) });
  const i = await queuedPunch(c, "in", now - 49 * HOUR);
  const o = await queuedPunch(c, "out", now - 41 * HOUR);
  for (const id of [i.eventId, o.eventId]) {
    const d = (await evDoc(c, id).get()).data();
    assert.equal(d.punchConflict, undefined);
    assert.equal(d.replacedEvents, undefined);
  }
  assert.equal((await events(c)).length, 5);
  assert.equal((await empDoc(c).get()).data().lastEventType, "in", "Monday's clock-in is still the status");
});

test("B case 5: real clock-out EARLIER than the auto clock-out replaces it (copy kept, alert with both times)", async () => {
  const c = "b-auto-early";
  await seed(c);
  const now = Date.now();
  const i = await queuedPunch(c, "in", now - 13 * HOUR);
  await addEvent(c, `auto-${i.eventId}`, "out", now - HOUR);
  await empDoc(c).update({ lastEventType: "out", lastEventTimestamp: admin.firestore.Timestamp.fromMillis(now - HOUR) });
  const o = await queuedPunch(c, "out", now - 2 * HOUR);
  assert.equal((await evDoc(c, `auto-${i.eventId}`).get()).exists, false, "auto clock-out removed");
  const d = (await evDoc(c, o.eventId).get()).data();
  assert.deepEqual(d.replacedEvents, [{ id: `auto-${i.eventId}`, type: "out", source: "autoClockOut", timestampMs: now - HOUR }]);
  const emp = (await empDoc(c).get()).data();
  assert.equal(emp.lastEventType, "out");
  assert.equal(emp.lastEventTimestamp.toMillis(), now - 2 * HOUR);
  const flagged = await alertsOf(c, "punchFlagged");
  assert.equal(flagged.length, 1);
  assert.match(flagged[0].message, /Ana's real clock-out at .* needs a look: replaced the auto clock-out at /);
});

test("B case 5: real clock-out LATER than the auto clock-out replaces it; a queued break reopens the shift", async () => {
  const c = "b-auto-late";
  await seed(c);
  const now = Date.now();
  const i = await queuedPunch(c, "in", now - 14 * HOUR);
  await addEvent(c, `auto-${i.eventId}`, "out", now - 2 * HOUR);
  const b = await queuedPunch(c, "breakStart", now - 5 * HOUR);
  assert.equal((await evDoc(c, `auto-${i.eventId}`).get()).exists, false, "the break removed the auto clock-out");
  assert.equal((await evDoc(c, b.eventId).get()).data().replacedEvents.length, 1);
  await queuedPunch(c, "breakEnd", now - 4 * HOUR);
  await addEvent(c, `auto-${i.eventId}`, "out", now - 2 * HOUR); // the sweep closes it again
  const o = await queuedPunch(c, "out", now - HOUR);
  assert.equal((await evDoc(c, `auto-${i.eventId}`).get()).exists, false);
  assert.equal((await evDoc(c, o.eventId).get()).data().punchConflict, undefined);
  assert.equal((await empDoc(c).get()).data().lastEventType, "out");
});

test("B case 6: a hand-entered shift is replaced by the real punches, approval removed, alert lists both times", async () => {
  const c = "b-hand";
  await seed(c);
  const now = Date.now();
  await addEvent(c, "hand-in", "in", now - 10 * HOUR, "adminManual");
  await addEvent(c, "hand-out", "out", now - 2 * HOUR, "adminManual");
  await db.doc(`companies/${c}/timesheetApprovals/hand-in`).set({ status: "approved" });
  const i = await queuedPunch(c, "in", now - 10 * HOUR + 2 * MIN);
  assert.equal((await evDoc(c, "hand-in").get()).exists, false);
  assert.equal((await db.doc(`companies/${c}/timesheetApprovals/hand-in`).get()).exists, false);
  assert.equal((await evDoc(c, "hand-out").get()).exists, true, "its clock-out waits for the real one");
  const o = await queuedPunch(c, "out", now - 2 * HOUR + MIN);
  assert.equal((await evDoc(c, "hand-out").get()).exists, false);
  const left = (await events(c)).map((e) => e.id).sort();
  assert.deepEqual(left, [i.eventId, o.eventId].sort());
  const flagged = await alertsOf(c, "punchFlagged");
  assert.equal(flagged.length, 2);
  assert.ok(flagged.every((a) => /replaced the hand-entered clock-(in|out) at /.test(a.message)));
});

test("B case 7: two real clock-ins - both kept, the late one flagged as a conflict", async () => {
  const c = "b-conflict";
  await seed(c);
  const now = Date.now();
  await addEvent(c, "kiosk-in", "in", now - 3 * HOUR, "pin");
  const r = await queuedPunch(c, "in", now - 3 * HOUR + 2 * MIN);
  assert.equal((await evDoc(c, "kiosk-in").get()).exists, true);
  assert.equal((await evDoc(c, r.eventId).get()).data().punchConflict, true);
  assert.match((await alertsOf(c, "punchFlagged"))[0].message, /doesn't fit their other punches/);
});

test("B: clock out while on a break (queued) is recorded and flagged, not refused", async () => {
  const c = "b-state";
  await seed(c);
  const now = Date.now();
  await queuedPunch(c, "in", now - 2 * HOUR);
  await queuedPunch(c, "breakStart", now - HOUR);
  const o = await queuedPunch(c, "out", now - 30 * MIN);
  assert.equal((await evDoc(c, o.eventId).get()).data().punchConflict, true);
});

test("B case 8: made before the phone's last server contact -> phone clock set back, flagged", async () => {
  const c = "b-clock";
  await seed(c);
  const now = Date.now();
  const r = await queuedPunch(c, "in", now - 3 * HOUR, { extra: { lastServerMs: now - HOUR } });
  const d = (await evDoc(c, r.eventId).get()).data();
  assert.equal(d.phoneClockOff, true);
  assert.match((await alertsOf(c, "punchFlagged"))[0].message, /the phone's clock was set back/);
});

test("B: photo lost on the phone -> recorded without a photo, Corruption Error, face not checked", async () => {
  const c = "b-photo";
  await seed(c);
  const now = Date.now();
  const r = await callPunch(c, { action: "in", requestId: randomUUID(), pin: PIN, queuedAtMs: now - 2 * HOUR, photoMissing: true });
  const d = (await evDoc(c, r.eventId).get()).data();
  assert.equal(d.photoMissing, true);
  assert.equal(d.photoUrl, undefined);
  assert.deepEqual(d.captureIssues, ["photoMissing"]);
  assert.equal((await alertsOf(c, "punchFlagged")).length, 0, "a missing photo is a capture issue now");
  const [alert] = await alertsOf(c, "punchCorruption");
  assert.match(alert.message, /the photo was lost on the device before it could upload/);
  assert.match(alert.message, /Check it in Approve Hours/);
  // A wrong PIN too: still recorded, both flagged.
  const r2 = await callPunch(c, { action: "out", requestId: randomUUID(), pin: "9999", queuedAtMs: now - HOUR, photoMissing: true });
  assert.deepEqual(r2.captureIssues, ["photoMissing", "pinCheckFailed"]);
});

test("B: an online punch still gets the normal wrong-state answer", async () => {
  const c = "b-online";
  await seed(c);
  await assert.rejects(punch(c, "out"), reasonIs("wrongState"));
});

test("queued: resending a punch that already landed online returns the first result", async () => {
  const c = "q-replay";
  await seed(c);
  const rid = randomUUID();
  const first = await punch(c, "in", { requestId: rid });
  const again = await queuedPunch(c, "in", Date.now() - MIN, { requestId: rid });
  assert.equal(again.replayed, true);
  assert.equal(again.timestampMs, first.timestampMs);
  assert.equal((await events(c)).length, 1);
});

test("queued: bad input (time on a PIN check, not a whole number, negative)", async () => {
  const c = "q-input";
  await seed(c);
  await assert.rejects(
    callPunch(c, { action: "in", requestId: randomUUID(), pin: PIN, checkPinOnly: true, queuedAtMs: Date.now() }),
    reasonIs("invalid")
  );
  await assert.rejects(queuedPunch(c, "in", Date.now() - 1.5), reasonIs("invalid"));
  await assert.rejects(queuedPunch(c, "in", -5), reasonIs("invalid"));
});

// ===================== queued: PIN =====================

test("queued: wrong PIN never touches the 3-strike lock; recorded with pinCheckFailed (capture fix)", async () => {
  const c = "q-pin";
  await seed(c);
  for (let i = 0; i < 4; i++) {
    const res = await queuedPunch(c, i % 2 ? "out" : "in", Date.now() - HOUR + i * MIN, { pin: "0000" });
    assert.deepEqual(res.captureIssues, ["pinCheckFailed"]);
  }
  assert.equal((await lockDoc(c).get()).exists, false);
  // The online count starts fresh: 2 tries left after one online wrong PIN.
  await assert.rejects(punch(c, "in", { pin: "0000" }), (err) => {
    assert.equal(err.details.attemptsLeft, 2);
    return true;
  });
  const evs = await events(c);
  assert.equal(evs.length, 4);
  assert.ok(evs.every((e) => e.queued === true && e.captureIssues.includes("pinCheckFailed")));
});

test("queued: right PIN goes through even while the online lock is on", async (t) => {
  const c = "q-pin-locked";
  await seed(c);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-29T15:00:00Z") });
  for (let i = 0; i < 3; i++) await assert.rejects(punch(c, "in", { pin: "0000" }));
  await assert.rejects(punch(c, "in"), reasonIs("locked"));
  const res = await queuedPunch(c, "in", Date.now() - 30 * MIN);
  assert.equal(res.status, "in");
});

test("Phase 7 queued: the 1st wrong PIN in 24 h alerts the admin once, 2nd-4th add none (all recorded, flagged)", async () => {
  const c = "q-pin-alert";
  await seed(c);
  await queuedPunch(c, "in", Date.now() - HOUR, { pin: "0000" });
  const first = await alertsOf(c, "syncWrongPin");
  assert.equal(first.length, 1);
  assert.equal(first[0].employeeId, "emp1");
  assert.equal(first[0].severity, "warning");
  assert.equal(first[0].message, "A punch saved offline didn't pass the PIN check when it synced. It was recorded and flagged - check it in Approve Hours.");
  assert.ok(!JSON.stringify(first[0]).includes(PIN));
  await queuedPunch(c, "out", Date.now() - 50 * MIN, { pin: "0001" });
  await queuedPunch(c, "in", Date.now() - 40 * MIN, { pin: "0002" });
  await queuedPunch(c, "out", Date.now() - 30 * MIN, { pin: "0003" });
  assert.equal((await alertsOf(c, "syncWrongPin")).length, 1);
  assert.equal((await events(c)).length, 4);
  assert.equal((await alertsOf(c, "punchCorruption")).length, 4);
});

test("Phase 7 queued: a right PIN at sync makes no wrong-PIN alert", async () => {
  const c = "q-pin-noalert";
  await seed(c);
  const res = await queuedPunch(c, "in", Date.now() - HOUR);
  assert.equal(res.status, "in");
  assert.equal((await alertsOf(c, "syncWrongPin")).length, 0);
});

test("queued: from the 5th wrong PIN in 24 h the PIN isn't checked (pinCheckFailed, not counted); online still works; clears after 24 h", async (t) => {
  const c = "q-pin-block";
  await seed(c);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-29T15:00:00Z") });
  for (let i = 0; i < 5; i++) {
    const res = await queuedPunch(c, i % 2 ? "out" : "in", Date.now() - HOUR + i * MIN, { pin: "0000" });
    assert.deepEqual(res.captureIssues, ["pinCheckFailed"]);
  }
  // Blocked: even the RIGHT PIN isn't checked (no guessing through the queue).
  const blocked = await queuedPunch(c, "out", Date.now() - 50 * MIN);
  assert.deepEqual(blocked.captureIssues, ["pinCheckFailed"]);
  // A blocked attempt is not counted as another wrong PIN.
  assert.equal((await failDoc(c).get()).data().failures.length, 5);
  const online = await punch(c, "in");
  assert.equal(online.status, "in");
  t.mock.timers.tick(24 * HOUR + MIN);
  const later = await queuedPunch(c, "out", Date.now() - MIN);
  assert.equal(later.status, "out");
  assert.deepEqual(later.captureIssues, []);
});

// ===================== queued: PIN changed before it synced (Phase 5, no Redo) =====================

const historyDoc = (c) => db.doc(`companies/${c}/employeePinHistory/emp1`);
const adminAuth = (c) => ({ uid: "admin1", token: { role: "admin", companyId: c } });
const setPin = (c, pin) => funcs.setEmployeePin.run({ data: { employeeId: "emp1", pin }, auth: adminAuth(c), rawRequest: {} });

test("PIN change: the old PIN is kept as a salted hash with server times; the same PIN adds nothing", async () => {
  const c = "q-hist-write";
  await seed(c);
  await setPin(c, PIN);
  assert.equal((await historyDoc(c).get()).exists, false);
  const before = Date.now();
  await setPin(c, "5678");
  const hist = (await historyDoc(c).get()).data();
  assert.equal(hist.entries.length, 1);
  const [e] = hist.entries;
  assert.ok(e.untilMs >= before && e.untilMs <= Date.now());
  assert.equal(hist.lastChangeMs, e.untilMs);
  assert.ok(typeof e.salt === "string" && e.hash.length === 64);
  assert.ok(!JSON.stringify(hist).includes(PIN) && !JSON.stringify(hist).includes("5678"));
  await setPin(c, "9012");
  const two = (await historyDoc(c).get()).data();
  assert.equal(two.entries.length, 2);
  assert.equal(two.entries[1].fromMs, e.untilMs);
});

test("queued: PIN changed after the punch was made -> syncs at its own time, oldPinAccepted, not a wrong PIN", async () => {
  const c = "q-hist-old";
  await seed(c);
  const madeMs = Date.now() - HOUR;
  await setPin(c, "5678");
  const res = await queuedPunch(c, "in", madeMs);
  assert.equal(res.status, "in");
  const [ev] = await events(c);
  assert.equal(ev.timestamp.toMillis(), madeMs);
  assert.equal(ev.queued, true);
  assert.equal(ev.oldPinAccepted, true);
  assert.equal((await failDoc(c).get()).exists, false);
  assert.equal((await alertsOf(c, "syncWrongPin")).length, 0);
  // The new PIN on a later punch: a normal punch, no marker.
  await queuedPunch(c, "out", Date.now() - MIN, { pin: "5678" });
  const out = (await events(c)).find((x) => x.type === "out");
  assert.equal(out.oldPinAccepted, undefined);
});

test("queued: old PIN on a punch made AFTER the change -> recorded, pinCheckFailed, counted, photo kept", async (t) => {
  const c = "q-hist-after";
  await seed(c);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-29T15:00:00Z") });
  const changeMs = Date.now();
  await setPin(c, "5678");
  t.mock.timers.tick(10 * MIN);
  const requestId = randomUUID();
  const res = await queuedPunch(c, "in", changeMs + 5 * MIN, { requestId });
  assert.deepEqual(res.captureIssues, ["pinCheckFailed"]);
  assert.equal((await events(c)).length, 1);
  assert.equal((await failDoc(c).get()).data().failures.length, 1);
  assert.ok(!deleted.includes(`companies/${c}/clockEvents/emp1/${requestId}.jpg`));
});

test("queued: PIN changed twice while offline -> each punch is checked against the PIN of its own time", async (t) => {
  const c = "q-hist-twice";
  await seed(c);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-29T15:00:00Z") });
  const T0 = Date.now();
  await setPin(c, "5678");
  t.mock.timers.tick(HOUR);
  await setPin(c, "9012");
  t.mock.timers.tick(HOUR);
  assert.deepEqual((await queuedPunch(c, "in", T0 - 30 * MIN)).captureIssues, []);
  assert.deepEqual((await queuedPunch(c, "out", T0 + 30 * MIN)).captureIssues, ["pinCheckFailed"]);
  assert.deepEqual((await queuedPunch(c, "in", T0 + 40 * MIN, { pin: "5678" })).captureIssues, []);
  assert.deepEqual((await queuedPunch(c, "out", T0 + 90 * MIN, { pin: "5678" })).captureIssues, ["pinCheckFailed"]);
  assert.deepEqual((await queuedPunch(c, "in", T0 + 100 * MIN, { pin: "9012" })).captureIssues, []);
  const evs = await events(c);
  assert.equal(evs.length, 5);
  assert.deepEqual(evs.filter((x) => x.oldPinAccepted).length, 2);
  assert.equal((await failDoc(c).get()).data().failures.length, 2);
});

test("queued: old PIN fails the check when the phone clock was set back; the current PIN passes", async () => {
  const c = "q-hist-clockoff";
  await seed(c);
  const madeMs = Date.now() - HOUR;
  await setPin(c, "5678");
  // expectedAtMs 10 min after the phone's time = the clock was set back.
  const bad = await queuedPunch(c, "in", madeMs, { extra: { expectedAtMs: madeMs + 10 * MIN } });
  assert.deepEqual(bad.captureIssues, ["pinCheckFailed"]);
  const c2 = "q-hist-clockoff2";
  await seed(c2);
  await setPin(c2, "5678");
  const res = await queuedPunch(c2, "in", madeMs, { pin: "5678", extra: { expectedAtMs: madeMs + 10 * MIN } });
  assert.equal(res.status, "in");
  assert.deepEqual(res.captureIssues, []);
  const [ev] = await events(c2);
  assert.equal(ev.phoneClockOff, true);
  assert.equal(ev.oldPinAccepted, undefined);
});

test("queued fast sync: the server's time decides which PIN was right", async () => {
  const c = "q-hist-fast";
  await seed(c);
  await setPin(c, "5678");
  // The phone claims an hour ago, but the punch waited only 30 s: made after the change.
  const bad = await queuedPunch(c, "in", Date.now() - HOUR, { extra: { waitMs: 30 * 1000 } });
  assert.deepEqual(bad.captureIssues, ["pinCheckFailed"]);

  const c2 = "q-hist-fast2";
  await seed(c2);
  await setPin(c2, "5678");
  // Waited 90 s and the change was moments ago: made before it.
  const res = await queuedPunch(c2, "in", Date.now() - 90 * 1000, { extra: { waitMs: 90 * 1000 } });
  assert.equal(res.status, "in");
  const [ev] = await events(c2);
  assert.equal(ev.oldPinAccepted, true);
  assert.equal(ev.queued, undefined, "a fast sync still looks like an online punch");
});

test("online punch: only the current PIN, the old one is a normal wrong PIN", async () => {
  const c = "q-hist-online";
  await seed(c);
  await setPin(c, "5678");
  await assert.rejects(punch(c, "in"), (err) => reasonIs("wrongPin")(err) && err.details.attemptsLeft === 2);
  assert.equal((await punch(c, "in", { pin: "5678" })).status, "in");
});

// ===================== trigger: late punch into an approved timesheet =====================

async function approveShift(c, clockInId) {
  await db.doc(`companies/${c}/timesheetApprovals/${clockInId}`).set({ status: "approved" }, { merge: true });
}

test("trigger: queued clock out into an APPROVED timesheet alerts the admin; it stays approved", async () => {
  const c = "q-approved";
  await seed(c);
  const now = Date.now();
  const rIn = await queuedPunch(c, "in", now - 5 * HOUR);
  await runTrigger(c, rIn.eventId);
  await approveShift(c, rIn.eventId);
  const rOut = await queuedPunch(c, "out", now - HOUR);
  await runTrigger(c, rOut.eventId);
  const alerts = await alertsOf(c, "syncedLateApproved");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].eventId, rOut.eventId);
  assert.equal((await db.doc(`companies/${c}/timesheetApprovals/${rIn.eventId}`).get()).data().status, "approved");
});

test("trigger: a QUICK queued punch (no Synced late tag) into an approved timesheet still alerts", async () => {
  const c = "q-approved-quick";
  await seed(c);
  const rIn = await queuedPunch(c, "in", Date.now() - 5 * HOUR);
  await runTrigger(c, rIn.eventId);
  await approveShift(c, rIn.eventId);
  const rOut = await queuedPunch(c, "out", Date.now() - 10 * 1000);
  const ev = await runTrigger(c, rOut.eventId);
  assert.equal(ev.queued, true);
  assert.equal(ev.syncedLate, undefined);
  assert.equal((await alertsOf(c, "syncedLateApproved")).length, 1);
});

test("trigger: queued punch into a PENDING timesheet, or an online one into an approved one, makes no alert", async () => {
  const c = "q-approved-no";
  await seed(c);
  const now = Date.now();
  const rIn = await queuedPunch(c, "in", now - 5 * HOUR);
  await runTrigger(c, rIn.eventId);
  const rBs = await queuedPunch(c, "breakStart", now - 4 * HOUR);
  await runTrigger(c, rBs.eventId);
  assert.equal((await alertsOf(c, "syncedLateApproved")).length, 0);
  await approveShift(c, rIn.eventId);
  const rBe = await punch(c, "breakEnd");
  await runTrigger(c, rBe.eventId);
  assert.equal((await alertsOf(c, "syncedLateApproved")).length, 0);
});

// ===================== fast sync + phoneClockOff =====================

const near = (a, b, ms = 3000) => Math.abs(a - b) <= ms;

test("fast: a queued punch sent within 2 min gets server time minus the wait and looks online", async () => {
  const c = "q-fast";
  await seed(c);
  const before = Date.now();
  const r = await queuedPunch(c, "in", before - 3000, { extra: { waitMs: 3000 } });
  assert.ok(near(r.timestampMs, before - 3000));
  assert.ok(typeof r.serverNowMs === "number" && near(r.serverNowMs, Date.now()));
  await queuedPunch(c, "breakStart", Date.now() - 500, { extra: { waitMs: 500 } });
  const evs = await events(c);
  for (const e of evs) {
    assert.equal(e.queued, undefined);
    assert.equal(e.syncedLate, undefined);
    assert.equal(e.phoneClockOff, undefined);
  }
});

test("fast: phone clock set back 1 h (or 25 h) -> server time, phoneClockOff", async () => {
  const c = "q-fast-clock";
  await seed(c);
  const r = await queuedPunch(c, "in", Date.now() - HOUR, { extra: { waitMs: 2000 } });
  assert.ok(near(r.timestampMs, Date.now() - 2000));
  const r2 = await queuedPunch(c, "breakStart", Date.now() - 25 * HOUR, { extra: { waitMs: 1000 } });
  assert.ok(near(r2.timestampMs, Date.now() - 1000));
  const evs = await events(c);
  assert.deepEqual(evs.map((e) => [e.phoneClockOff, e.queued]), [[true, undefined], [true, undefined]]);
});

test("fast: a wait over 2 min is a normal queued punch (phone time, queued)", async () => {
  const c = "q-fast-over";
  await seed(c);
  const at = Date.now() - 3 * MIN;
  const r = await queuedPunch(c, "in", at, { extra: { waitMs: 3 * MIN } });
  assert.equal(r.timestampMs, at);
  const [e] = await events(c);
  assert.equal(e.queued, true);
  assert.equal(e.phoneClockOff, undefined);
});

test("fast: right after a punch into an approved timesheet makes no alert (same as online)", async () => {
  const c = "q-fast-approved";
  await seed(c);
  const rIn = await queuedPunch(c, "in", Date.now() - 5 * HOUR);
  await runTrigger(c, rIn.eventId);
  await approveShift(c, rIn.eventId);
  const rOut = await queuedPunch(c, "out", Date.now() - 2000, { extra: { waitMs: 2000 } });
  const ev = await runTrigger(c, rOut.eventId);
  assert.equal(ev.queued, undefined);
  assert.equal((await alertsOf(c, "syncedLateApproved")).length, 0);
});

// T15: clock set back 1 h, punch offline, app killed (no waitMs), clock
// fixed, synced 20 min later. The phone's expected time (last server time
// + uptime) is 1 h after the punch's phone time -> flagged.
test("expected time: phone time 2+ min EARLIER than expected -> phoneClockOff (slow sync, app killed)", async () => {
  const c = "q-expected";
  await seed(c);
  const realAt = Date.now() - 20 * MIN;
  const phoneAt = realAt - HOUR;
  const err = await queuedPunch(c, "in", phoneAt, { extra: { expectedAtMs: realAt } }).catch((e) => e);
  // An hour+ in the past is still inside the 24 h window, so it lands.
  assert.ok(!(err instanceof Error), err && err.message);
  const [e] = await events(c);
  assert.equal(e.timestamp.toMillis(), phoneAt);
  assert.equal(e.queued, true);
  assert.equal(e.syncedLate, true);
  assert.equal(e.phoneClockOff, true);
});

test("expected time: phone time later than expected (phone slept), or within 2 min, is not flagged", async () => {
  const c = "q-expected-ok";
  await seed(c);
  // Uptime paused while the phone slept: expected lags 30 min behind.
  await queuedPunch(c, "in", Date.now() - 10 * MIN, { extra: { expectedAtMs: Date.now() - 40 * MIN } });
  await queuedPunch(c, "breakStart", Date.now() - 5 * MIN, { extra: { expectedAtMs: Date.now() - 5 * MIN + 90 * 1000 } });
  await queuedPunch(c, "breakEnd", Date.now() - 2 * MIN);
  const evs = await events(c);
  assert.deepEqual(evs.map((e) => e.phoneClockOff), [undefined, undefined, undefined]);
});

test("fast/expected: bad input (wait without a queued time, negative wait)", async () => {
  const c = "q-fast-bad";
  await seed(c);
  await assert.rejects(punch(c, "breakStart", { extra: { waitMs: 100 } }), reasonIs("invalid"));
  await assert.rejects(punch(c, "breakStart", { extra: { expectedAtMs: Date.now() } }), reasonIs("invalid"));
  await assert.rejects(queuedPunch(c, "breakStart", Date.now(), { extra: { waitMs: -1 } }), reasonIs("invalid"));
});

test("PIN check answers with the server time", async () => {
  const c = "q-pin-time";
  await seed(c);
  const r = await callPunch(c, { action: "in", requestId: randomUUID(), pin: PIN, checkPinOnly: true });
  assert.equal(r.pinOk, true);
  assert.ok(near(r.serverNowMs, Date.now()));
});

// ===================== Punch capture fix (12/06): WHO + WHEN is enough =====================

const attach = (c, requestId, auth = employeeAuth(c)) => funcs.attachClockPhoto.run({ data: { requestId }, auth, rawRequest: {} });

test("capture fix: queued clock in with no PIN -> recorded, pinNotVerified, no wrong-PIN count", async () => {
  const c = "cf-nopin";
  await seed(c);
  const requestId = randomUUID();
  const photoPath = `companies/${c}/clockEvents/emp1/${requestId}.jpg`;
  addPhoto(photoPath);
  const res = await callPunch(c, { action: "in", requestId, photoPath, queuedAtMs: Date.now() - HOUR, captureIssues: ["pinNotVerified"] });
  assert.equal(res.status, "in");
  assert.deepEqual(res.captureIssues, ["pinNotVerified"]);
  assert.equal((await failDoc(c).get()).exists, false);
  assert.ok(res.photoUrl);
  const [alert] = await alertsOf(c, "punchCorruption");
  assert.match(alert.message, /PIN couldn't be checked/);
  assert.doesNotMatch(alert.message, /wrong|misconduct|fraud/i);
});

test("capture fix: a LIVE clock in still needs its PIN and photo", async () => {
  const c = "cf-live";
  await seed(c);
  const requestId = randomUUID();
  await assert.rejects(callPunch(c, { action: "in", requestId, photoPath: `companies/${c}/clockEvents/emp1/${requestId}.jpg` }), reasonIs("invalid"));
  await assert.rejects(callPunch(c, { action: "in", requestId, pin: PIN }), reasonIs("invalid"));
  // A live wrong PIN still removes its photo (the employee retakes it).
  const rid = randomUUID();
  await assert.rejects(punch(c, "in", { pin: "0000", requestId: rid }), reasonIs("wrongPin"));
  assert.ok(deleted.includes(`companies/${c}/clockEvents/emp1/${rid}.jpg`));
});

test("capture fix: queued clock in with no photo (upload failed) -> recorded, photoUploadFailed; attachClockPhoto adds it later", async () => {
  const c = "cf-upload";
  await seed(c);
  const requestId = randomUUID();
  const res = await callPunch(c, { action: "in", requestId, pin: PIN, queuedAtMs: Date.now() - 20 * MIN, captureIssues: ["photoUploadFailed"] });
  assert.deepEqual(res.captureIssues, ["photoUploadFailed"]);
  assert.equal(res.photoUrl, null);
  // Not uploaded yet: the phone is told to try again.
  await assert.rejects(attach(c, requestId), reasonIs("noPhoto"));
  // Uploaded long after: no age limit for an attach.
  addPhoto(`companies/${c}/clockEvents/emp1/${requestId}.jpg`, { ageMs: 2 * HOUR });
  assert.deepEqual(await attach(c, requestId), { status: "attached" });
  const d = (await evDoc(c, requestId).get()).data();
  assert.ok(d.photoUrl);
  assert.equal(d.captureIssues, undefined);
  assert.ok(d.photoAttachedLateAtMs > 0);
  // Never replaces a photo that's there.
  assert.deepEqual(await attach(c, requestId), { status: "already" });
});

test("capture fix: attachClockPhoto keeps non-photo issues, refuses someone else's punch, flags a damaged file", async () => {
  const c = "cf-attach-more";
  await seed(c);
  const requestId = randomUUID();
  await callPunch(c, { action: "in", requestId, queuedAtMs: Date.now() - 20 * MIN });
  assert.deepEqual((await evDoc(c, requestId).get()).data().captureIssues, ["photoUploadFailed", "pinNotVerified"]);
  await assert.rejects(attach(c, requestId, { uid: "uid2", token: { role: "employee", companyId: c, employeeId: "emp2" } }));
  addPhoto(`companies/${c}/clockEvents/emp1/${requestId}.jpg`, { contentType: "text/plain" });
  assert.deepEqual(await attach(c, requestId), { status: "corrupted" });
  assert.deepEqual((await evDoc(c, requestId).get()).data().captureIssues, ["imageCorrupted", "pinNotVerified"]);
  addPhoto(`companies/${c}/clockEvents/emp1/${requestId}.jpg`);
  assert.deepEqual(await attach(c, requestId), { status: "attached" });
  assert.deepEqual((await evDoc(c, requestId).get()).data().captureIssues, ["pinNotVerified"]);
  await assert.rejects(attach(c, randomUUID()), reasonIs("noEvent"));
});

test("capture fix: queued photo uploaded 10+ min before the punch synced -> kept, photoTooOld; a damaged one -> imageCorrupted", async () => {
  const c = "cf-photo-old";
  await seed(c);
  const rid = randomUUID();
  const photoPath = `companies/${c}/clockEvents/emp1/${rid}.jpg`;
  addPhoto(photoPath, { ageMs: 30 * MIN });
  const res = await callPunch(c, { action: "in", requestId: rid, pin: PIN, photoPath, queuedAtMs: Date.now() - 40 * MIN });
  assert.deepEqual(res.captureIssues, ["photoTooOld"]);
  assert.ok(res.photoUrl, "the punch's own photo stays on it");
  const rid2 = randomUUID();
  const photoPath2 = `companies/${c}/clockEvents/emp1/${rid2}.jpg`;
  addPhoto(photoPath2, { size: 0 });
  const res2 = await callPunch(c, { action: "out", requestId: rid2, pin: PIN, photoPath: photoPath2, queuedAtMs: Date.now() - 5 * MIN });
  assert.deepEqual(res2.captureIssues, ["imageCorrupted"]);
  assert.equal(res2.photoUrl, null);
  assert.ok(!deleted.includes(photoPath2));
});

test("capture fix: inactive employee's queued punch -> recorded, employeeInactive; a live one is still refused", async () => {
  const c = "cf-inactive";
  await seed(c, { employee: { active: false } });
  const res = await queuedPunch(c, "in", Date.now() - HOUR);
  assert.deepEqual(res.captureIssues, ["employeeInactive"]);
  await assert.rejects(punch(c, "out"), reasonIs("inactive"));
});

test("capture fix: unlinked login (WHO unconfirmed) -> NOT recorded, photo kept, admin told once", async () => {
  const c = "cf-unlinked";
  await seed(c, { employee: { linkedUserId: "someoneElse" } });
  const requestId = randomUUID();
  for (let i = 0; i < 2; i++) {
    await assert.rejects(queuedPunch(c, "in", Date.now() - HOUR, { requestId }), reasonIs("wrongAccount"));
  }
  assert.equal((await events(c)).length, 0);
  assert.ok(!deleted.includes(`companies/${c}/clockEvents/emp1/${requestId}.jpg`));
  const held = await alertsOf(c, "punchCorruption");
  assert.equal(held.length, 1);
  assert.match(held[0].message, /saved on the device but couldn't be recorded/);
});
