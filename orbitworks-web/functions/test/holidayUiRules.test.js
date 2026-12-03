// Holiday UI step 2 - firestore.rules for companies/{c}.holidayUiEnabled.
// Run (from orbitworks-web): firebase emulators:exec --only firestore --project demo-orbitworks "cd functions && node --test test/holidayUiRules.test.js"
//
// Covers: Settings permission only; bool only; can't be deleted; cross-company
// refused; readable by every dashboard user; saves that leave the field alone
// are unaffected.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { setDoc, doc, updateDoc, getDoc, deleteField } = require("firebase/firestore");

const A = "companyA";
const B = "companyB";
let testEnv;

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "orbitworks-holiday-ui-rules-test",
    firestore: {
      host: "localhost",
      port: 8090,
      rules: fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8"),
    },
  });
});
test.after(async () => testEnv.cleanup());

const company = { name: "Company A", planTier: "core_tier1", employeeCap: 25 };
const seed = (data, c = A) =>
  testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "companies", c), data);
  });

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await seed(company);
  await seed({ ...company, name: "Company B" }, B);
});

const ctxFor = (uid, claims, companyId = A) => testEnv.authenticatedContext(uid, { companyId, ...claims }).firestore();
const adminWith = (perms, allSites = true) => ctxFor("uid" + perms.join(""), { role: "admin", lvl: "admin", allSites, perms });
const owner = () => ctxFor("uidOwner", { role: "owner" });
const full = () => ctxFor("uidFull", { role: "admin", lvl: "full", allSites: true, perms: [] });
const setOnly = () => adminWith(["set"]);
const setOnlySites = () => adminWith(["set"], false); // site-limited
const legacy = () => ctxFor("uidLegacy", { role: "admin" });
const withoutSettings = () => adminWith(["ah", "em", "pay", "exp", "an", "bil", "inv", "sch"]);
const noAccess = () => adminWith([], false);
const supervisor = () => ctxFor("uidSup", { role: "supervisor", employeeId: "s1" });
const employee = () => ctxFor("uidEmp", { role: "employee", employeeId: "e1" });
const kiosk = () => ctxFor("uidKiosk", { role: "kiosk" });
const anonymous = () => testEnv.unauthenticatedContext().firestore();

const ref = (db, c = A) => doc(db, "companies", c);
const on = { holidayUiEnabled: true };
const off = { holidayUiEnabled: false };

test("holiday: Settings permission turns it on and off", async () => {
  for (const who of [owner, full, setOnly, setOnlySites, legacy]) {
    await seed(company);
    await assertSucceeds(updateDoc(ref(who()), on));
    await assertSucceeds(updateDoc(ref(who()), off));
    await assertSucceeds(updateDoc(ref(who()), { ...on, name: "X" }));
  }
});

test("holiday: nobody else, alone or next to the Schedule settings", async () => {
  for (const who of [withoutSettings, noAccess, supervisor, employee, kiosk, anonymous]) {
    await assertFails(updateDoc(ref(who()), on));
    await assertFails(updateDoc(ref(who()), { ...on, "schedulingSettings.minRestHours": 10 }));
  }
});

test("holiday: bool only, never deleted - even the owner", async () => {
  for (const who of [owner, setOnly]) {
    await seed(company);
    for (const bad of ["true", 1, 0, null, {}, []]) {
      await assertFails(updateDoc(ref(who()), { holidayUiEnabled: bad }));
    }
    await seed({ ...company, ...on });
    await assertFails(updateDoc(ref(who()), { holidayUiEnabled: deleteField() }));
  }
});

test("holiday: cross-company refused", async () => {
  await assertFails(updateDoc(ref(ctxFor("uidB", { role: "owner" }, B)), on));
  await assertFails(updateDoc(ref(owner(), B), on));
});

test("holiday: every dashboard user can read it, incl. No access yet", async () => {
  await seed({ ...company, ...on });
  for (const who of [owner, full, setOnly, withoutSettings, noAccess, legacy]) {
    const snap = await assertSucceeds(getDoc(ref(who())));
    assert.equal(snap.data().holidayUiEnabled, true);
  }
});

test("holiday: saves that leave the field alone are unaffected", async () => {
  await assertSucceeds(updateDoc(ref(setOnly()), { name: "X" })); // never saved
  await seed({ ...company, holidayUiEnabled: "bad" }); // bad value on the doc
  await assertSucceeds(updateDoc(ref(setOnly()), { name: "Y" }));
});
