// Cancel at period end (docs/custom-card-plan.md, Phase A) - firestore.rules
// for companies/{c}.cancelAtPeriodEnd / cancelAt / pendingCancel.
// Run (from orbitworks-web): firebase emulators:exec --only firestore --project demo-orbitworks "cd functions && node --test test/cancelAtPeriodEndRules.test.js"
//
// Covers: server-only - no client (not even the owner or a Billing admin) can
// set, change or delete them; staff can still read them; ordinary settings
// saves that leave them alone still work.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { setDoc, doc, updateDoc, getDoc, deleteField, Timestamp } = require("firebase/firestore");

const A = "companyA";
let testEnv;

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "orbitworks-cancel-period-end-rules-test",
    firestore: {
      host: "localhost",
      port: 8090,
      rules: fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8"),
    },
  });
});
test.after(async () => testEnv.cleanup());

const company = { name: "Company A", planTier: "core2_dec26_tier1", employeeCap: 15 };
const pending = {
  cancelAtPeriodEnd: true,
  cancelAt: Timestamp.fromMillis(Date.UTC(2027, 0, 8)),
  pendingCancel: { deactivateEmployeeIds: ["e1", "e2"] },
};
const seed = (data) =>
  testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "companies", A), data);
  });

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await seed(company);
});

const ctxFor = (uid, claims) => testEnv.authenticatedContext(uid, { companyId: A, ...claims }).firestore();
const owner = () => ctxFor("uidOwner", { role: "owner" });
const full = () => ctxFor("uidFull", { role: "admin", lvl: "full", allSites: true, perms: [] });
const billingAdmin = () => ctxFor("uidBil", { role: "admin", lvl: "admin", allSites: true, perms: ["bil", "set"] });
const supervisor = () => ctxFor("uidSup", { role: "supervisor", employeeId: "s1" });
const ref = (db) => doc(db, "companies", A);

test("cancel fields: no client can set them", async () => {
  for (const who of [owner, full, billingAdmin, supervisor]) {
    await assertFails(updateDoc(ref(who()), { cancelAtPeriodEnd: true }));
    await assertFails(updateDoc(ref(who()), { cancelAt: pending.cancelAt }));
    await assertFails(updateDoc(ref(who()), { pendingCancel: pending.pendingCancel }));
    await assertFails(updateDoc(ref(who()), { "pendingCancel.deactivateEmployeeIds": ["x"] }));
  }
});

test("cancel fields: no client can change or delete them once set", async () => {
  for (const who of [owner, full, billingAdmin]) {
    await seed({ ...company, ...pending });
    await assertFails(updateDoc(ref(who()), { cancelAtPeriodEnd: false }));
    await assertFails(updateDoc(ref(who()), { cancelAt: null }));
    await assertFails(updateDoc(ref(who()), { cancelAt: deleteField() }));
    await assertFails(updateDoc(ref(who()), { pendingCancel: deleteField() }));
    await assertFails(updateDoc(ref(who()), { pendingCancel: { deactivateEmployeeIds: [] } }));
  }
});

test("cancel fields: staff can read them; other saves still work", async () => {
  await seed({ ...company, ...pending });
  for (const who of [owner, billingAdmin, supervisor]) {
    const snap = await assertSucceeds(getDoc(ref(who())));
    assert.equal(snap.get("cancelAtPeriodEnd"), true);
    assert.deepEqual(snap.get("pendingCancel.deactivateEmployeeIds"), ["e1", "e2"]);
  }
  await assertSucceeds(updateDoc(ref(owner()), { name: "Renamed" }));
});
