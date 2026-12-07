// Scheduling V1 Step 6 - server punch -> shift job matching
// (functions/src/shiftJobMatch.ts): onClockEventCreated saves shiftId +
// scheduledJobId on a clock-in, correct / reassign / site change and shift
// edits re-match it while pending, approval freezes the scheduled job, and
// approved hours never change. Real compiled functions on the Firestore
// emulator.
// Run (from functions/): firebase emulators:exec --only firestore "node --test test/shiftJobMatch.test.js"
process.env.GCLOUD_PROJECT = "orbitworks-shift-job-match-test";
process.env.FIRESTORE_EMULATOR_HOST = "localhost:8090";
process.env.REKOGNITION_ACCESS_KEY_ID = "test-access-key";
process.env.REKOGNITION_SECRET_ACCESS_KEY = "test-secret-key";
process.env.MAPBOX_TOKEN = "";
process.env.ALERTS_FEED_ENABLED = "false";
process.env.DEVICE_TRACKING_ENABLED = "false";
process.env.PUSH_NOTIFICATIONS_ENABLED = "false";

const test = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");

const funcs = require("../lib/index.js");
const { db } = require("../lib/shared.js");
const sjm = require("../lib/shiftJobMatch.js");

const P = process.env.GCLOUD_PROJECT;
const MIN = 60_000;
// Nov 2026 after Nov 1 = CST (UTC-6). Minutes from midnight -> ms.
const at = (day, minutes) => Date.parse(`2026-11-${String(day).padStart(2, "0")}T00:00:00-06:00`) + minutes * MIN;
const H = (h, m = 0) => h * 60 + m;
const ts = (ms) => admin.firestore.Timestamp.fromMillis(ms);

const ALL = { approveHours: true, employees: true, editPay: true, exportPayroll: true, analytics: true, billing: true, settings: true, invites: true, scheduling: true };
const NONE = Object.fromEntries(Object.keys(ALL).map((k) => [k, false]));

let n = 0;
async function freshCompany(extra = {}) {
  const c = `co${++n}`;
  const ref = db.collection("companies").doc(c);
  await ref.set({ name: c, timezone: "America/Chicago", overtimeEnabled: true, weeklyOvertimeThreshold: 40, dailyOvertimeThreshold: 8, overtimeMultiplier: 1.5, ...extra });
  await ref.collection("jobs").doc("main").set({ name: "Laborer", hourlyRate: 20, active: true });
  await ref.collection("jobs").doc("foreman").set({ name: "Foreman", hourlyRate: 30, active: true });
  await ref.collection("jobs").doc("driver").set({ name: "Driver", hourlyRate: 25, active: true });
  await ref.collection("employees").doc("e1").set({ name: "Juan", active: true, jobId: "main" });
  await ref.collection("employees").doc("e2").set({ name: "Ana", active: true, jobId: "main" });
  for (const s of ["siteA", "siteB", "siteC"]) await ref.collection("jobSites").doc(s).set({ name: s, active: true });
  await db.doc(`users/admin-${c}`).set({ role: "admin", companyId: c, name: "Admin", adminAccess: { level: "full", sites: "all", permissions: ALL } });
  return c;
}
const co = (c) => db.collection("companies").doc(c);
const adminAuth = (c) => ({ uid: `admin-${c}`, token: { role: "admin", companyId: c } });
const call = (fn, c, data, auth = adminAuth(c)) => funcs[fn].run({ data, auth, rawRequest: {} });

// A shift write + its trigger (onDocumentWritten, invoked like the other
// trigger tests via .run(event)).
async function writeShift(c, id, fields) {
  const ref = co(c).collection("shifts").doc(id);
  const beforeSnap = await ref.get();
  const before = beforeSnap.exists ? beforeSnap.data() : undefined;
  const after = fields === null ? undefined : { companyId: c, employeeId: "e1", siteId: "siteA", jobId: null, breakMin: 0, ...(before ?? {}), ...fields };
  if (after) await ref.set(after);
  else await ref.delete();
  await funcs.onShiftWritten.run({
    params: { companyId: c, shiftId: id },
    data: { before: { exists: !!before, data: () => before }, after: { exists: !!after, data: () => after } },
  });
}
const shift = (c, id, day, start, end, extra = {}) => writeShift(c, id, { day: `2026-11-${String(day).padStart(2, "0")}`, start, end, ...extra });

