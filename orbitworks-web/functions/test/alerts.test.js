// Cloud Functions behavior tests for alert generation + push (Phase 4).
// Runs the REAL compiled functions (lib/) against the Firestore emulator
// (no mocking of Firestore itself) - only expo-server-sdk's network call
// is stubbed, so no test ever hits Expo's real push service. Triggers are
// invoked via their exported `.run(event)` (the raw handler), duck-typing
// the minimal event shape the handler actually reads (event.data.data(),
// event.params) rather than firebase-functions-test's mock-CloudEvent
// machinery, which expects plain serializable field maps it can encode to
// a Firestore proto - awkward for hand-built fixtures.
process.env.GCLOUD_PROJECT = "orbitworks-func-test";
// Port must match firebase.json's emulators.firestore.port.
process.env.FIRESTORE_EMULATOR_HOST = "localhost:8090";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Expo } = require("expo-server-sdk");
const admin = require("firebase-admin");

// Stub the real network call everywhere in this process - tests control
// what it returns per-case by reassigning this before each call.
let sendPushImpl = async (messages) => messages.map(() => ({ status: "ok" }));
Expo.prototype.sendPushNotificationsAsync = async (messages) => sendPushImpl(messages);

const funcs = require("../lib/index.js");
const alertsModule = require("../lib/alerts.js");
const pushSendModule = require("../lib/pushSend.js");
const { db } = require("../lib/shared.js");

async function clearFirestore() {
  await fetch(
    `http://localhost:8090/emulator/v1/projects/${process.env.GCLOUD_PROJECT}/databases/(default)/documents`,
    { method: "DELETE" }
  );
}

function setFlags({ alertsFeed, pushEnabled, testCompanyIds }) {
  if (alertsFeed === undefined) delete process.env.ALERTS_FEED_ENABLED;
  else process.env.ALERTS_FEED_ENABLED = String(alertsFeed);
  if (pushEnabled === undefined) delete process.env.PUSH_NOTIFICATIONS_ENABLED;
  else process.env.PUSH_NOTIFICATIONS_ENABLED = String(pushEnabled);
  if (testCompanyIds === undefined) delete process.env.TEST_COMPANY_IDS;
  else process.env.TEST_COMPANY_IDS = testCompanyIds;
}

async function seedCompany(companyId, overrides = {}) {
  await db.collection("companies").doc(companyId).set({
    businessHours: { open: "08:00", close: "17:00" },
    attendanceRules: { gracePeriodMinutes: 0 },
    weeklyOvertimeThreshold: 40,
    alerts: {
      maxHoursWarning: true,
      maxHoursThreshold: 8,
      overtimeWarning: true,
      missedClockOutAlert: true,
      missedClockOutMinutes: 30,
      maxBreakWarning: true,
      maxBreakMinutes: 15,
      lateClockInAlert: true,
      earlyClockOutAlert: true,
    },
    ...overrides,
  });
}

async function seedEmployee(companyId, employeeId) {
  await db.collection("companies").doc(companyId).collection("employees").doc(employeeId).set({
    name: "Test Employee",
    active: true,
  });
}

// A real admin.firestore.Timestamp, not a duck-typed fake - it gets
// written into Firestore as occurredAt, so it must be encodable.
function lateClockInEvent({ employeeId, minutesLate, dateStr = "2026-06-15" }) {
  const hh = String(8 + Math.floor(minutesLate / 60)).padStart(2, "0");
  const mm = String(minutesLate % 60).padStart(2, "0");
  const ts = new Date(`${dateStr}T${hh}:${mm}:00-05:00`);
  return {
    employeeId,
    employeeName: "Jordan",
    siteId: null,
    siteName: null,
    type: "in",
    timestamp: admin.firestore.Timestamp.fromDate(ts),
  };
}

// seedCompany's default businessHours.close is 17:00 - minutesEarly is how
// far before that the clock-out lands.
function earlyClockOutEvent({ employeeId, minutesEarly, dateStr = "2026-06-15" }) {
  const totalMinutes = 17 * 60 - minutesEarly;
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const mm = String(totalMinutes % 60).padStart(2, "0");
  const ts = new Date(`${dateStr}T${hh}:${mm}:00-05:00`);
  return {
    employeeId,
    employeeName: "Jordan",
    siteId: null,
    siteName: null,
    type: "out",
    timestamp: admin.firestore.Timestamp.fromDate(ts),
  };
}

