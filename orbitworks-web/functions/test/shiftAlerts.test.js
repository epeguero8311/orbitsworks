// Scheduling V1 Step 10 - shift alerts (functions/src/shiftAlerts.ts): late,
// no-show, left early. Real compiled functions on the Firestore emulator;
// only Expo's network call is stubbed.
// Run (from functions/): firebase emulators:exec --only firestore --project demo-orbitworks "node --test test/shiftAlerts.test.js"
process.env.GCLOUD_PROJECT = "orbitworks-shift-alerts-test";
process.env.FIRESTORE_EMULATOR_HOST = "localhost:8090";
process.env.REKOGNITION_ACCESS_KEY_ID = "test-access-key";
process.env.REKOGNITION_SECRET_ACCESS_KEY = "test-secret-key";
process.env.MAPBOX_TOKEN = "";
process.env.ALERTS_FEED_ENABLED = "true";
process.env.DEVICE_TRACKING_ENABLED = "false";
process.env.PUSH_NOTIFICATIONS_ENABLED = "true";

const test = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");
const { Expo } = require("expo-server-sdk");

let pushes = [];
Expo.prototype.sendPushNotificationsAsync = async (messages) => {
  pushes.push(...messages);
  return messages.map(() => ({ status: "ok" }));
};

const funcs = require("../lib/index.js");
const { db } = require("../lib/shared.js");
const SA = require("../lib/shiftAlerts.js");

const P = process.env.GCLOUD_PROJECT;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const H = (h, m = 0) => h * 60 + m;
// Nov 2026 after Nov 1 = CST (UTC-6).
const at = (day, minutes) => Date.parse(`2026-11-${String(day).padStart(2, "0")}T00:00:00-06:00`) + minutes * MIN;
const ts = (ms) => admin.firestore.Timestamp.fromMillis(ms);
const ON = { shiftLateAlert: true, shiftNoShowAlert: true, shiftLeftEarlyAlert: true };
// The old business-hours alerts are off unless a test turns them on.
const OLD_OFF = { lateClockInAlert: false, earlyClockOutAlert: false };

let n = 0;
async function freshCompany({ alerts = ON, grace = 5, extra = {} } = {}) {
  const c = `shiftAlertsCo${++n}`;
  const ref = db.collection("companies").doc(c);
  await ref.set({
    name: c,
    timezone: "America/Chicago",
    businessHours: { open: "08:00", close: "17:00" },
    attendanceRules: { gracePeriodMinutes: grace },
    alerts: { ...OLD_OFF, ...alerts },
    ...extra,
  });
  await ref.collection("employees").doc("e1").set({ name: "Juan", active: true });
  await ref.collection("employees").doc("e2").set({ name: "Ana", active: true });
  for (const s of ["siteA", "siteB"]) await ref.collection("jobSites").doc(s).set({ name: `Site ${s}`, active: true });
  await ref.collection("pushTokens").doc("d1").set({ token: "ExponentPushToken[abc]", notificationsEnabled: true });
  return c;
}
const co = (c) => db.collection("companies").doc(c);
const shift = (c, id, day, start, end, extra = {}) =>
  co(c).collection("shifts").doc(id).set({
    companyId: c,
    employeeId: "e1",
    siteId: "siteA",
    jobId: null,
    breakMin: 0,
    day: typeof day === "string" ? day : `2026-11-${String(day).padStart(2, "0")}`,
    start,
    end,
    ...extra,
  });
// Only the event doc (the trigger is tested separately below).
async function put(c, id, type, ms, extra = {}) {
  const data = { employeeId: "e1", employeeName: "Juan", siteId: "siteA", siteName: "Site siteA", type, source: "pin", createdByUid: "x", timestamp: ts(ms), ...extra };
  await co(c).collection("clockEvents").doc(id).set(data);
  return data;
}
async function punch(c, id, type, ms, extra = {}, nowMs = ms + 1000) {
  return SA.checkShiftPunch(c, id, await put(c, id, type, ms, extra), nowMs);
}
const sweep = async (c, nowMs) => SA.sweepShiftNoShows(c, (await co(c).get()).data(), nowMs);
const alerts = async (c) =>
  (await co(c).collection("alerts").get()).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.id < b.id ? -1 : 1));