// A clock event write + onClockEventCreated.
async function punch(c, id, type, ms, extra = {}) {
  const ref = co(c).collection("clockEvents").doc(id);
  const data = { employeeId: "e1", employeeName: "Juan", siteId: "siteA", siteName: "siteA", type, source: "pin", createdByUid: "x", timestamp: ts(ms), ...extra };
  await ref.set(data);
  await funcs.onClockEventCreated.run({ params: { companyId: c, eventId: id }, data: { data: () => data, ref } });
}
const ev = async (c, id) => (await co(c).collection("clockEvents").doc(id).get()).data();
const approval = async (c, id) => (await co(c).collection("timesheetApprovals").doc(id).get()).data();
const match = async (c, id) => {
  const d = await ev(c, id);
  return [d.shiftId ?? null, d.scheduledJobId ?? null];
};
const locked = (e) => e.code === "failed-precondition";

test.before(async () => {
  await fetch(`http://localhost:8090/emulator/v1/projects/${P}/databases/(default)/documents`, { method: "DELETE" });
});

test("no shift -> main job: no shiftId / scheduledJobId written at all", async () => {
  const c = await freshCompany();
  await punch(c, "in1", "in", at(16, H(8)));
  const d = await ev(c, "in1");
  assert.equal("shiftId" in d, false);
  assert.equal("scheduledJobId" in d, false);
  assert.equal((await approval(c, "in1")).status, "pending");
});

test("a shift with a job: shiftId + its job; a shift with no job: shiftId + null (= main job)", async () => {
  const c = await freshCompany();
  await shift(c, "sh1", 16, H(8), H(16), { jobId: "foreman" });
  await shift(c, "sh2", 17, H(8), H(16), { jobId: null });
  await punch(c, "in1", "in", at(16, H(7, 55)));
  await punch(c, "in2", "in", at(17, H(8, 10)));
  assert.deepEqual(await match(c, "in1"), ["sh1", "foreman"]);
  assert.deepEqual(await match(c, "in2"), ["sh2", null]);
  // A non-"in" event is never matched.
  await punch(c, "out1", "out", at(16, H(16)));
  assert.equal("shiftId" in (await ev(c, "out1")), false);
});

test("overlapping shifts at two sites -> the punch's site; a third site -> the earlier shift", async () => {
  const c = await freshCompany();
  await shift(c, "early", 16, H(8), H(16), { siteId: "siteA", jobId: "foreman" });
  await shift(c, "late", 16, H(9), H(17), { siteId: "siteB", jobId: "driver" });
  await punch(c, "atB", "in", at(16, H(9)), { siteId: "siteB", siteName: "siteB" });
  await punch(c, "atC", "in", at(16, H(9, 30)), { employeeId: "e1", siteId: "siteC", siteName: "siteC" });
  assert.deepEqual(await match(c, "atB"), ["late", "driver"]);
  assert.deepEqual(await match(c, "atC"), ["early", "foreman"]);
});

test("back-to-back shifts -> the clock-in matches the first; nothing extra is written", async () => {
  const c = await freshCompany();
  await shift(c, "first", 16, H(8), H(12), { jobId: "foreman" });
  await shift(c, "second", 16, H(12), H(16), { jobId: "driver" });
  await punch(c, "in1", "in", at(16, H(7, 50)));
  await punch(c, "out1", "out", at(16, H(16)));
  assert.deepEqual(await match(c, "in1"), ["first", "foreman"]);
  assert.equal("shiftId" in (await ev(c, "out1")), false);
});