async function countAlerts(companyId) {
  const snap = await db.collection("companies").doc(companyId).collection("alerts").get();
  return snap.size;
}

function fakeClockEventDoc(data) {
  return { data: () => data };
}

test.beforeEach(async () => {
  await clearFirestore();
  setFlags({});
  sendPushImpl = async (messages) => messages.map(() => ({ status: "ok" }));
});

test("kill switch OFF: no alert doc, no push", async () => {
  const companyId = "c1";
  await seedCompany(companyId);
  setFlags({ alertsFeed: false, pushEnabled: true });

  await alertsModule.checkLateClockIn(companyId, "evt1", lateClockInEvent({ employeeId: "e1", minutesLate: 20 }));

  assert.equal(await countAlerts(companyId), 0);
});

// TEST_COMPANY_IDS was removed (2026-11-14). A value left over in a
// functions/.env.<project> file must not limit alerts to any company.
test("leftover TEST_COMPANY_IDS value is ignored: every company gets alerts", async () => {
  const allowedCompanyId = "c1-allowed";
  const otherCompanyId = "c1-other";
  await seedCompany(allowedCompanyId);
  await seedCompany(otherCompanyId);
  setFlags({ alertsFeed: true, pushEnabled: false, testCompanyIds: `${allowedCompanyId}, some-other-id` });

  await alertsModule.checkLateClockIn(
    allowedCompanyId,
    "evt1",
    lateClockInEvent({ employeeId: "e1", minutesLate: 20 })
  );
  await alertsModule.checkLateClockIn(
    otherCompanyId,
    "evt2",
    lateClockInEvent({ employeeId: "e1", minutesLate: 20 })
  );

  assert.equal(await countAlerts(allowedCompanyId), 1);
  assert.equal(await countAlerts(otherCompanyId), 1);
});

test("no TEST_COMPANY_IDS at all: alerts still fire", async () => {
  const companyId = "c1-unrestricted";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkLateClockIn(companyId, "evt1", lateClockInEvent({ employeeId: "e1", minutesLate: 20 }));

  assert.equal(await countAlerts(companyId), 1);
});

test("alert toggle off on web: no alert for that type", async () => {
  const companyId = "c2";
  await seedCompany(companyId, {
    alerts: {
      lateClockInAlert: false,
      maxHoursWarning: true,
      maxHoursThreshold: 8,
      overtimeWarning: true,
      missedClockOutAlert: true,
      missedClockOutMinutes: 30,
      maxBreakWarning: true,
      maxBreakMinutes: 15,
      earlyClockOutAlert: true,
    },
  });
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkLateClockIn(companyId, "evt1", lateClockInEvent({ employeeId: "e1", minutesLate: 20 }));

  assert.equal(await countAlerts(companyId), 0);
});

test("lateClockIn fires once with the right reason", async () => {
  const companyId = "c3";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkLateClockIn(companyId, "evt1", lateClockInEvent({ employeeId: "e1", minutesLate: 20 }));

  const snap = await db.collection("companies").doc(companyId).collection("alerts").get();
  assert.equal(snap.size, 1);
  const alert = snap.docs[0].data();
  assert.equal(alert.alertType, "lateClockIn");
  assert.equal(alert.message, "Clocked in late");
});

test("earlyClockOut fires once with the right reason", async () => {
  const companyId = "c3-early";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkEarlyClockOut(companyId, "evt1", earlyClockOutEvent({ employeeId: "e1", minutesEarly: 20 }));

  const snap = await db.collection("companies").doc(companyId).collection("alerts").get();
  assert.equal(snap.size, 1);
  const alert = snap.docs[0].data();
  assert.equal(alert.alertType, "earlyClockOut");
  assert.equal(alert.message, "Clocked out early");
});

test("earlyClockOut does not fire for a clock-out at/after close", async () => {
  const companyId = "c3-not-early";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkEarlyClockOut(companyId, "evt1", earlyClockOutEvent({ employeeId: "e1", minutesEarly: 0 }));

  assert.equal(await countAlerts(companyId), 0);
});