const ids = async (c) => (await alerts(c)).map((a) => a.id);
const types = async (c) => (await alerts(c)).map((a) => a.alertType).sort();

test.before(async () => {
  await fetch(`http://localhost:8090/emulator/v1/projects/${P}/databases/(default)/documents`, { method: "DELETE" });
});
test.beforeEach(() => {
  pushes = [];
  process.env.ALERTS_FEED_ENABLED = "true";
});

// ---- no shift / toggles / flag ----

test("no shift = no alert (late, early, no-show)", async () => {
  const c = await freshCompany();
  assert.equal(await punch(c, "in1", "in", at(16, H(11))), false);
  assert.equal(await punch(c, "out1", "out", at(16, H(12))), false);
  await sweep(c, at(16, H(23)));
  assert.deepEqual(await ids(c), []);
  assert.equal(pushes.length, 0);
});

test("another employee's shift is not mine", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17), { employeeId: "e2" });
  assert.equal(await punch(c, "in1", "in", at(16, H(10))), false);
  assert.deepEqual(await ids(c), []);
});

test("toggles off / missing / not exactly true = no alert", async () => {
  for (const alertsMap of [
    {},
    { shiftLateAlert: false, shiftNoShowAlert: false, shiftLeftEarlyAlert: false },
    { shiftLateAlert: "true", shiftNoShowAlert: 1, shiftLeftEarlyAlert: null },
    // The old (removed) names never count.
    { lateEmployeeAlert: true, noShowAlert: true, leftEarlyAlert: true },
  ]) {
    const c = await freshCompany({ alerts: alertsMap });
    await shift(c, "s", 16, H(9), H(17));
    await shift(c, "ns", 17, H(9), H(17));
    assert.equal(await punch(c, "in1", "in", at(16, H(10))), false);
    assert.equal(await punch(c, "out1", "out", at(16, H(12))), false);
    await sweep(c, at(17, H(9, 20)));
    assert.deepEqual(await ids(c), [], JSON.stringify(alertsMap));
  }
});

test("each toggle only turns on its own alert", async () => {
  for (const [key, want] of [
    ["shiftLateAlert", "shiftlate-s"],
    ["shiftLeftEarlyAlert", "shiftleftearly-s"],
    ["shiftNoShowAlert", "shiftnoshow-ns"],
  ]) {
    const c = await freshCompany({ alerts: { [key]: true } });
    await shift(c, "s", 16, H(9), H(17));
    await shift(c, "ns", 17, H(9), H(17));
    await punch(c, "in1", "in", at(16, H(10)));
    await punch(c, "out1", "out", at(16, H(12)));
    await sweep(c, at(17, H(9, 20)));
    assert.deepEqual(await ids(c), [want]);
  }
});

test("alerts feed flag off = nothing", async () => {
  process.env.ALERTS_FEED_ENABLED = "false";
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  assert.equal(await punch(c, "in1", "in", at(16, H(10))), false);
  await funcs.checkShiftNoShows.run({});
  assert.deepEqual(await ids(c), []);
});

test("bad input never throws", async () => {
  for (const args of [
    ["", "e", { type: "in" }],
    ["nope", "e", { type: "in", employeeId: "e1", timestamp: ts(1) }],
    ["x", "e", {}],
    ["x", "e", undefined],
    ["x", "e", { type: "in", employeeId: 5 }],
  ]) {
    assert.equal(await SA.checkShiftPunch(...args), false);
  }
});

// ---- late ----