test("12/02: same day matches however early (61 min, 6 AM); the day before and after the end do not", async () => {
  const c = await freshCompany();
  await shift(c, "sh", 16, H(10), H(14), { jobId: "foreman" });
  await punch(c, "m60", "in", at(16, H(9)));
  await punch(c, "m61", "in", at(16, H(8, 59)), { employeeId: "e1" });
  await punch(c, "six", "in", at(16, H(6)));
  await punch(c, "prevDay", "in", at(15, H(23)));
  await punch(c, "end", "in", at(16, H(14)));
  await punch(c, "after", "in", at(16, H(14, 1)));
  assert.deepEqual(await match(c, "m60"), ["sh", "foreman"]);
  assert.deepEqual(await match(c, "m61"), ["sh", "foreman"]);
  assert.deepEqual(await match(c, "six"), ["sh", "foreman"]);
  assert.equal((await ev(c, "prevDay")).shiftId ?? null, null);
  assert.deepEqual(await match(c, "end"), ["sh", "foreman"]);
  assert.equal((await ev(c, "after")).shiftId, null);
});

test("12/02 Leila: 9:54 AM punch for an 11 AM - 5 PM shift -> matched, shiftCheck has the shift's times + site", async () => {
  const c = await freshCompany();
  await shift(c, "leila", 16, H(11), H(17), { siteId: "siteB" });
  await punch(c, "in1", "in", at(16, H(9, 54)), { siteId: "siteB", siteName: "siteB" });
  const d = await ev(c, "in1");
  assert.equal(d.shiftId, "leila");
  assert.deepEqual(d.shiftCheck, { kind: "shift", startMs: at(16, H(11)), endMs: at(16, H(17)), siteId: "siteB" });
});

test("12/02 shiftCheck: no shift while the company schedules -> {kind:none}; a company with no shifts -> nothing written", async () => {
  const c = await freshCompany();
  await shift(c, "other", 18, H(8), H(16), { employeeId: "e2" }); // someone else, 2 days later
  await punch(c, "in1", "in", at(16, H(8)));
  const d = await ev(c, "in1");
  assert.equal(d.shiftId, null);
  assert.deepEqual(d.shiftCheck, { kind: "none" });
  assert.equal(await sjm.rematchClockIn(c, "in1"), "unchanged");
  const c2 = await freshCompany();
  await punch(c2, "in1", "in", at(16, H(8)));
  assert.equal("shiftCheck" in (await ev(c2, "in1")), false);
  // A shift added afterwards -> the clock-in gets it (onShiftWritten).
  await shift(c2, "sh", 16, H(12), H(16), { siteId: "siteA" });
  assert.equal((await ev(c2, "in1")).shiftCheck.kind, "shift");
  // Soft-deleted -> back to "none" (the deleted shift doesn't count as scheduling either way,
  // but there are no other shifts -> null = no flag).
  await writeShift(c2, "sh", { deletedAt: ts(at(16, H(9))), deletedBy: "admin" });
  const after = await ev(c2, "in1");
  assert.equal(after.shiftId, null);
  assert.equal(after.shiftCheck, null);
});

test("overnight shift (day = start day, company time zone) + 60 min early across midnight", async () => {
  const c = await freshCompany();
  await shift(c, "night", 16, H(22), H(30), { jobId: "driver" }); // 10 PM -> 6 AM
  await shift(c, "dawn", 18, H(0, 30), H(6), { jobId: "foreman" }); // 12:30 AM Nov 18
  await punch(c, "in1", "in", at(17, H(5))); // 5 AM Nov 17, still in "night"
  await punch(c, "in2", "in", at(17, H(23, 45))); // 11:45 PM Nov 17 -> 45 min before "dawn"
  assert.deepEqual(await match(c, "in1"), ["night", "driver"]);
  assert.deepEqual(await match(c, "in2"), ["dawn", "foreman"]);
});

test("offline punch synced late (written now, punch time hours ago) -> matched by its punch time", async () => {
  const c = await freshCompany();
  await shift(c, "morning", 16, H(8), H(12), { jobId: "foreman" });
  await shift(c, "evening", 16, H(18), H(22), { jobId: "driver" });
  // Arrives during the evening shift, but it was punched at 8:05 AM.
  await punch(c, "late", "in", at(16, H(8, 5)), { queued: true, createdAt: ts(at(16, H(18, 30))) });
  assert.deepEqual(await match(c, "late"), ["morning", "foreman"]);
});