test("clockedInOutsideGeofence fires once with distance in the message", async () => {
  const companyId = "c3-geo";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkOutsideGeofence(
    companyId,
    "evt1",
    { type: "in", employeeId: "e1", employeeName: "Jordan", timestamp: admin.firestore.Timestamp.now() },
    { applicable: true, status: "outside", distanceM: 150 },
    { siteId: "site1", siteName: "Main St" }
  );

  const snap = await db.collection("companies").doc(companyId).collection("alerts").get();
  assert.equal(snap.size, 1);
  const alert = snap.docs[0].data();
  assert.equal(alert.alertType, "clockedInOutsideGeofence");
  assert.equal(alert.siteId, "site1");
  assert.match(alert.message, /^Clocked in .* from Main St$/);
});

test("clockedInOutsideGeofence does not fire when geofencing isn't applicable", async () => {
  const companyId = "c3-geo-na";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkOutsideGeofence(
    companyId,
    "evt1",
    { type: "in", employeeId: "e1", employeeName: "Jordan", timestamp: admin.firestore.Timestamp.now() },
    { applicable: false, status: null, distanceM: null },
    { siteId: null, siteName: null }
  );

  assert.equal(await countAlerts(companyId), 0);
});

test("clockedInOutsideGeofence respects its own alert toggle", async () => {
  const companyId = "c3-geo-off";
  await seedCompany(companyId, {
    alerts: {
      lateClockInAlert: true,
      maxHoursWarning: true,
      maxHoursThreshold: 8,
      overtimeWarning: true,
      missedClockOutAlert: true,
      missedClockOutMinutes: 30,
      maxBreakWarning: true,
      maxBreakMinutes: 15,
      earlyClockOutAlert: true,
      clockedInOutsideGeofence: false,
    },
  });
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkOutsideGeofence(
    companyId,
    "evt1",
    { type: "in", employeeId: "e1", employeeName: "Jordan", timestamp: admin.firestore.Timestamp.now() },
    { applicable: true, status: "outside", distanceM: 150 },
    { siteId: "site1", siteName: "Main St" }
  );

  assert.equal(await countAlerts(companyId), 0);
});

test("siteMismatch fires once with the right message", async () => {
  const companyId = "c3-mismatch";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkSiteMismatch(
    companyId,
    "evt1",
    { type: "in", employeeId: "e1", employeeName: "Jordan", timestamp: admin.firestore.Timestamp.now() },
    true,
    { siteId: "site1", siteName: "Main St" }
  );

  const snap = await db.collection("companies").doc(companyId).collection("alerts").get();
  assert.equal(snap.size, 1);
  const alert = snap.docs[0].data();
  assert.equal(alert.alertType, "siteMismatch");
  assert.equal(alert.siteId, "site1");
  assert.match(alert.message, /^Clocked in at Main St/);
});

test("siteMismatch does not fire when there's no mismatch", async () => {
  const companyId = "c3-mismatch-none";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkSiteMismatch(
    companyId,
    "evt1",
    { type: "in", employeeId: "e1", employeeName: "Jordan", timestamp: admin.firestore.Timestamp.now() },
    false,
    { siteId: "site1", siteName: "Main St" }
  );

  assert.equal(await countAlerts(companyId), 0);
});

test("siteMismatch respects its own alert toggle", async () => {
  const companyId = "c3-mismatch-off";
  await seedCompany(companyId, {
    alerts: {
      lateClockInAlert: true,
      maxHoursWarning: true,
      maxHoursThreshold: 8,
      overtimeWarning: true,
      missedClockOutAlert: true,
      missedClockOutMinutes: 30,
      maxBreakWarning: true,
      maxBreakMinutes: 15,
      earlyClockOutAlert: true,
      siteMismatchWarning: false,
    },
  });
  setFlags({ alertsFeed: true, pushEnabled: false });

  await alertsModule.checkSiteMismatch(
    companyId,
    "evt1",
    { type: "in", employeeId: "e1", employeeName: "Jordan", timestamp: admin.firestore.Timestamp.now() },
    true,
    { siteId: "site1", siteName: "Main St" }
  );

  assert.equal(await countAlerts(companyId), 0);
});

test("retried/replayed event produces exactly one alert and one push", async () => {
  const companyId = "c4";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: true });
  await db.collection("companies").doc(companyId).collection("pushTokens").doc("dev1").set({
    deviceId: "dev1",
    token: "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
    platform: "ios",
    notificationsEnabled: true,
  });

  let pushCallCount = 0;
  sendPushImpl = async (messages) => {
    pushCallCount++;
    return messages.map(() => ({ status: "ok" }));
  };

  const evt = lateClockInEvent({ employeeId: "e1", minutesLate: 20 });
  await alertsModule.checkLateClockIn(companyId, "evt1", evt);
  await alertsModule.checkLateClockIn(companyId, "evt1", evt); // replay

  assert.equal(await countAlerts(companyId), 1);
  assert.equal(pushCallCount, 1);
});