test("late: the alert, its text, its push; exactly at the grace limit = not late", async () => {
  const c = await freshCompany({ grace: 5 });
  await shift(c, "s", 16, H(9), H(17));
  assert.equal(await punch(c, "in1", "in", at(16, H(9, 5))), true);
  assert.deepEqual(await ids(c), []);
  const c2 = await freshCompany({ grace: 5 });
  await shift(c2, "s", 16, H(9), H(17));
  await punch(c2, "in1", "in", at(16, H(9, 12)));
  const [a] = await alerts(c2);
  assert.equal(a.id, "shiftlate-s");
  assert.equal(a.alertType, "shiftLate");
  assert.equal(a.severity, "warning");
  assert.equal(a.employeeName, "Juan");
  assert.equal(a.siteId, "siteA");
  assert.equal(a.siteName, "Site siteA");
  assert.equal(a.eventId, "in1");
  assert.equal(a.shiftId, "s");
  assert.equal(a.message, "Clocked in 12 min late for the 9:00 AM - 5:00 PM shift");
  assert.equal(a.occurredAt.toMillis(), at(16, H(9, 12)));
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].title, "Late for Shift");
  assert.equal(pushes[0].body, "Juan: Clocked in 12 min late for the 9:00 AM - 5:00 PM shift");
});

test("grace 0: one minute late fires; on time and early don't", async () => {
  for (const [m, want] of [
    [H(9, 1), ["shiftlate-s"]],
    [H(9), []],
    [H(8, 30), []],
  ]) {
    const c = await freshCompany({ grace: 0 });
    await shift(c, "s", 16, H(9), H(17));
    await punch(c, "in1", "in", at(16, m));
    assert.deepEqual(await ids(c), want);
  }
});

test("coming back later in the same shift is not late", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  await punch(c, "in1", "in", at(16, H(8, 55)));
  await put(c, "out1", "out", at(16, H(12)));
  assert.equal(await punch(c, "in2", "in", at(16, H(12, 30))), true);
  assert.deepEqual(await ids(c), []);
});

test("split shift: each shift gets its own late alert", async () => {
  const c = await freshCompany();
  await shift(c, "am", 16, H(9), H(12));
  await shift(c, "pm", 16, H(15), H(18));
  await punch(c, "in1", "in", at(16, H(9, 30)));
  await put(c, "out1", "out", at(16, H(12)));
  await punch(c, "in2", "in", at(16, H(15, 30)));
  assert.deepEqual(await ids(c), ["shiftlate-am", "shiftlate-pm"]);
});

test("overnight shift: late after midnight", async () => {
  const c = await freshCompany();
  await shift(c, "n", 16, H(22), H(30));
  await punch(c, "in1", "in", at(17, H(0, 30)));
  assert.equal((await alerts(c))[0].message, "Clocked in 2 h 30 min late for the 10:00 PM - 6:00 AM shift");
});

test("company time zone is used (New York)", async () => {
  const c = await freshCompany({ extra: { timezone: "America/New_York" } });
  await shift(c, "s", 16, H(9), H(17)); // 8:00 AM Central
  await punch(c, "in1", "in", at(16, H(8, 10)));
  assert.equal((await alerts(c))[0].message, "Clocked in 10 min late for the 9:00 AM - 5:00 PM shift");
});

test("24 h: a punch that arrives 24 h late never alerts, just under does", async () => {
  for (const [age, want] of [
    [DAY, []],
    [DAY - 1000, ["shiftlate-s"]],
  ]) {
    const c = await freshCompany();
    await shift(c, "s", 16, H(9), H(17));
    const ms = at(16, H(10));
    assert.equal(await punch(c, "in1", "in", ms, { source: "employeeApp", queued: true }, ms + age), true);
    assert.deepEqual(await ids(c), want);
  }
});