test("shift job changed while pending -> scheduledJobId follows; shift moved/deleted -> cleared; idempotent", async () => {
  const c = await freshCompany();
  await shift(c, "sh", 16, H(8), H(16), { jobId: "foreman" });
  await punch(c, "in1", "in", at(16, H(8)));
  assert.deepEqual(await match(c, "in1"), ["sh", "foreman"]);
  await writeShift(c, "sh", { jobId: "driver" });
  assert.deepEqual(await match(c, "in1"), ["sh", "driver"]);
  // Re-running changes nothing (no write when nothing changed).
  assert.equal(await sjm.rematchClockIn(c, "in1"), "unchanged");
  // Break-only edit: the trigger does nothing.
  await writeShift(c, "sh", { breakMin: 30 });
  assert.deepEqual(await match(c, "in1"), ["sh", "driver"]);
  // Moved to the next day: the 8 AM clock-in no longer matches (12/02: a
  // same-day afternoon shift still would - however early).
  await writeShift(c, "sh", { day: "2026-11-17" });
  assert.deepEqual(await match(c, "in1"), [null, null]);
  await writeShift(c, "sh", { day: "2026-11-16" });
  assert.deepEqual(await match(c, "in1"), ["sh", "driver"]);
  await writeShift(c, "sh", null);
  assert.deepEqual(await match(c, "in1"), [null, null]);
  // A new shift added after the punch picks it up.
  await shift(c, "sh2", 16, H(8), H(12), { jobId: "foreman" });
  assert.deepEqual(await match(c, "in1"), ["sh2", "foreman"]);
});

test("12/02 clock-out check: out at 3:40 PM of an 11-5 shift -> shiftCheck on the clock-out; lunch out then back in -> only the last out", async () => {
  const c = await freshCompany();
  await shift(c, "sh", 16, H(11), H(17), { siteId: "siteB" });
  await punch(c, "in1", "in", at(16, H(10, 50)), { siteId: "siteB", siteName: "siteB" });
  await punch(c, "out1", "out", at(16, H(15, 40)));
  assert.deepEqual((await ev(c, "out1")).shiftCheck, { kind: "shift", startMs: at(16, H(11)), endMs: at(16, H(17)), siteId: "siteB" });
  // Back after a break: out1 is no longer the end -> cleared; the new last out gets it.
  await punch(c, "in2", "in", at(16, H(16)));
  assert.equal((await ev(c, "out1")).shiftCheck, null);
  await punch(c, "out2", "out", at(16, H(16, 30)));
  assert.equal((await ev(c, "out2")).shiftCheck.kind, "shift");
  assert.equal((await ev(c, "out1")).shiftCheck, null);
});

test("12/02 clock-out check: no shift -> nothing written; shift added later / moved -> follows; approved -> frozen", async () => {
  const c = await freshCompany();
  await punch(c, "in1", "in", at(16, H(8)));
  await punch(c, "out1", "out", at(16, H(12)));
  assert.equal("shiftCheck" in (await ev(c, "out1")), false);
  await shift(c, "sh", 16, H(8), H(16));
  assert.equal((await ev(c, "out1")).shiftCheck.endMs, at(16, H(16)));
  await writeShift(c, "sh", { end: H(18) });
  assert.equal((await ev(c, "out1")).shiftCheck.endMs, at(16, H(18)));
  await co(c).collection("timesheetApprovals").doc("in1").set({ status: "approved" }, { merge: true });
  await writeShift(c, "sh", { end: H(17) });
  assert.equal((await ev(c, "out1")).shiftCheck.endMs, at(16, H(18)));
  // A session over before the shift starts ends no shift.
  const c2 = await freshCompany();
  await shift(c2, "sh", 16, H(9), H(17));
  await punch(c2, "in1", "in", at(16, H(6)));
  await punch(c2, "out1", "out", at(16, H(7)));
  assert.equal("shiftCheck" in (await ev(c2, "out1")), false);
});

