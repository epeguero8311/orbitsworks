// Scheduling V1 Step 1 - firestore.rules for companies/{c}/shifts.
// Run (from functions/): firebase emulators:exec --only firestore "node --test test/shiftsRules.test.js"
//
// Covers: every admin/owner of the company reads (no-Scheduling admins -
// decision 2; site-limited admins only their sites' shifts - hotfix 12/03,
// replaces decision 6); only Scheduling writes (site-limited: their sites) (owner,
// Full, admin with 'sch'); legacy admin can't write (decision 5); other
// companies, supervisors and employees get nothing; shape + audit checks.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { setDoc, doc, updateDoc, getDoc, deleteDoc, collection, getDocs, query, where, serverTimestamp, Timestamp, writeBatch } = require("firebase/firestore");

const A = "companyA";
const B = "companyB";
let testEnv;

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "orbitworks-shifts-rules-test",
    firestore: {
      host: "localhost",
      port: 8090,
      rules: fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8"),
    },
  });
});
test.after(async () => testEnv.cleanup());

const OLD = Timestamp.fromMillis(Date.UTC(2026, 10, 1));
const seeded = { companyId: A, employeeId: "emp1", siteId: "siteA", jobId: "cook", day: "2026-11-30", start: 540, end: 1020, breakMin: 30, repeatGroupId: null, createdBy: "uidOwner", updatedBy: "uidOwner", createdAt: OLD, updatedAt: OLD };

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "companies", A), { name: "Company A" });
    await setDoc(doc(db, "companies", A, "shifts", "s1"), seeded);
    await setDoc(doc(db, "companies", B, "shifts", "b1"), { ...seeded, companyId: B });
    // Hotfix 12/03: site-limited admins' site lists (users/{uid}.adminAccess).
    await setDoc(doc(db, "companies", A, "shifts", "c1"), { ...seeded, siteId: "siteC" });
    const limited = (sites, perms) => ({ role: "admin", companyId: A, adminAccess: { level: "admin", sites, permissions: perms } });
    await setDoc(doc(db, "users", "uidSch"), limited(["siteA"], { scheduling: true }));
    await setDoc(doc(db, "users", "uidNo"), limited(["siteA"], { approveHours: true }));
    await setDoc(doc(db, "users", "uidStale"), limited("all", { scheduling: true }));
  });
});

const ctxFor = (uid, claims, companyId = A) => testEnv.authenticatedContext(uid, { companyId, ...claims }).firestore();
const owner = () => ctxFor("uidOwner", { role: "owner" });
const full = () => ctxFor("uidFull", { role: "admin", lvl: "full", allSites: true, perms: [] });
const scheduler = () => ctxFor("uidSch", { role: "admin", lvl: "admin", allSites: false, perms: ["sch"] });
const noSch = () => ctxFor("uidNo", { role: "admin", lvl: "admin", allSites: false, perms: ["ah", "em", "pay", "exp", "an", "set", "inv"] });
const legacy = () => ctxFor("uidLegacy", { role: "admin" });
const supervisor = () => ctxFor("uidSup", { role: "supervisor", employeeId: "sup-emp" });
const employee = () => ctxFor("uidEmp", { role: "employee", employeeId: "emp1" });
const otherCompanyOwner = () => ctxFor("uidB", { role: "owner" }, B);

const softDel = (uid, extra = {}) => ({ deletedAt: serverTimestamp(), deletedBy: uid, deletedByName: "Sam", updatedBy: uid, updatedAt: serverTimestamp(), ...extra });
const ref = (db, id, c = A) => doc(db, "companies", c, "shifts", id);
const newShift = (uid, extra = {}) => ({
  companyId: A, employeeId: "emp1", siteId: "siteA", jobId: "cook", day: "2026-12-01", start: 1320, end: 1800, breakMin: 0,
  createdBy: uid, updatedBy: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});

test("read: owner, Full, scheduler, admin without Scheduling, legacy admin", async () => {
  for (const db of [owner(), full(), legacy()]) {
    await assertSucceeds(getDoc(ref(db, "s1")));
    await assertSucceeds(getDocs(collection(db, "companies", A, "shifts")));
  }
  // Site-limited (hotfix 12/03, 1B): their sites only, queried by site.
  for (const db of [scheduler(), noSch()]) {
    await assertSucceeds(getDoc(ref(db, "s1")));
    await assertSucceeds(getDocs(query(collection(db, "companies", A, "shifts"), where("siteId", "in", ["siteA"]), where("day", ">=", "2026-11-30"))));
  }
});

