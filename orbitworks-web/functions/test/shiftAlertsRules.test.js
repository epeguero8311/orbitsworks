// Scheduling V1 Step 10 - firestore.rules for the shift alert keys in
// companies/{c}.alerts (validCompanyShiftAlerts).
// Run (from orbitworks-web): firebase emulators:exec --only firestore --project demo-orbitworks "cd functions && node --test test/shiftAlertsRules.test.js"
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { setDoc, doc, updateDoc, deleteField } = require("firebase/firestore");

const A = "companyA";
let testEnv;
// What the live (pre-Step 10) website writes, plus an old removed key.
const oldAlerts = { maxHoursWarning: true, maxHoursThreshold: 8, lateClockInAlert: true, earlyClockOutAlert: true, lateEmployeeAlert: true };
const company = { name: "A", planTier: "core_tier1", employeeCap: 25, alerts: oldAlerts };
const good = { shiftLateAlert: true, shiftNoShowAlert: false, shiftLeftEarlyAlert: true, shiftLeftEarlyMinutes: 15 };

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "orbitworks-shift-alerts-rules-test",
    firestore: {
      host: "localhost",
      port: 8090,
      rules: fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8"),
    },
  });
});
test.after(async () => testEnv.cleanup());
const seed = (data) => testEnv.withSecurityRulesDisabled(async (x) => setDoc(doc(x.firestore(), "companies", A), data));
test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await seed(company);
});
const who = (uid, claims, companyId = A) => doc(testEnv.authenticatedContext(uid, { companyId, ...claims }).firestore(), "companies", A);
const owner = () => who("owner", { role: "owner" });
const setOnly = () => who("setOnly", { role: "admin", lvl: "admin", allSites: true, perms: ["set"] });
const schOnly = () => who("schOnly", { role: "admin", lvl: "admin", allSites: true, perms: ["sch"] });

test("owner and Settings admins can save the shift alerts", async () => {
  for (const w of [owner, setOnly]) {
    await seed(company);
    await assertSucceeds(updateDoc(w(), { alerts: { ...oldAlerts, ...good } }));
    await assertSucceeds(updateDoc(w(), { "alerts.shiftLeftEarlyMinutes": 0 }));
    await assertSucceeds(updateDoc(w(), { "alerts.shiftLeftEarlyMinutes": 240 }));
  }
});

test("the live website's alerts map (no new keys) still saves", async () => {
  await assertSucceeds(updateDoc(owner(), { alerts: { ...oldAlerts, maxHoursThreshold: 9 } }));
  // An old tab after a new save: the new keys go away (= off), not refused.
  await seed({ ...company, alerts: { ...oldAlerts, ...good } });
  await assertSucceeds(updateDoc(owner(), { alerts: { ...oldAlerts, maxHoursThreshold: 10 } }));
});

test("bad values refused", async () => {
  for (const b of [
    { shiftLateAlert: "true" },
    { shiftNoShowAlert: 1 },
    { shiftLeftEarlyAlert: null },
    { shiftLeftEarlyMinutes: -1 },
    { shiftLeftEarlyMinutes: 241 },
    { shiftLeftEarlyMinutes: 1.5 },
    { shiftLeftEarlyMinutes: "15" },
    { shiftLeftEarlyMinutes: null },
  ]) {
    await assertFails(updateDoc(owner(), { alerts: { ...oldAlerts, ...good, ...b } }));
  }
  for (const b of [null, 5, "x", [], deleteField()]) await assertFails(updateDoc(owner(), { alerts: b }));
});

test("Scheduling only, supervisors, employees, other companies: refused", async () => {
  for (const w of [
    schOnly(),
    who("sup", { role: "supervisor", employeeId: "s" }),
    who("emp", { role: "employee", employeeId: "e" }),
    who("other", { role: "owner" }, "companyB"),
  ]) {
    await assertFails(updateDoc(w, { alerts: { ...oldAlerts, ...good } }));
  }
});

test("a company whose stored alerts are odd can still save everything else", async () => {
  await seed({ ...company, alerts: { shiftLeftEarlyMinutes: "bad" } });
  await assertSucceeds(updateDoc(owner(), { name: "New" }));
});