test("soft delete: the clock-in is un-matched, the shift no longer matches new punches; helpers treat it as a delete", async () => {
  const c = await freshCompany();
  await shift(c, "sh", 16, H(8), H(16), { jobId: "foreman" });
  await punch(c, "in1", "in", at(16, H(8)));
  assert.deepEqual(await match(c, "in1"), ["sh", "foreman"]);
  await writeShift(c, "sh", { deletedAt: ts(at(16, H(9))), deletedBy: `admin-${c}`, deletedByName: "Admin" });
  assert.deepEqual(await match(c, "in1"), [null, null]);
  await punch(c, "in2", "in", at(16, H(12)));
  assert.deepEqual(await match(c, "in2"), [null, null]);
  const live = { employeeId: "e1", day: "2026-11-16", start: H(8), end: H(16) };
  assert.equal(sjm.shiftSpan("x", { ...live, deletedAt: ts(1) }, "America/Chicago"), null);
  assert.notEqual(sjm.shiftSpan("x", { ...live, deletedAt: null }, "America/Chicago"), null);
  assert.equal(sjm.shiftMatchFieldsChanged(live, { ...live, deletedAt: ts(1) }), true);
  assert.equal(sjm.shiftMatchFieldsChanged(live, { ...live }), false);
});

test("shift moved to another employee -> old clock-in cleared, the new employee's clock-in matched", async () => {
  const c = await freshCompany();
  await shift(c, "sh", 16, H(8), H(16), { jobId: "foreman" });
  await punch(c, "juanIn", "in", at(16, H(8)));
  await punch(c, "anaIn", "in", at(16, H(8, 15)), { employeeId: "e2", employeeName: "Ana" });
  assert.deepEqual(await match(c, "juanIn"), ["sh", "foreman"]);
  assert.equal((await ev(c, "anaIn")).shiftId ?? null, null);
  await writeShift(c, "sh", { employeeId: "e2" });
  assert.deepEqual(await match(c, "juanIn"), [null, null]);
  assert.deepEqual(await match(c, "anaIn"), ["sh", "foreman"]);
});

test("re-match after correctClockEvent, reassignClockEvent, reassignClockSession, assignSessionSite", async () => {
  const c = await freshCompany();
  await shift(c, "am", 16, H(8), H(12), { jobId: "foreman" });
  await shift(c, "pm", 16, H(14), H(18), { jobId: "driver" });
  await shift(c, "anaPm", 16, H(13), H(18), { employeeId: "e2", jobId: "foreman" });
  await shift(c, "bPm", 16, H(14), H(18), { siteId: "siteB", jobId: "foreman" });
  await punch(c, "in1", "in", at(16, H(8)));
  await punch(c, "out1", "out", at(16, H(11)));
  assert.deepEqual(await match(c, "in1"), ["am", "foreman"]);
  // Adjust time: 8 AM -> 1:45 PM (out moved after it first).
  await call("correctClockEvent", c, { eventId: "out1", newTimestamp: at(16, H(17)) });
  await call("correctClockEvent", c, { eventId: "in1", newTimestamp: at(16, H(13, 45)) });
  assert.deepEqual(await match(c, "in1"), ["pm", "driver"]);
  // Job site changed to B -> the overlapping shift at B.
  await call("assignSessionSite", c, { approvalId: "in1", eventIds: ["in1", "out1"], siteId: "siteB" });
  assert.deepEqual(await match(c, "in1"), ["bPm", "foreman"]);
  // Whole session to Ana -> her shift.
  await call("reassignClockSession", c, { clockInEventId: "in1", newEmployeeId: "e2" });
  assert.deepEqual(await match(c, "in1"), ["anaPm", "foreman"]);
  // Single event back to Juan -> his shifts again (site B -> bPm).
  await call("reassignClockEvent", c, { eventId: "in1", newEmployeeId: "e1" });
  assert.deepEqual(await match(c, "in1"), ["bPm", "foreman"]);
});