test("push send forced to throw: alert doc still written, no exception escapes", async () => {
  const companyId = "c5";
  await seedCompany(companyId);
  await seedEmployee(companyId, "e1");
  setFlags({ alertsFeed: true, pushEnabled: true });
  sendPushImpl = async () => {
    throw new Error("simulated Expo outage");
  };

  const fakeEvent = {
    data: fakeClockEventDoc(lateClockInEvent({ employeeId: "e1", minutesLate: 20 })),
    params: { companyId, eventId: "evt-push-fail" },
  };

  await assert.doesNotReject(funcs.onClockEventCreated.run(fakeEvent));
  assert.equal(await countAlerts(companyId), 1);
});

test("alert generation forced to throw: clock event still completes (lastEventType still updated)", async () => {
  const companyId = "c6";
  await seedCompany(companyId);
  await seedEmployee(companyId, "e1");
  setFlags({ alertsFeed: true, pushEnabled: false });

  const original = alertsModule.checkLateClockIn;
  alertsModule.checkLateClockIn = async () => {
    throw new Error("simulated alert generation crash");
  };
  try {
    const fakeEvent = {
      data: fakeClockEventDoc(lateClockInEvent({ employeeId: "e1", minutesLate: 20 })),
      params: { companyId, eventId: "evt-alert-fail" },
    };
    await assert.doesNotReject(funcs.onClockEventCreated.run(fakeEvent));

    const empSnap = await db.collection("companies").doc(companyId).collection("employees").doc("e1").get();
    assert.equal(empSnap.data().lastEventType, "in");
  } finally {
    alertsModule.checkLateClockIn = original;
  }
});

test("missing/garbage input: skipped silently, no throw, no alert", async () => {
  await assert.doesNotReject(alertsModule.checkLateClockIn("", "evt1", lateClockInEvent({ employeeId: "e1", minutesLate: 20 })));
  await assert.doesNotReject(alertsModule.checkLateClockIn("nonexistent-company", "evt1", lateClockInEvent({ employeeId: "e1", minutesLate: 20 })));
  await assert.doesNotReject(
    alertsModule.checkLateClockIn("c7", "evt1", { type: "in", employeeId: "", timestamp: admin.firestore.Timestamp.now() })
  );
  assert.equal(await countAlerts("c7"), 0);
});

test("stale push token (DeviceNotRegistered) is removed", async () => {
  const companyId = "c8";
  await db.collection("companies").doc(companyId).collection("pushTokens").doc("stale-dev").set({
    deviceId: "stale-dev",
    token: "ExponentPushToken[staleeeeeeeeeeeeeeeeee]",
    platform: "ios",
    notificationsEnabled: true,
  });
  setFlags({ pushEnabled: true });
  sendPushImpl = async (messages) =>
    messages.map(() => ({ status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } }));

  await pushSendModule.sendPushForAlert({
    id: "alert1",
    companyId,
    alertType: "lateClockIn",
    message: "test",
  });

  const tokenSnap = await db.collection("companies").doc(companyId).collection("pushTokens").doc("stale-dev").get();
  assert.equal(tokenSnap.exists, false);
});

test("breakTooLong fires via the periodic sweep", async () => {
  const companyId = "c9";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  const now = Date.now();
  await db.collection("companies").doc(companyId).collection("clockEvents").add({
    employeeId: "e1",
    employeeName: "Sam",
    siteId: null,
    siteName: null,
    type: "in",
    timestamp: admin.firestore.Timestamp.fromDate(new Date(now - 3 * 60 * 60 * 1000)),
  });
  await db.collection("companies").doc(companyId).collection("clockEvents").add({
    employeeId: "e1",
    employeeName: "Sam",
    siteId: null,
    siteName: null,
    type: "breakStart",
    timestamp: admin.firestore.Timestamp.fromDate(new Date(now - 20 * 60 * 1000)), // 20 min ago, over the 15m default limit
  });

  await funcs.checkPeriodicAlerts.run({});

  const snap = await db
    .collection("companies")
    .doc(companyId)
    .collection("alerts")
    .where("alertType", "==", "breakTooLong")
    .get();
  assert.equal(snap.size, 1);
});

