// Custom card plans (docs/custom-card-plan.md, Phase B) - firestore.rules.
// Run (from orbitworks-web): firebase emulators:exec --only firestore --project demo-orbitworks "cd functions && node --test test/customCardPlanRules.test.js"
//
// Covers: customPlan (incl. its interval and stripePrice* fields), the next
// charge fields, unpaidSince and the pending promo code are server/console
// only - no client (not even the owner or a Billing admin) can set, change or
// delete them; staff can still read them; other saves still work. And an
// unpaid company can't add or reactivate employees (like past_due), while
// other employee edits still work.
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
    projectId: "orbitworks-custom-card-plan-rules-test",
    firestore: {
      host: "localhost",
      port: 8090,
      rules: fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8"),
    },
  });
});
test.after(async () => testEnv.cleanup());

const company = { name: "Company A", planTier: "pro_tier5", employeeCap: 325, activeEmployeeCount: 1, totalEmployeeCount: 2 };
const serverFields = {
  customPlan: { billing: "card", monthlyPrice: 1250, interval: "month", product: "pro", employeeCap: 325, stripePriceId: "price_x", stripePriceAmount: 125000 },
  currentPeriodEnd: Timestamp.fromMillis(Date.UTC(2027, 0, 8)),
  nextChargeAt: Timestamp.fromMillis(Date.UTC(2027, 0, 8)),
  nextChargeAmount: 125000,
  unpaidSince: Timestamp.fromMillis(Date.UTC(2026, 11, 1)),
  pendingPromotionCode: "promo_x",
  pendingPromotionCodeLabel: "SAVE10",
};
const seed = (data) =>
  testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "companies", A), data);
  });
const seedEmployee = (id, data) =>
  testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "companies", A, "employees", id), data);
  });

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await seed(company);
});

const ctxFor = (uid, claims) => testEnv.authenticatedContext(uid, { companyId: A, ...claims }).firestore();
const owner = () => ctxFor("uidOwner", { role: "owner" });
const full = () => ctxFor("uidFull", { role: "admin", lvl: "full", allSites: true, perms: [] });
const billingAdmin = () => ctxFor("uidBil", { role: "admin", lvl: "admin", allSites: true, perms: ["bil", "set", "em"] });
const supervisor = () => ctxFor("uidSup", { role: "supervisor", employeeId: "s1" });
const ref = (db) => doc(db, "companies", A);

test("server fields: no client can set them", async () => {
  for (const who of [owner, full, billingAdmin, supervisor]) {
    for (const [k, v] of Object.entries(serverFields)) {
      await assertFails(updateDoc(ref(who()), { [k]: v }));
    }
    await assertFails(updateDoc(ref(who()), { "customPlan.monthlyPrice": 1 }));
    await assertFails(updateDoc(ref(who()), { "customPlan.interval": "year" }));
    await assertFails(updateDoc(ref(who()), { "customPlan.billing": "card" }));
  }
});

test("server fields: no client can change or delete them once set", async () => {
  for (const who of [owner, full, billingAdmin]) {
    await seed({ ...company, ...serverFields });
    await assertFails(updateDoc(ref(who()), { "customPlan.monthlyPrice": 1 }));
    await assertFails(updateDoc(ref(who()), { "customPlan.interval": "year" }));
    await assertFails(updateDoc(ref(who()), { "customPlan.stripePriceId": "price_evil" }));
    await assertFails(updateDoc(ref(who()), { "customPlan.billing": "check" }));
    for (const k of Object.keys(serverFields)) {
      await assertFails(updateDoc(ref(who()), { [k]: deleteField() }));
      await assertFails(updateDoc(ref(who()), { [k]: null }));
    }
  }
});

test("server fields: staff can read them; other saves still work", async () => {
  await seed({ ...company, ...serverFields });
  for (const who of [owner, billingAdmin, supervisor]) {
    const snap = await assertSucceeds(getDoc(ref(who())));
    assert.equal(snap.get("customPlan.interval"), "month");
    assert.equal(snap.get("nextChargeAmount"), 125000);
  }
  await assertSucceeds(updateDoc(ref(owner()), { name: "Renamed" }));
});

test("unpaid: adding or reactivating an employee is refused (like past_due)", async () => {
  for (const status of ["unpaid", "past_due"]) {
    await seed({ ...company, subscriptionStatus: status });
    await seedEmployee("e1", { name: "Inactive", active: false });
    await seedEmployee("e2", { name: "Active", active: true });
    await assertFails(setDoc(doc(owner(), "companies", A, "employees", "new1"), { name: "New", active: true }));
    await assertFails(updateDoc(doc(owner(), "companies", A, "employees", "e1"), { active: true }));
    // Editing an active employee and adding an inactive record still work.
    await assertSucceeds(updateDoc(doc(owner(), "companies", A, "employees", "e2"), { name: "Renamed" }));
    await assertSucceeds(setDoc(doc(owner(), "companies", A, "employees", "new2"), { name: "Inactive new", active: false }));
  }
  // Active: allowed again.
  await seed({ ...company, subscriptionStatus: "active" });
  await seedEmployee("e1", { name: "Inactive", active: false });
  await assertSucceeds(updateDoc(doc(owner(), "companies", A, "employees", "e1"), { active: true }));
});