test("approval freezes the scheduled job (job + OT rate); explicit null = main job, never the scheduled one", async () => {
  const c = await freshCompany();
  await shift(c, "sh", 16, H(8), H(18), { jobId: "foreman" });
  await punch(c, "a", "in", at(16, H(8)));
  await punch(c, "a-out", "out", at(16, H(18)));
  await punch(c, "b", "in", at(17, H(8)));
  await shift(c, "sh17", 17, H(8), H(18), { jobId: "foreman" });
  await punch(c, "b-out", "out", at(17, H(18)));
  assert.deepEqual(await match(c, "b"), ["sh17", "foreman"]);

  // No jobId sent -> the scheduled job is frozen, OT priced at its rate.
  await call("setApprovalStatus", c, { eventId: "a", status: "approved" });
  let ap = await approval(c, "a");
  assert.equal(ap.jobId, "foreman");
  assert.equal(ap.jobName, "Foreman");
  assert.equal(ap.overtimeApplied.jobId, "foreman");
  assert.equal(ap.overtimeApplied.rate, 30);
  assert.equal(ap.overtimeApplied.overtimeMinutes, 120); // 10 h day, daily 8

  // Explicit null (the admin picked the main job) -> main job, main rate.
  await call("setApprovalStatus", c, { eventId: "b", status: "approved", jobId: null });
  ap = await approval(c, "b");
  assert.equal(ap.jobId, null);
  assert.equal(ap.overtimeApplied.jobId, "main");
  assert.equal(ap.overtimeApplied.rate, 20);
  assert.equal(ap.overtimeApplied.overtimeRate, 30);
});

test("bulk approve: no pick -> frozen scheduled job; an explicit null in jobIdByEventId -> main", async () => {
  const c = await freshCompany();
  await shift(c, "s16", 16, H(8), H(12), { jobId: "driver" });
  await shift(c, "s17", 17, H(8), H(12), { jobId: "driver" });
  await punch(c, "a", "in", at(16, H(8)));
  await punch(c, "a-out", "out", at(16, H(12)));
  await punch(c, "b", "in", at(17, H(8)));
  await punch(c, "b-out", "out", at(17, H(12)));
  await call("setApprovalStatusBulk", c, { eventIds: ["a", "b"], status: "approved", jobIdByEventId: { b: null } });
  const a = await approval(c, "a");
  const b = await approval(c, "b");
  assert.deepEqual([a.jobId, a.overtimeApplied.jobId, a.overtimeApplied.rate], ["driver", "driver", 25]);
  assert.deepEqual([b.jobId, b.overtimeApplied.jobId, b.overtimeApplied.rate], [null, "main", 20]);
});

test("a job kept on the approval doc wins over scheduledJobId at re-approval", async () => {
  const c = await freshCompany();
  await shift(c, "sh", 16, H(8), H(12), { jobId: "foreman" });
  await punch(c, "a", "in", at(16, H(8)));
  await punch(c, "a-out", "out", at(16, H(12)));
  await call("setApprovalStatus", c, { eventId: "a", status: "approved", jobId: "driver" });
  await call("setApprovalStatus", c, { eventId: "a", status: "pending" });
  await call("setApprovalStatus", c, { eventId: "a", status: "approved" });
  const ap = await approval(c, "a");
  assert.deepEqual([ap.jobId, ap.overtimeApplied.jobId, ap.overtimeApplied.rate], ["driver", "driver", 25]);
});