test("every punch source counts", async () => {
  for (const source of ["pin", "kiosk", "employeeApp", "adminManual", "tempLink", "supervisorOverride"]) {
    const c = await freshCompany();
    await shift(c, "s", 16, H(9), H(17));
    await punch(c, "in1", "in", at(16, H(10)), { source });
    assert.deepEqual(await ids(c), ["shiftlate-s"], source);
  }
});

// ---- left early ----

test("left early: default 15 - 15 min early is fine, 16 fires", async () => {
  for (const [m, want] of [
    [H(16, 45), []],
    [H(16, 44), ["shiftleftearly-s"]],
    [H(17, 30), []],
  ]) {
    const c = await freshCompany();
    await shift(c, "s", 16, H(9), H(17));
    await put(c, "in1", "in", at(16, H(9)));
    assert.equal(await punch(c, "out1", "out", at(16, m)), true);
    assert.deepEqual(await ids(c), want);
  }
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  await put(c, "in1", "in", at(16, H(9)));
  await punch(c, "out1", "out", at(16, H(15)));
  assert.equal((await alerts(c))[0].message, "Clocked out 2 h before the end of the 9:00 AM - 5:00 PM shift");
  assert.equal(pushes.at(-1).title, "Left Shift Early");
});

test("left early minutes setting; a bad stored value = 15", async () => {
  for (const [v, m, want] of [
    [0, H(16, 59), 1],
    [60, H(16, 0), 0],
    [60, H(15, 59), 1],
    ["x", H(16, 50), 0],
    [999, H(16, 40), 1],
  ]) {
    const c = await freshCompany({ alerts: { ...ON, shiftLeftEarlyMinutes: v } });
    await shift(c, "s", 16, H(9), H(17));
    await put(c, "in1", "in", at(16, H(9)));
    await punch(c, "out1", "out", at(16, m));
    assert.equal((await ids(c)).length, want, `${v} ${m}`);
  }
});

test("auto clock-out, deactivation and a closed stale session are never left early", async () => {
  for (const extra of [
    { source: "autoClockOut" },
    { source: "employeeDeactivated" },
    { source: "adminManual", note: "Auto-closed stale session from 2026-11-16 before clocking in today" },
  ]) {
    const c = await freshCompany();
    await shift(c, "s", 16, H(9), H(17));
    await put(c, "in1", "in", at(16, H(9)));
    assert.equal(await punch(c, "out1", "out", at(16, H(12)), extra), false);
    assert.deepEqual(await ids(c), []);
  }
});

test("one session over back-to-back shifts: only the shift they left early", async () => {
  const c = await freshCompany();
  await shift(c, "a", 16, H(9), H(13));
  await shift(c, "b", 16, H(13), H(17));
  await put(c, "in1", "in", at(16, H(9)));
  await punch(c, "out1", "out", at(16, H(15)));
  assert.deepEqual(await ids(c), ["shiftleftearly-b"]);
});

test("overnight shift: left early after midnight", async () => {
  const c = await freshCompany();
  await shift(c, "n", 16, H(22), H(30));
  await put(c, "in1", "in", at(16, H(22)));
  await punch(c, "out1", "out", at(17, H(3)));
  assert.deepEqual(await ids(c), ["shiftleftearly-n"]);
});

test("a clock-out with no clock-in, and breaks, do nothing", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  assert.equal(await punch(c, "out1", "out", at(16, H(12))), false);
  assert.equal(await punch(c, "b1", "breakStart", at(16, H(12))), false);
  assert.deepEqual(await ids(c), []);
});

// ---- no-show ----

test("no-show: at No clock-in after (default 15), not a minute before; push names the person", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  await sweep(c, at(16, H(9, 14)));
  assert.deepEqual(await ids(c), []);
  await sweep(c, at(16, H(9, 15)));
  const [a] = await alerts(c);
  assert.equal(a.id, "shiftnoshow-s");
  assert.equal(a.message, "No clock-in for the 9:00 AM - 5:00 PM shift");
  assert.equal(a.eventId, null);
  assert.equal(a.siteName, "Site siteA");
  assert.equal(pushes[0].title, "No-Show");
  assert.equal(pushes[0].body, "Juan: No clock-in for the 9:00 AM - 5:00 PM shift");
});