test("leftover TEST_COMPANY_IDS value is ignored by the periodic sweep too", async () => {
  const companyId = "c9-not-in-list";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false, testCompanyIds: "some-other-company" });

  const now = Date.now();
  await db.collection("companies").doc(companyId).collection("clockEvents").add({
    employeeId: "e1",
    employeeName: "Sam",
    siteId: null,
    siteName: null,
    type: "in",
    timestamp: admin.firestore.Timestamp.fromDate(new Date(now - 3 * 60 * 60 * 1000)),
  });
  await db.collection("companies").doc(companyId).collection("clockEvents").add({
    employeeId: "e1",
    employeeName: "Sam",
    siteId: null,
    siteName: null,
    type: "breakStart",
    timestamp: admin.firestore.Timestamp.fromDate(new Date(now - 20 * 60 * 1000)),
  });

  await funcs.checkPeriodicAlerts.run({});

  const snap = await db
    .collection("companies")
    .doc(companyId)
    .collection("alerts")
    .where("alertType", "==", "breakTooLong")
    .get();
  assert.equal(snap.size, 1);
});

// Max Hours counts the open shift from its clock-in (Phase 7: an overnight
// shift counts too). These tests freeze Date at a fixed Chicago time so
// they never depend on the real clock. 2026-10-21 is a plain CDT (UTC-5)
// weekday - no daylight-saving change.
async function runMaxHoursSweep(t, { companyId, nowChicago, clockInChicago, extraEvents = [], ids = false }) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(`${nowChicago}-05:00`).getTime() });
  await seedCompany(companyId); // defaults include maxHoursThreshold: 8
  setFlags({ alertsFeed: true, pushEnabled: false });
  const add = (type, chicago) =>
    db.collection("companies").doc(companyId).collection("clockEvents").add({
      employeeId: "e1",
      employeeName: "Sam",
      siteId: null,
      siteName: null,
      type,
      timestamp: admin.firestore.Timestamp.fromDate(new Date(`${chicago}-05:00`)),
    });
  await add("in", clockInChicago);
  for (const [type, chicago] of extraEvents) await add(type, chicago);

  await funcs.checkPeriodicAlerts.run({});

  const snap = await db.collection("companies").doc(companyId).collection("alerts").where("alertType", "==", "maxHours").get();
  return ids ? snap.docs.map((d) => d.id).sort() : snap.size;
}

test("maxHours fires via the periodic sweep - before 9am Chicago (fake clock)", async (t) => {
  // 08:45, clocked in at 00:30 the same day = 8h15m, over the 8h default.
  const count = await runMaxHoursSweep(t, {
    companyId: "c10",
    nowChicago: "2026-10-21T08:45:00",
    clockInChicago: "2026-10-21T00:30:00",
  });
  assert.equal(count, 1);
});

test("maxHours fires via the periodic sweep - after 9am Chicago (fake clock)", async (t) => {
  // 15:00, clocked in at 06:00 the same day = 9h.
  const count = await runMaxHoursSweep(t, {
    companyId: "c10b",
    nowChicago: "2026-10-21T15:00:00",
    clockInChicago: "2026-10-21T06:00:00",
  });
  assert.equal(count, 1);
});

test("Phase 7: maxHours counts an overnight shift from its clock-in, keyed to the clock-in day (fake clock)", async (t) => {
  // 08:30, clocked in at 23:30 the day before = 9h. Used to be skipped.
  const ids = await runMaxHoursSweep(t, {
    companyId: "c10c",
    nowChicago: "2026-10-21T08:30:00",
    clockInChicago: "2026-10-20T23:30:00",
    ids: true,
  });
  assert.deepEqual(ids, ["max-e1-2026-10-20"]);
});

test("Phase 7: overnight shift with a break after midnight - break time not counted, under 8h = no alert", async (t) => {
  // 23:30 -> 07:00 is 7.5h, minus a 1h break = 6.5h worked.
  const count = await runMaxHoursSweep(t, {
    companyId: "c10d",
    nowChicago: "2026-10-21T07:00:00",
    clockInChicago: "2026-10-20T23:30:00",
    extraEvents: [
      ["breakStart", "2026-10-21T02:00:00"],
      ["breakEnd", "2026-10-21T03:00:00"],
    ],
  });
  assert.equal(count, 0);
});

