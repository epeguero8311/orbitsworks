// Scheduling V1 Step 6 - firestore.rules: shiftId / scheduledJobId on clock
// events are server-only. A client may not set them on create or CHANGE /
// remove them on update; a write that leaves them as they are (a merge
// without them, a same-payload replay) still passes.
// Run (from functions/): firebase emulators:exec --only firestore "node --test test/shiftMatchRules.test.js"
//
// Client write paths: the supervisor app (setDoc merge, lib/queueSync.js)
// and the website admin (addDoc in useDashboardStatus). The employee app and
// the Kiosk never write clock events directly (callables, Admin SDK) - an
// employee token is refused outright, checked here too.
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { setDoc, doc, updateDoc, deleteField } = require("firebase/firestore");

const A = "companyA";
let testEnv;

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "orbitworks-shift-match-rules-test",
    firestore: {
      host: "localhost",
      port: 8090,
      rules: fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8"),
    },
  });
});
test.after(async () => testEnv.cleanup());

const SUP_UID = "sup-uid";
const T = new Date("2026-11-16T14:00:00Z");

function payload(localId, createdByUid = SUP_UID) {
  return {
    localId,
    employeeId: "emp1",
    employeeName: "Jordan",
    siteId: null,
    siteName: "Not specified",
    subcontractorId: null,
    subcontractorName: null,
    type: "in",
    source: "pin",
    photoPending: true,
    note: null,
    authorizedById: null,
    authorizedByName: null,
    reason: null,
    overrideEventId: null,
    deviceId: "3f0f6b8e-1c2d-4e5f-8a9b-0c1d2e3f4a5b",
    deviceNameSnapshot: null,
    createdByUid,
    clientTimestamp: T,
    timestamp: T,
    createdAt: T,
  };
}

const sup = () => testEnv.authenticatedContext(SUP_UID, { companyId: A, role: "supervisor", employeeId: "sup-emp" }).firestore();
const adm = () => testEnv.authenticatedContext("admin-uid", { companyId: A, role: "admin" }).firestore();
const own = () => testEnv.authenticatedContext("owner-uid", { companyId: A, role: "owner" }).firestore();
const emp = () => testEnv.authenticatedContext("emp-uid", { companyId: A, role: "employee", employeeId: "emp1" }).firestore();
const ev = (db, id) => doc(db, "companies", A, "clockEvents", id);

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "companies", A), { name: "A" });
    await setDoc(doc(db, "companies", A, "employees", "emp1"), { name: "Jordan", active: true, assignedSiteIds: [] });
    await setDoc(doc(db, "companies", A, "employees", "sup-emp"), { name: "Sam", active: true, isSupervisor: true, assignedSiteIds: [] });
    // A clock-in the server already matched to a shift.
    await setDoc(ev(db, "matched"), { ...payload("matched"), photoPending: false, shiftId: "shift1", scheduledJobId: "foreman" });
    await setDoc(ev(db, "adminIn"), { ...payload("adminIn", "admin-uid"), shiftId: "shift1", scheduledJobId: "foreman" });
  });
});

test("create: no client role may set shiftId or scheduledJobId", async () => {
  await assertFails(setDoc(ev(sup(), "s1"), { ...payload("s1"), shiftId: "shift1" }, { merge: true }));
  await assertFails(setDoc(ev(sup(), "s2"), { ...payload("s2"), scheduledJobId: "foreman" }, { merge: true }));
  await assertFails(setDoc(ev(sup(), "s3"), { ...payload("s3"), shiftId: null }, { merge: true }));
  await assertFails(setDoc(ev(adm(), "a1"), { ...payload("a1", "admin-uid"), shiftId: "shift1" }));
  await assertFails(setDoc(ev(own(), "o1"), { ...payload("o1", "owner-uid"), scheduledJobId: "foreman" }));
  await assertFails(setDoc(ev(emp(), "e1"), { ...payload("e1", "emp-uid"), shiftId: "shift1" }));
  // The same payloads without them are fine (the checks above are about the fields).
  await assertSucceeds(setDoc(ev(sup(), "s4"), payload("s4"), { merge: true }));
  await assertSucceeds(setDoc(ev(adm(), "a2"), payload("a2", "admin-uid")));
});

test("update: changing, adding or removing them is refused for every client role", async () => {
  await assertFails(updateDoc(ev(adm(), "adminIn"), { shiftId: "shift2" }));
  await assertFails(updateDoc(ev(adm(), "adminIn"), { scheduledJobId: "driver" }));
  await assertFails(updateDoc(ev(adm(), "adminIn"), { scheduledJobId: null }));
  await assertFails(updateDoc(ev(adm(), "adminIn"), { shiftId: deleteField() }));
  await assertFails(updateDoc(ev(own(), "adminIn"), { shiftId: "shift2" }));
  await assertFails(setDoc(ev(sup(), "matched"), { ...payload("matched"), shiftId: "other" }, { merge: true }));
  await assertFails(setDoc(ev(sup(), "matched"), { scheduledJobId: "driver" }, { merge: true }));
  await assertFails(updateDoc(ev(emp(), "matched"), { shiftId: "other" }));
  // 12/02: shiftCheck (the Approvals attendance flags' source) - server only too.
  await assertFails(updateDoc(ev(adm(), "adminIn"), { shiftCheck: null }));
  await assertFails(updateDoc(ev(own(), "adminIn"), { shiftCheck: { kind: "none" } }));
  await assertFails(setDoc(ev(sup(), "matched"), { shiftCheck: { kind: "shift", startMs: 1, endMs: 2, siteId: "x" } }, { merge: true }));
});

test("12/02 create: no client role may set shiftCheck", async () => {
  await assertFails(setDoc(ev(sup(), "c1"), { ...payload("c1"), shiftCheck: null }, { merge: true }));
  await assertFails(setDoc(ev(adm(), "c2"), { ...payload("c2", "admin-uid"), shiftCheck: { kind: "none" } }));
  await assertFails(setDoc(ev(emp(), "c3"), { ...payload("c3", "emp-uid"), shiftCheck: { kind: "none" } }));
});

test("update: a write that leaves them unchanged still passes (supervisor replay + photo merge, admin edit)", async () => {
  // Supervisor app replays its own doc payload (merge, no shift fields).
  await assertSucceeds(setDoc(ev(sup(), "matched"), { ...payload("matched"), photoPending: false }, { merge: true }));
  // ...and its later photo merge.
  await assertSucceeds(setDoc(ev(sup(), "matched"), { photoPending: false, photoMissing: true }, { merge: true }));
  // Same value written back = not affected.
  await assertSucceeds(setDoc(ev(sup(), "matched"), { shiftId: "shift1", scheduledJobId: "foreman" }, { merge: true }));
  // An admin's allowed edit on a matched clock-in.
  await assertSucceeds(updateDoc(ev(adm(), "adminIn"), { note: "fixed" }));
});