test("no-show: a soft-deleted shift never alerts", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17), { deletedAt: ts(at(16, H(8))), deletedBy: "x", deletedByName: "Admin" });
  await sweep(c, at(16, H(9, 30)));
  assert.deepEqual(await ids(c), []);
});

test("no-show uses the company's No clock-in after", async () => {
  const c = await freshCompany({ extra: { schedulingSettings: { noClockInAfterMin: 60 } } });
  await shift(c, "s", 16, H(9), H(17));
  await sweep(c, at(16, H(9, 59)));
  assert.deepEqual(await ids(c), []);
  await sweep(c, at(16, H(10)));
  assert.deepEqual(await ids(c), ["shiftnoshow-s"]);
});

test("no-show: worked shifts don't alert (already out, covered back-to-back, saved shiftId)", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  await put(c, "in1", "in", at(16, H(8, 10)));
  await put(c, "out1", "out", at(16, H(9, 10)));
  await sweep(c, at(16, H(9, 20)));
  assert.deepEqual(await ids(c), []);
  const c2 = await freshCompany();
  await shift(c2, "a", 16, H(9), H(13));
  await shift(c2, "b", 16, H(13), H(17));
  await put(c2, "in1", "in", at(16, H(9)));
  await sweep(c2, at(16, H(13, 20)));
  assert.deepEqual(await ids(c2), []);
  const c3 = await freshCompany();
  await shift(c3, "s", 16, H(9), H(17));
  await put(c3, "in1", "in", at(16, H(9)), { shiftId: "s" });
  await sweep(c3, at(16, H(9, 20)));
  assert.deepEqual(await ids(c3), []);
});

test("no-show: left before the shift started = still a no-show; other days' shifts ignored", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  await shift(c, "y", 15, H(9), H(17));
  await shift(c, "t", 17, H(9), H(17));
  await put(c, "in1", "in", at(16, H(6)));
  await put(c, "out1", "out", at(16, H(7)));
  await sweep(c, at(16, H(9, 20)));
  assert.deepEqual(await ids(c), ["shiftnoshow-s"]);
});

test("no-show: inactive or deleted employees don't alert; turning it on late doesn't flood", async () => {
  const c = await freshCompany();
  await co(c).collection("employees").doc("e1").update({ active: false });
  await shift(c, "s", 16, H(9), H(17));
  await shift(c, "gone", 16, H(9), H(17), { employeeId: "deleted" });
  await sweep(c, at(16, H(9, 20)));
  assert.deepEqual(await ids(c), []);
  const c2 = await freshCompany();
  await shift(c2, "s", 16, H(9), H(17));
  await sweep(c2, at(16, H(9, 46)));
  assert.deepEqual(await ids(c2), []);
});

test("no-show around midnight: an 11:50 PM shift and a 12:05 AM shift", async () => {
  const c = await freshCompany();
  await shift(c, "late", 16, H(23, 50), H(30));
  await shift(c, "early", 17, H(0, 5), H(8), { employeeId: "e2" });
  await sweep(c, at(17, H(0, 10)));
  await sweep(c, at(17, H(0, 20)));
  assert.deepEqual(await ids(c), ["shiftnoshow-early", "shiftnoshow-late"]);
});

test("the scheduled function reads only companies with the toggle on and isolates each one", async () => {
  const start = Date.now() - 20 * MIN;
  const day = new Date(start).toISOString().slice(0, 10);
  const mins = Math.floor((start - Date.parse(`${day}T00:00:00Z`)) / MIN);
  const badTz = await freshCompany({ extra: { timezone: "Not/AZone" } });
  const onC = await freshCompany({ extra: { timezone: "UTC" } });
  const offC = await freshCompany({ alerts: { shiftLateAlert: true }, extra: { timezone: "UTC" } });
  for (const c of [onC, offC, badTz]) await shift(c, "s", day, mins, mins + 120);
  await funcs.checkShiftNoShows.run({});
  assert.deepEqual(await ids(onC), ["shiftnoshow-s"]);
  assert.deepEqual(await ids(offC), []);
  assert.deepEqual(await ids(badTz), []);
});