test("Phase 7: day shift keeps exactly the old alert id, and a second sweep adds nothing", async (t) => {
  // Same id the pre-Phase-7 code made (max-{employeeId}-{today}), so no
  // supervisor alert re-fires after the deploy.
  const ids = await runMaxHoursSweep(t, {
    companyId: "c10e",
    nowChicago: "2026-10-21T15:00:00",
    clockInChicago: "2026-10-21T06:00:00",
    extraEvents: [
      ["breakStart", "2026-10-21T11:00:00"],
      ["breakEnd", "2026-10-21T11:15:00"],
    ],
    ids: true,
  });
  assert.deepEqual(ids, ["max-e1-2026-10-21"]);
  await funcs.checkPeriodicAlerts.run({});
  const again = await db.collection("companies").doc("c10e").collection("alerts").where("alertType", "==", "maxHours").get();
  assert.equal(again.size, 1);
});

test("Phase 7: a clocked-out shift gets no maxHours", async (t) => {
  const count = await runMaxHoursSweep(t, {
    companyId: "c10f",
    nowChicago: "2026-10-21T18:00:00",
    clockInChicago: "2026-10-21T06:00:00",
    extraEvents: [["out", "2026-10-21T16:00:00"]],
  });
  assert.equal(count, 0);
});

// Phase 7: the supervisor push must look exactly as it did before the
// sendExpoMessages refactor - same fields, same audience filter.
test("Phase 7: supervisor push message unchanged after the refactor (fields, enabled-only, malformed skipped)", async () => {
  const companyId = "c-push-shape";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: true });
  const tokens = db.collection("companies").doc(companyId).collection("pushTokens");
  await tokens.doc("on").set({ deviceId: "on", token: "ExponentPushToken[onnnnnnnnnnnnnnnnnnnnn]", platform: "ios", notificationsEnabled: true });
  await tokens.doc("off").set({ deviceId: "off", token: "ExponentPushToken[offfffffffffffffffffff]", platform: "ios", notificationsEnabled: false });
  await tokens.doc("bad").set({ deviceId: "bad", token: "garbage", platform: "ios", notificationsEnabled: true });
  const sent = [];
  sendPushImpl = async (messages) => {
    sent.push(...messages);
    return messages.map(() => ({ status: "ok" }));
  };

  await alertsModule.checkLateClockIn(companyId, "evt-shape", lateClockInEvent({ employeeId: "e1", minutesLate: 20 }));

  const alertId = "late-e1-2026-06-15";
  assert.deepEqual(sent, [
    {
      to: "ExponentPushToken[onnnnnnnnnnnnnnnnnnnnn]",
      title: "Late Clock-In",
      body: "Clocked in late",
      data: { alertId, alertType: "lateClockIn" },
    },
  ]);
  // A good ticket never removes a token.
  assert.equal((await tokens.get()).size, 3);
});

test("Phase 7: supervisor push - one chunk failing never throws and keeps every token", async () => {
  const companyId = "c-push-chunk";
  setFlags({ pushEnabled: true });
  await db.collection("companies").doc(companyId).collection("pushTokens").doc("d1").set({
    deviceId: "d1",
    token: "ExponentPushToken[d1111111111111111111111]",
    platform: "android",
    notificationsEnabled: true,
  });
  sendPushImpl = async () => {
    throw new Error("Expo down");
  };
  await assert.doesNotReject(
    pushSendModule.sendPushForAlert({ id: "a1", companyId, alertType: "maxHours", message: "m" })
  );
  assert.equal((await db.collection("companies").doc(companyId).collection("pushTokens").get()).size, 1);
});

test("missedClockOut fires via the periodic sweep", async () => {
  const companyId = "c11";
  await seedCompany(companyId);
  setFlags({ alertsFeed: true, pushEnabled: false });

  await db.collection("companies").doc(companyId).collection("clockEvents").add({
    employeeId: "e1",
    employeeName: "Sam",
    siteId: null,
    siteName: null,
    type: "in",
    timestamp: admin.firestore.Timestamp.fromDate(new Date(Date.now() - 30 * 60 * 60 * 1000)), // 30h ago - prior day, still "in"
  });

  await funcs.checkPeriodicAlerts.run({});

  const snap = await db
    .collection("companies")
    .doc(companyId)
    .collection("alerts")
    .where("alertType", "==", "missedClockOut")
    .get();
  assert.equal(snap.size, 1);
});