test("hotfix 12/03 (1B): a site-limited admin can't read another site's shifts", async () => {
  for (const db of [scheduler(), noSch()]) {
    await assertFails(getDoc(ref(db, "c1")));
    await assertFails(getDocs(collection(db, "companies", A, "shifts")));
    await assertFails(getDocs(query(collection(db, "companies", A, "shifts"), where("day", ">=", "2026-11-30"))));
    await assertFails(getDocs(query(collection(db, "companies", A, "shifts"), where("siteId", "in", ["siteA", "siteC"]))));
    await assertSucceeds(getDocs(query(collection(db, "companies", A, "shifts"), where("employeeId", "==", "emp1"), where("siteId", "in", ["siteA"]), where("day", ">=", "2026-11-01"))));
  }
  // A token that still says "limited" while the doc says All sites (stale claims): allowed by the doc.
  const stale = ctxFor("uidStale", { role: "admin", lvl: "admin", allSites: false, perms: ["sch"] });
  await assertSucceeds(getDoc(ref(stale, "c1")));
  // No user doc at all = nothing.
  const ghost = ctxFor("uidGhost", { role: "admin", lvl: "admin", allSites: false, perms: ["sch"] });
  await assertFails(getDoc(ref(ghost, "s1")));
});

test("hotfix 12/03 (2B): a site-limited scheduler writes only at their sites", async () => {
  const db = scheduler();
  await assertSucceeds(setDoc(ref(db, "h1"), newShift("uidSch")));
  await assertFails(setDoc(ref(db, "h2"), newShift("uidSch", { siteId: "siteC" })));
  // Moving one of their shifts to another site, or editing another site's shift: no.
  await assertFails(updateDoc(ref(db, "s1"), { siteId: "siteC", updatedBy: "uidSch", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(db, "c1"), { start: 600, updatedBy: "uidSch", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(db, "c1"), softDel("uidSch")));
  await assertFails(updateDoc(ref(db, "c1"), { siteId: "siteA", updatedBy: "uidSch", updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(ref(db, "s1"), softDel("uidSch")));
  // Copy last week = one batch of many shifts (one site-list lookup for the lot).
  const batch = writeBatch(db);
  for (let i = 0; i < 60; i++) batch.set(ref(db, `copy${i}`), newShift("uidSch", { day: "2026-12-02", start: i, end: i + 60 }));
  await assertSucceeds(batch.commit());
  // Owner / Full: any site.
  await assertSucceeds(setDoc(ref(owner(), "h3"), newShift("uidOwner", { siteId: "siteC" })));
  await assertSucceeds(updateDoc(ref(full(), "c1"), { start: 600, updatedBy: "uidFull", updatedAt: serverTimestamp() }));
});

test("read: never supervisors, employees, or another company", async () => {
  await assertFails(getDoc(ref(supervisor(), "s1")));
  await assertFails(getDoc(ref(employee(), "s1")));
  await assertFails(getDoc(ref(otherCompanyOwner(), "s1")));
  await assertFails(getDoc(ref(owner(), "b1", B)));
});

test("create: owner, Full and scheduler can; no-Scheduling and legacy admins can't", async () => {
  await assertSucceeds(setDoc(ref(owner(), "n1"), newShift("uidOwner")));
  await assertSucceeds(setDoc(ref(full(), "n2"), newShift("uidFull")));
  await assertSucceeds(setDoc(ref(scheduler(), "n3"), newShift("uidSch", { repeatGroupId: "g1" })));
  await assertFails(setDoc(ref(noSch(), "n4"), newShift("uidNo")));
  await assertFails(setDoc(ref(legacy(), "n5"), newShift("uidLegacy")));
  await assertFails(setDoc(ref(supervisor(), "n6"), newShift("uidSup")));
});

test("create: tenant + shape + audit checks", async () => {
  const db = scheduler();
  await assertFails(setDoc(ref(db, "x1"), newShift("uidSch", { companyId: B })));
  await assertFails(setDoc(ref(db, "x2"), newShift("uidSch", { createdBy: "someoneElse" })));
  await assertFails(setDoc(ref(db, "x3"), newShift("uidSch", { createdAt: OLD })));
  await assertFails(setDoc(ref(db, "x4"), newShift("uidSch", { end: 1320 }))); // end == start
  await assertFails(setDoc(ref(db, "x5"), newShift("uidSch", { start: 0, end: 1441 }))); // > 24 h
  await assertFails(setDoc(ref(db, "x6"), newShift("uidSch", { breakMin: 20 })));
  await assertFails(setDoc(ref(db, "x7"), newShift("uidSch", { day: "Dec 1" })));
  await assertFails(setDoc(ref(db, "x8"), newShift("uidSch", { extra: true })));
  await assertFails(setDoc(ref(db, "x9"), newShift("uidSch", { siteId: "" })));
  await assertSucceeds(setDoc(ref(db, "x10"), newShift("uidSch", { jobId: null })));
  // Another company's owner can't write into company A.
  await assertFails(setDoc(ref(otherCompanyOwner(), "x11"), newShift("uidB")));
});

test("update: scheduler can change times/job; created* stay; no-Scheduling admin can't", async () => {
  await assertSucceeds(updateDoc(ref(scheduler(), "s1"), { jobId: "server", start: 600, updatedBy: "uidSch", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(scheduler(), "s1"), { start: 660, updatedBy: "uidOwner", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(scheduler(), "s1"), { createdBy: "uidSch", updatedBy: "uidSch", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(scheduler(), "s1"), { companyId: B, updatedBy: "uidSch", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(noSch(), "s1"), { start: 600, updatedBy: "uidNo", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(legacy(), "s1"), { start: 600, updatedBy: "uidLegacy", updatedAt: serverTimestamp() }));
});

test("hard delete: never, not even Scheduling or the owner (soft delete only)", async () => {
  await assertFails(deleteDoc(ref(noSch(), "s1")));
  await assertFails(deleteDoc(ref(legacy(), "s1")));
  await assertFails(deleteDoc(ref(employee(), "s1")));
  await assertFails(deleteDoc(ref(scheduler(), "s1")));
  await assertFails(deleteDoc(ref(owner(), "s1")));
});

test("soft delete: Scheduling only, stamped with the caller + request time", async () => {
  await assertFails(updateDoc(ref(noSch(), "s1"), softDel("uidNo")));
  await assertFails(updateDoc(ref(legacy(), "s1"), softDel("uidLegacy")));
  await assertFails(updateDoc(ref(employee(), "s1"), softDel("uidEmp")));
  await assertFails(updateDoc(ref(scheduler(), "s1"), softDel("uidSch", { deletedBy: "uidOwner" })));
  await assertFails(updateDoc(ref(scheduler(), "s1"), softDel("uidSch", { deletedAt: Timestamp.fromMillis(Date.UTC(2026, 0, 1)) })));
  await assertFails(updateDoc(ref(scheduler(), "s1"), softDel("uidSch", { deletedByName: 5 })));
  // No other field may change in the same write.
  await assertFails(updateDoc(ref(scheduler(), "s1"), softDel("uidSch", { start: 600 })));
  await assertSucceeds(updateDoc(ref(scheduler(), "s1"), softDel("uidSch")));
  const after = (await getDoc(ref(scheduler(), "s1"))).data();
  assert.equal(after.deletedBy, "uidSch");
  assert.equal(after.start, 540);
});

test("soft delete: a deleted shift can't be edited, restored or deleted again; create can't be born deleted", async () => {
  await assertSucceeds(updateDoc(ref(scheduler(), "s1"), softDel("uidSch")));
  await assertFails(updateDoc(ref(scheduler(), "s1"), { start: 600, updatedBy: "uidSch", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(owner(), "s1"), { deletedAt: null, deletedBy: null, deletedByName: null, updatedBy: "uidOwner", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(owner(), "s1"), softDel("uidOwner")));
  await assertFails(setDoc(ref(scheduler(), "born"), newShift("uidSch", { deletedAt: serverTimestamp(), deletedBy: "uidSch", deletedByName: "Sam" })));
  // A normal edit can't sneak deleted* in either.
  await assertSucceeds(setDoc(ref(scheduler(), "fresh"), newShift("uidSch")));
  await assertFails(updateDoc(ref(scheduler(), "fresh"), { deletedBy: "uidSch", updatedBy: "uidSch", updatedAt: serverTimestamp() }));
});

test("split shift: a second shift for the same person + day is allowed, also after deleting one", async () => {
  const db = scheduler();
  const at = (start, end) => newShift("uidSch", { day: "2026-12-01", start, end });
  await assertSucceeds(setDoc(ref(db, "lunch"), at(660, 780)));
  await assertSucceeds(setDoc(ref(db, "dinner"), at(960, 1260)));
  await assertSucceeds(updateDoc(ref(db, "lunch"), softDel("uidSch")));
  await assertSucceeds(setDoc(ref(db, "lunch2"), at(660, 780)));
});