// ---- once per shift ----

test("at most once per shift: retries, second punches, edits, moved days", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  for (let i = 0; i < 3; i++) await sweep(c, at(16, H(9, 15 + i * 5)));
  const data = await put(c, "in1", "in", at(16, H(9, 40)));
  await Promise.all([1, 2, 3].map(() => SA.checkShiftPunch(c, "in1", data, at(16, H(9, 41)))));
  for (const [i, m] of [
    [1, H(12)],
    [2, H(13)],
  ]) {
    await punch(c, `out${i}`, "out", at(16, m));
    await punch(c, `in${i + 1}`, "in", at(16, m + 30));
  }
  await punch(c, "outEnd", "out", at(16, H(17)));
  const all = ["shiftlate-s", "shiftleftearly-s", "shiftnoshow-s"];
  assert.deepEqual(await ids(c), all);
  assert.equal(pushes.length, 3);
  // Moved to another day: no second alert of any type.
  await co(c).collection("shifts").doc("s").update({ day: "2026-11-18" });
  await sweep(c, at(18, H(9, 20)));
  await punch(c, "inNext", "in", at(18, H(10)));
  await punch(c, "outNext", "out", at(18, H(11)));
  assert.deepEqual(await ids(c), all);
  assert.equal(pushes.length, 3);
});

test("re-matching (shift edited) never creates an alert", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(10), H(17));
  await punch(c, "in1", "in", at(16, H(10)));
  const before = (await co(c).collection("shifts").doc("s").get()).data();
  const after = { ...before, start: H(9) };
  await co(c).collection("shifts").doc("s").set(after);
  await funcs.onShiftWritten.run({
    params: { companyId: c, shiftId: "s" },
    data: { before: { data: () => before }, after: { data: () => after } },
  });
  assert.equal((await co(c).collection("clockEvents").doc("in1").get()).data().shiftId, "s");
  assert.deepEqual(await ids(c), []);
});

test("a late arrival after a no-show still gets its late alert", async () => {
  const c = await freshCompany();
  await shift(c, "s", 16, H(9), H(17));
  await sweep(c, at(16, H(9, 15)));
  await punch(c, "in1", "in", at(16, H(9, 45)));
  assert.deepEqual(await ids(c), ["shiftlate-s", "shiftnoshow-s"]);
});

// ---- through onClockEventCreated: no double alerts ----

// Business hours 00:00-23:59 make the old checks fire for almost any punch,
// so "skipped" is really the new code's doing.
const liveCompany = (alertsMap) =>
  freshCompany({
    alerts: { lateClockInAlert: true, earlyClockOutAlert: true, ...alertsMap },
    extra: { timezone: "UTC", businessHours: { open: "00:00", close: "23:59" } },
  });
async function shiftAtMs(c, id, startMs, lengthMin) {
  const day = new Date(startMs).toISOString().slice(0, 10);
  const start = Math.floor((startMs - Date.parse(`${day}T00:00:00Z`)) / MIN);
  await shift(c, id, day, start, start + lengthMin);
}
async function trigger(c, id, type, ms) {
  const data = await put(c, id, type, ms);
  const ref = co(c).collection("clockEvents").doc(id);
  await funcs.onClockEventCreated.run({ params: { companyId: c, eventId: id }, data: { data: () => data, ref } });
}
// Punch times in the last hours whose Central time is well inside the old
// checks' window.
const centralMin = (ms) => {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(ms)
    .split(":")
    .map(Number);
  return h * 60 + m;
};
let inMs = Math.floor(Date.now() / MIN) * MIN - 2 * 60 * MIN;
while (centralMin(inMs) < 10 || centralMin(inMs) > 1380) inMs -= 10 * MIN;
const outMs = inMs + 30 * MIN;