test("overtime fires via the periodic sweep", async () => {
  const companyId = "c13";
  await seedCompany(companyId, {
    weeklyOvertimeThreshold: 1, // low bar so a short seeded shift trips it
  });
  setFlags({ alertsFeed: true, pushEnabled: false });

  const now = Date.now();
  await db.collection("companies").doc(companyId).collection("clockEvents").add({
    employeeId: "e1",
    employeeName: "Sam",
    siteId: null,
    siteName: null,
    type: "in",
    timestamp: admin.firestore.Timestamp.fromDate(new Date(now - 3 * 60 * 60 * 1000)),
  });

  await funcs.checkPeriodicAlerts.run({});

  const snap = await db.collection("companies").doc(companyId).collection("alerts").where("alertType", "==", "overtime").get();
  assert.equal(snap.size, 1);
});

// Sync speed step 4 - lastEventType only moves forward in time.
function plainEvent({ employeeId, type, iso }) {
  return {
    employeeId,
    employeeName: "Jordan",
    siteId: null,
    siteName: null,
    type,
    source: "pin",
    timestamp: admin.firestore.Timestamp.fromDate(new Date(iso)),
  };
}
async function runCreated(companyId, eventId, data) {
  await funcs.onClockEventCreated.run({ data: fakeClockEventDoc(data), params: { companyId, eventId } });
}
async function employeeStatus(companyId, employeeId) {
  const snap = await db.collection("companies").doc(companyId).collection("employees").doc(employeeId).get();
  const d = snap.data();
  return { type: d.lastEventType, ms: d.lastEventTimestamp ? d.lastEventTimestamp.toMillis() : null };
}

test("ordering guard: an older event arriving late does not overwrite a newer lastEventType", async () => {
  const companyId = "order-late";
  await seedCompany(companyId);
  await seedEmployee(companyId, "e1");
  setFlags({ alertsFeed: false });

  await runCreated(companyId, "out-1700", plainEvent({ employeeId: "e1", type: "out", iso: "2026-10-29T17:00:00Z" }));
  await runCreated(companyId, "in-0800", plainEvent({ employeeId: "e1", type: "in", iso: "2026-10-29T08:00:00Z" }));

  const s = await employeeStatus(companyId, "e1");
  assert.equal(s.type, "out");
  assert.equal(s.ms, Date.parse("2026-10-29T17:00:00Z"));
});

test("ordering guard: events in order still update every time", async () => {
  const companyId = "order-normal";
  await seedCompany(companyId);
  await seedEmployee(companyId, "e1");
  setFlags({ alertsFeed: false });

  await runCreated(companyId, "a", plainEvent({ employeeId: "e1", type: "in", iso: "2026-10-29T08:00:00Z" }));
  assert.equal((await employeeStatus(companyId, "e1")).type, "in");
  await runCreated(companyId, "b", plainEvent({ employeeId: "e1", type: "breakStart", iso: "2026-10-29T12:00:00Z" }));
  assert.equal((await employeeStatus(companyId, "e1")).type, "breakStart");
  await runCreated(companyId, "c", plainEvent({ employeeId: "e1", type: "breakEnd", iso: "2026-10-29T12:30:00Z" }));
  await runCreated(companyId, "d", plainEvent({ employeeId: "e1", type: "out", iso: "2026-10-29T17:00:00Z" }));
  assert.equal((await employeeStatus(companyId, "e1")).type, "out");
});

test("ordering guard: two events for one employee landing at once end on the newer one", async () => {
  const companyId = "order-race";
  await seedCompany(companyId);
  await seedEmployee(companyId, "e1");
  setFlags({ alertsFeed: false });

  for (let i = 0; i < 5; i++) {
    await Promise.all([
      runCreated(companyId, `in-${i}`, plainEvent({ employeeId: "e1", type: "in", iso: `2026-10-2${i}T08:00:00Z` })),
      runCreated(companyId, `out-${i}`, plainEvent({ employeeId: "e1", type: "out", iso: `2026-10-2${i}T17:00:00Z` })),
    ]);
    assert.equal((await employeeStatus(companyId, "e1")).type, "out", `round ${i}`);
  }
});