test("approved hours never change: correct / reassign / site / shift edit + delete leave clock-in and approval as they were", async () => {
  const c = await freshCompany();
  await shift(c, "sh", 16, H(8), H(16), { jobId: "foreman" });
  await shift(c, "anaSh", 16, H(8), H(16), { employeeId: "e2", jobId: "driver" });
  await punch(c, "in1", "in", at(16, H(8)));
  await punch(c, "out1", "out", at(16, H(16)));
  await call("setApprovalStatus", c, { eventId: "in1", status: "approved" });
  const before = await approval(c, "in1");
  const evBefore = await ev(c, "in1");
  assert.equal(before.jobId, "foreman");

  await assert.rejects(call("correctClockEvent", c, { eventId: "in1", newTimestamp: at(16, H(9)) }), locked);
  await assert.rejects(call("reassignClockEvent", c, { eventId: "in1", newEmployeeId: "e2" }), locked);
  await assert.rejects(call("reassignClockSession", c, { clockInEventId: "in1", newEmployeeId: "e2" }), locked);
  await assert.rejects(call("assignSessionSite", c, { approvalId: "in1", eventIds: ["in1", "out1"], siteId: "siteB" }), locked);
  await writeShift(c, "sh", { jobId: "driver" });
  await writeShift(c, "sh", { start: H(12), end: H(20) });
  assert.equal(await sjm.rematchClockIn(c, "in1"), "approved");
  await writeShift(c, "sh", null);

  const evAfter = await ev(c, "in1");
  assert.deepEqual([evAfter.shiftId, evAfter.scheduledJobId], [evBefore.shiftId, evBefore.scheduledJobId]);
  assert.deepEqual([evAfter.shiftId, evAfter.scheduledJobId], ["sh", "foreman"]);
  const after = await approval(c, "in1");
  assert.deepEqual(
    [after.status, after.jobId, after.jobName, after.overtimeApplied ?? null],
    [before.status, before.jobId, before.jobName, before.overtimeApplied ?? null]
  );
});

test("getShiftData 'schedule': a site-limited admin gets other-site sessions matched to a shift at their site (minimal fields only); 'shifts' doesn't", async () => {
  const c = await freshCompany();
  await db.doc(`users/limited-${c}`).set({
    role: "admin",
    companyId: c,
    name: "Limited",
    adminAccess: { level: "admin", sites: ["siteA"], permissions: { ...NONE, approveHours: true } },
  });
  const limited = { uid: `limited-${c}`, token: { role: "admin", companyId: c } };
  await shift(c, "shA", 16, H(8), H(16), { siteId: "siteA", jobId: "foreman" });
  await shift(c, "shB", 17, H(8), H(16), { siteId: "siteB" });
  // Worked the site A shift from site B (with a photo + comment that must not leak).
  await punch(c, "in1", "in", at(16, H(8)), { siteId: "siteB", siteName: "siteB", photoUrl: "https://x/p.jpg", employeeComment: "hi", location: null, source: "adminManual" });
  await punch(c, "out1", "out", at(16, H(16)), { siteId: "siteB", siteName: "siteB" });
  // A site B session for a site B shift: not theirs.
  await punch(c, "in2", "in", at(17, H(8)), { siteId: "siteB", siteName: "siteB" });
  await punch(c, "out2", "out", at(17, H(16)), { siteId: "siteB", siteName: "siteB" });
  assert.deepEqual(await match(c, "in1"), ["shA", "foreman"]);

  const range = { startMs: at(16, 0), endMs: at(18, 0), startDate: "2026-11-16", endDate: "2026-11-17" };
  const r = await call("getShiftData", c, { purpose: "schedule", ...range, want: { clockEvents: true, approvals: true } }, limited);
  assert.deepEqual(r.clockEvents, []);
  assert.deepEqual(r.approvals, []);
  assert.deepEqual(
    r.scheduleSessions.map((e) => [e.id, e.type, e.ms, e.siteId, e.shiftId]).sort(),
    [
      ["in1", "in", at(16, H(8)), "siteB", "shA"],
      ["out1", "out", at(16, H(16)), "siteB", null],
    ]
  );
  for (const e of r.scheduleSessions) assert.deepEqual(Object.keys(e).sort(), ["employeeId", "id", "ms", "shiftId", "siteId", "source", "systemOut", "type"]);
  const s = await call("getShiftData", c, { purpose: "shifts", ...range, want: { clockEvents: true } }, limited);
  assert.deepEqual(s.clockEvents, []);
  assert.equal(s.scheduleSessions, undefined);
  // A full admin gets no extra list (they already see everything).
  const full = await call("getShiftData", c, { purpose: "schedule", ...range, want: { clockEvents: true } });
  assert.equal(full.clockEvents.length, 4);
  assert.deepEqual(full.scheduleSessions, []);
});