test("trigger: matched punch, toggles ON -> only the shift alerts", async () => {
  const c = await liveCompany(ON);
  await shiftAtMs(c, "s", inMs - 30 * MIN, 8 * 60);
  await trigger(c, "in1", "in", inMs);
  await trigger(c, "out1", "out", outMs);
  assert.deepEqual(await types(c), ["shiftLate", "shiftLeftEarly"]);
  assert.equal((await co(c).collection("clockEvents").doc("in1").get()).data().shiftId, "s");
});

test("trigger: matched and on time, toggle ON -> no late alert at all", async () => {
  const c = await liveCompany(ON);
  await shiftAtMs(c, "s", inMs, 8 * 60);
  await trigger(c, "in1", "in", inMs);
  assert.deepEqual(await ids(c), []);
});

test("trigger: toggles OFF -> exactly the old alerts, shift or not", async () => {
  const c = await liveCompany({});
  await shiftAtMs(c, "s", inMs - 30 * MIN, 8 * 60);
  await trigger(c, "in1", "in", inMs);
  await trigger(c, "out1", "out", outMs);
  assert.deepEqual(await types(c), ["earlyClockOut", "lateClockIn"]);
});

test("trigger: toggles ON but no shift -> exactly the old alerts", async () => {
  const c = await liveCompany(ON);
  await trigger(c, "in1", "in", inMs);
  await trigger(c, "out1", "out", outMs);
  assert.deepEqual(await types(c), ["earlyClockOut", "lateClockIn"]);
});

test("trigger: only Late ON -> the old early alert still works for the clock-out", async () => {
  const c = await liveCompany({ shiftLateAlert: true });
  await shiftAtMs(c, "s", inMs - 30 * MIN, 8 * 60);
  await trigger(c, "in1", "in", inMs);
  await trigger(c, "out1", "out", outMs);
  assert.deepEqual(await types(c), ["earlyClockOut", "shiftLate"]);
});

// ---- 12/06: early clock-in + left late (Overview only, never pushed) ----

const EXTRA = { shiftEarlyClockInAlert: true, shiftLeftLateAlert: true };

test("early clock-in: Early after (default 5) or more, text, no push, once per shift", async () => {
  const c = await freshCompany({ alerts: EXTRA });
  await shift(c, "s", 16, H(15), H(23));
  // Late / Left early toggles OFF: the return value stays false (old alerts keep working).
  assert.equal(await punch(c, "in1", "in", at(16, H(14, 45))), false);
  const [a] = await alerts(c);
  assert.equal(a.id, "shiftearlyin-s");
  assert.equal(a.alertType, "shiftEarlyClockIn");
  assert.equal(a.message, "Juan clocked in early by 15 min (shift 3:00 PM)");
  assert.equal(a.shiftId, "s");
  assert.equal(pushes.length, 0);
  // A second clock-in on the same shift never repeats it.
  await put(c, "out1", "out", at(16, H(14, 50)));
  await punch(c, "in2", "in", at(16, H(14, 52)));
  assert.deepEqual(await ids(c), ["shiftearlyin-s"]);
  // Exactly 5 = early, 4 = not.
  const c2 = await freshCompany({ alerts: EXTRA });
  await shift(c2, "s", 16, H(15), H(23));
  await punch(c2, "in1", "in", at(16, H(14, 56)));
  assert.deepEqual(await ids(c2), []);
  const c3 = await freshCompany({ alerts: EXTRA });
  await shift(c3, "s", 16, H(15), H(23));
  await punch(c3, "in1", "in", at(16, H(14, 55)));
  assert.deepEqual(await ids(c3), ["shiftearlyin-s"]);
});