test("ordering guard: employee with no stored timestamp (legacy doc) still updates", async () => {
  const companyId = "order-legacy";
  await seedCompany(companyId);
  await db.collection("companies").doc(companyId).collection("employees").doc("e1").set({
    name: "Legacy",
    active: true,
    lastEventType: "in",
  });
  setFlags({ alertsFeed: false });

  await runCreated(companyId, "x", plainEvent({ employeeId: "e1", type: "out", iso: "2026-10-29T17:00:00Z" }));
  assert.equal((await employeeStatus(companyId, "e1")).type, "out");
});

test("ordering guard: missing employee doc is skipped without throwing", async () => {
  const companyId = "order-noemp";
  await seedCompany(companyId);
  setFlags({ alertsFeed: false });
  await assert.doesNotReject(
    runCreated(companyId, "x", plainEvent({ employeeId: "ghost", type: "in", iso: "2026-10-29T08:00:00Z" }))
  );
});

test("ordering guard: compares and stores effective time (adjustedTimestamp ?? timestamp)", async () => {
  const companyId = "order-effective";
  await seedCompany(companyId);
  await seedEmployee(companyId, "e1");
  setFlags({ alertsFeed: false });

  // Raw timestamp says 08:00, but its effective (adjusted) time is 18:00.
  await runCreated(companyId, "out-adj", {
    ...plainEvent({ employeeId: "e1", type: "out", iso: "2026-10-29T08:00:00Z" }),
    adjustedTimestamp: admin.firestore.Timestamp.fromDate(new Date("2026-10-29T18:00:00Z")),
  });
  let s = await employeeStatus(companyId, "e1");
  assert.equal(s.type, "out");
  assert.equal(s.ms, Date.parse("2026-10-29T18:00:00Z"));

  // 12:00 is newer than the raw 08:00 but older than the effective 18:00 -> ignored.
  await runCreated(companyId, "in-1200", plainEvent({ employeeId: "e1", type: "in", iso: "2026-10-29T12:00:00Z" }));
  s = await employeeStatus(companyId, "e1");
  assert.equal(s.type, "out");

  // Effective time of the new event wins over its raw timestamp too.
  await runCreated(companyId, "in-adj", {
    ...plainEvent({ employeeId: "e1", type: "in", iso: "2026-10-29T07:00:00Z" }),
    adjustedTimestamp: admin.firestore.Timestamp.fromDate(new Date("2026-10-29T19:00:00Z")),
  });
  s = await employeeStatus(companyId, "e1");
  assert.equal(s.type, "in");
  assert.equal(s.ms, Date.parse("2026-10-29T19:00:00Z"));
});

// ---- Audit 12/02: companies swept 5 at a time, budget, rotation ----
test("periodic sweep: every company gets its alert when many run in parallel; budget 0 starts none", async () => {
  setFlags({ alertsFeed: true, pushEnabled: false });
  const ids = Array.from({ length: 12 }, (_, i) => `par-${String(i).padStart(2, "0")}`);
  const now = Date.now();
  for (const companyId of ids) {
    await seedCompany(companyId);
    const events = db.collection("companies").doc(companyId).collection("clockEvents");
    const base = { employeeId: "e1", employeeName: "Sam", siteId: null, siteName: null };
    await events.add({ ...base, type: "in", timestamp: admin.firestore.Timestamp.fromDate(new Date(now - 3 * 60 * 60 * 1000)) });
    await events.add({ ...base, type: "breakStart", timestamp: admin.firestore.Timestamp.fromDate(new Date(now - 20 * 60 * 1000)) });
  }
  const none = await alertsModule.checkPeriodicAlertsRun(now, 0);
  assert.equal(none.swept, 0);
  assert.ok(none.skipped >= ids.length);

  const res = await alertsModule.checkPeriodicAlertsRun(now);
  assert.equal(res.failed, 0);
  assert.equal(res.skipped, 0);
  for (const companyId of ids) {
    const snap = await db.collection("companies").doc(companyId).collection("alerts").where("alertType", "==", "breakTooLong").get();
    assert.equal(snap.size, 1, companyId);
  }
  // Running again (an overlapping / repeated run) never duplicates.
  await alertsModule.checkPeriodicAlertsRun(now);
  for (const companyId of ids) {
    const snap = await db.collection("companies").doc(companyId).collection("alerts").where("alertType", "==", "breakTooLong").get();
    assert.equal(snap.size, 1, companyId);
  }
});