test("early clock-in uses the Schedule setting Early after; toggle off = nothing", async () => {
  const c = await freshCompany({ alerts: EXTRA, extra: { schedulingSettings: { earlyClockInAfterMin: 30 } } });
  await shift(c, "s", 16, H(15), H(23));
  await punch(c, "in1", "in", at(16, H(14, 40)));
  assert.deepEqual(await ids(c), []);
  const c2 = await freshCompany({ alerts: EXTRA, extra: { schedulingSettings: { earlyClockInAfterMin: 30 } } });
  await shift(c2, "s", 16, H(15), H(23));
  await punch(c2, "in1", "in", at(16, H(14, 30)));
  assert.deepEqual(await ids(c2), ["shiftearlyin-s"]);
  const c3 = await freshCompany({ alerts: { shiftLeftLateAlert: true } });
  await shift(c3, "s", 16, H(15), H(23));
  await punch(c3, "in1", "in", at(16, H(14)));
  assert.deepEqual(await ids(c3), []);
});

test("left late: Left late after (default 15) or more, last clock-out only, text, no push", async () => {
  const c = await freshCompany({ alerts: EXTRA });
  await shift(c, "s", 16, H(9), H(17));
  await put(c, "in1", "in", at(16, H(9)));
  assert.equal(await punch(c, "out1", "out", at(16, H(17, 14))), false);
  assert.deepEqual(await ids(c), []);
  const c2 = await freshCompany({ alerts: EXTRA });
  await shift(c2, "s", 16, H(9), H(17));
  await put(c2, "in1", "in", at(16, H(9)));
  await punch(c2, "out1", "out", at(16, H(17, 20)));
  const [a] = await alerts(c2);
  assert.equal(a.id, "shiftleftlate-s");
  assert.equal(a.alertType, "shiftLeftLate");
  assert.equal(a.message, "Juan left late by 20 min (shift ends 5:00 PM)");
  assert.equal(pushes.length, 0);
  const c3 = await freshCompany({ alerts: EXTRA, extra: { schedulingSettings: { leftLateAfterMin: 30 } } });
  await shift(c3, "s", 16, H(9), H(17));
  await put(c3, "in1", "in", at(16, H(9)));
  await punch(c3, "out1", "out", at(16, H(17, 20)));
  assert.deepEqual(await ids(c3), []);
});

test("left late: auto clock-out, deactivation and a closed stale session never count", async () => {
  for (const extra of [
    { source: "autoClockOut" },
    { source: "employeeDeactivated" },
    { source: "adminManual", note: "Auto-closed stale session from 2026-11-16 before clocking in today" },
  ]) {
    const c = await freshCompany({ alerts: EXTRA });
    await shift(c, "s", 16, H(9), H(17));
    await put(c, "in1", "in", at(16, H(9)));
    assert.equal(await punch(c, "out1", "out", at(16, H(19)), extra), false);
    assert.deepEqual(await ids(c), []);
  }
});

test("early + left late with Late / Left early ON: return value and pushes unchanged", async () => {
  const c = await freshCompany({ alerts: { ...ON, ...EXTRA } });
  await shift(c, "s", 16, H(9), H(17));
  assert.equal(await punch(c, "in1", "in", at(16, H(8, 30))), true);
  assert.equal(await punch(c, "out1", "out", at(16, H(17, 30))), true);
  assert.deepEqual(await types(c), ["shiftEarlyClockIn", "shiftLeftLate"]);
  assert.equal(pushes.length, 0);
});

test("trigger: only the new toggles ON -> the old late / early alerts still fire", async () => {
  const c = await liveCompany(EXTRA);
  await shiftAtMs(c, "s", inMs - 30 * MIN, 8 * 60);
  await trigger(c, "in1", "in", inMs);
  await trigger(c, "out1", "out", outMs);
  assert.deepEqual(await types(c), ["earlyClockOut", "lateClockIn"]);
});
