// Employee App Phase 3 Step 6 - the clock-photo retention sweeps in
// functions/src/biometricRetention.ts mark a deleted photo on its event
// (photoRemovedAt) and change NOTHING else. Runs the REAL compiled scheduled
// functions (lib/) via .run() against the Firestore emulator; Storage deletes
// go to an in-memory fake, so no test reaches Storage.
//
// Run: firebase emulators:exec --only firestore "node --test test/biometricRetention.test.js"
process.env.GCLOUD_PROJECT = "orbitworks-retention-test";
// The sweeps read EVERY company, so this file needs its own emulator project.
// `firebase emulators:exec` sets FIREBASE_CONFIG, which firebase-admin
// prefers over GCLOUD_PROJECT - without this the sweep would see (and
// delete) photos other test files seed in parallel under `npm test`.
delete process.env.FIREBASE_CONFIG;
// Port must match firebase.json's emulators.firestore.port.
process.env.FIRESTORE_EMULATOR_HOST = "localhost:8090";

const test = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");

const { db } = require("../lib/shared.js");
const funcs = require("../lib/index.js");

const deletedPaths = [];
const deletedPrefixes = [];
admin.storage().bucket = () => ({
  file: (p) => ({
    delete: async () => {
      deletedPaths.push(p);
    },
  }),
  deleteFiles: async ({ prefix }) => {
    deletedPrefixes.push(prefix);
  },
});

const DAY = 24 * 60 * 60 * 1000;
const urlFor = (path) =>
  `https://firebasestorage.googleapis.com/v0/b/test.appspot.com/o/${encodeURIComponent(path)}?alt=media&token=t`;
const ts = (ms) => admin.firestore.Timestamp.fromMillis(ms);

async function clearAll() {
  await fetch(`http://localhost:8090/emulator/v1/projects/${process.env.GCLOUD_PROJECT}/databases/(default)/documents`, {
    method: "DELETE",
  });
  deletedPaths.length = 0;
  deletedPrefixes.length = 0;
}

// A full clock event with everything the website shows.
function clockEvent(companyId, id, ageDays, extra = {}) {
  const path = `companies/${companyId}/clockEvents/emp1/${id}.jpg`;
  return {
    employeeId: "emp1",
    employeeName: "Ana",
    siteId: "site1",
    siteName: "Site One",
    type: "in",
    source: "employeeApp",
    timestamp: ts(Date.now() - ageDays * DAY),
    createdByUid: "uid1",
    photoUrl: urlFor(path),
    faceCheck: {
      status: "mismatch",
      similarity: 41.5,
      threshold: 90,
      referencePhotoUrl: urlFor(`companies/${companyId}/employees/emp1/reference.jpg`),
      facesInTarget: 1,
      checkedAt: ts(Date.now() - ageDays * DAY),
    },
    geofenceStatus: "inside",
    siteAutoDetected: false,
    ...extra,
  };
}

const eventRef = (c, id) => db.collection("companies").doc(c).collection("clockEvents").doc(id);

async function seedEmployee(c) {
  await db.collection("companies").doc(c).collection("employees").doc("emp1").set({
    name: "Ana",
    active: true,
    photoUrl: urlFor(`companies/${c}/employees/emp1/reference.jpg`),
  });
}

// Everything except photoUrl/photoRemovedAt must be byte-identical.
function withoutPhoto(data) {
  const copy = { ...data };
  delete copy.photoUrl;
  delete copy.photoRemovedAt;
  return copy;
}

test.beforeEach(clearAll);

test("cleanupClockEventPhotos: 90+ day photo deleted, marker set, everything else unchanged", async () => {
  const c = "br-old";
  await db.collection("companies").doc(c).set({ name: "Co", planTier: "pro_tier1" });
  await seedEmployee(c);
  const before = clockEvent(c, "e-old", 91);
  await eventRef(c, "e-old").set(before);
  // A resolved face alert on it (resolution older than 90 days) - alerts stay.
  await db.collection("companies").doc(c).collection("alerts").doc("a1").set({ eventId: "e-old", alertType: "faceMismatch", message: "x" });
  await db.collection("companies").doc(c).collection("alertActions").doc("aa1").set({ alertKey: "a1", resolvedAt: ts(Date.now() - 91 * DAY) });

  const startMs = Date.now();
  await funcs.cleanupClockEventPhotos.run({});

  const after = (await eventRef(c, "e-old").get()).data();
  assert.equal(after.photoUrl, undefined);
  assert.ok(after.photoRemovedAt, "photoRemovedAt set");
  assert.ok(after.photoRemovedAt.toMillis() >= startMs - 1000);
  assert.deepEqual(withoutPhoto(after), withoutPhoto(before));
  assert.deepEqual(after.faceCheck, before.faceCheck);
  assert.ok(deletedPaths.includes(`companies/${c}/clockEvents/emp1/e-old.jpg`));
  // Alert + its resolution untouched; reference selfie untouched.
  assert.equal((await db.doc(`companies/${c}/alerts/a1`).get()).data().alertType, "faceMismatch");
  assert.ok((await db.doc(`companies/${c}/alertActions/aa1`).get()).exists);
  const emp = (await db.doc(`companies/${c}/employees/emp1`).get()).data();
  assert.ok(emp.photoUrl.includes("reference.jpg"));
  assert.ok(!deletedPaths.some((p) => p.endsWith("reference.jpg")));
});

test("cleanupClockEventPhotos: recent photo and open face alert are left alone", async () => {
  const c = "br-keep";
  await db.collection("companies").doc(c).set({ name: "Co", planTier: "pro_tier1" });
  const recent = clockEvent(c, "e-recent", 30);
  const blocked = clockEvent(c, "e-blocked", 200);
  await eventRef(c, "e-recent").set(recent);
  await eventRef(c, "e-blocked").set(blocked);
  await db.collection("companies").doc(c).collection("alerts").doc("open").set({ eventId: "e-blocked", alertType: "faceMismatch" });

  await funcs.cleanupClockEventPhotos.run({});

  assert.deepEqual((await eventRef(c, "e-recent").get()).data(), recent);
  assert.deepEqual((await eventRef(c, "e-blocked").get()).data(), blocked);
  assert.equal(deletedPaths.length, 0);
});

test("cleanupClockEventPhotos: running again changes nothing (marker kept, no new delete)", async () => {
  const c = "br-again";
  await db.collection("companies").doc(c).set({ name: "Co", planTier: "core2_tier1" });
  await eventRef(c, "e1").set(clockEvent(c, "e1", 120));
  await funcs.cleanupClockEventPhotos.run({});
  const first = (await eventRef(c, "e1").get()).data();
  deletedPaths.length = 0;
  await funcs.cleanupClockEventPhotos.run({});
  const second = (await eventRef(c, "e1").get()).data();
  assert.deepEqual(second, first);
  assert.equal(deletedPaths.length, 0);
});

test("cleanupCanceledCompanyPhotos: clock photos get the same marker, events otherwise unchanged", async () => {
  const c = "br-canceled";
  await db.collection("companies").doc(c).set({
    name: "Co",
    planTier: "core2_tier1",
    planCanceledAt: ts(Date.now() - 95 * DAY),
    biometricPhotosWipedAt: null,
  });
  await seedEmployee(c);
  // Only 10 days old - the cancellation sweep ignores photo age.
  const before = clockEvent(c, "e-c", 10);
  await eventRef(c, "e-c").set(before);

  await funcs.cleanupCanceledCompanyPhotos.run({});

  const after = (await eventRef(c, "e-c").get()).data();
  assert.equal(after.photoUrl, undefined);
  assert.ok(after.photoRemovedAt);
  assert.deepEqual(withoutPhoto(after), withoutPhoto(before));
  assert.ok((await db.doc(`companies/${c}`).get()).data().biometricPhotosWipedAt);
});

test("cleanupCanceledCompanyPhotos: a company canceled under 90 days ago is untouched", async () => {
  const c = "br-canceled-recent";
  await db.collection("companies").doc(c).set({
    name: "Co",
    planTier: "core2_tier1",
    planCanceledAt: ts(Date.now() - 30 * DAY),
    biometricPhotosWipedAt: null,
  });
  const before = clockEvent(c, "e-c", 10);
  await eventRef(c, "e-c").set(before);
  await funcs.cleanupCanceledCompanyPhotos.run({});
  assert.deepEqual((await eventRef(c, "e-c").get()).data(), before);
});

// Biometric audit d: the sweeps delete EVERY face photo of the employee -
// the whole employees/{id}/ folder (reference.jpg, Employee App selfie/
// originals, updates/) - not only the photoUrl file. Clock events stay.
test("cleanupDeactivatedEmployeePhotos: deletes the whole employee photo folder (selfie too), events untouched", async () => {
  const c = "br-deact";
  await db.collection("companies").doc(c).set({ name: "Co", planTier: "pro_tier1" });
  await db.collection("companies").doc(c).collection("employees").doc("emp1").set({
    name: "Ana",
    active: false,
    deactivatedAt: ts(Date.now() - 400 * DAY),
    photoUrl: urlFor(`companies/${c}/employees/emp1/reference.jpg`),
  });
  const before = clockEvent(c, "e-d", 5);
  await eventRef(c, "e-d").set(before);

  await funcs.cleanupDeactivatedEmployeePhotos.run({});

  assert.ok(deletedPrefixes.includes(`companies/${c}/employees/emp1/`));
  assert.ok(deletedPaths.includes(`companies/${c}/employees/emp1/reference.jpg`));
  const emp = (await db.doc(`companies/${c}/employees/emp1`).get()).data();
  assert.equal(emp.photoUrl, undefined);
  assert.equal(emp.name, "Ana");
  assert.deepEqual((await eventRef(c, "e-d").get()).data(), before);
});

test("cleanupCanceledCompanyPhotos: also wipes leftover employee photos (selfie/ with no photoUrl)", async () => {
  const c = "br-canceled-left";
  await db.collection("companies").doc(c).set({
    name: "Co",
    planTier: "pro_tier1",
    planCanceledAt: ts(Date.now() - 95 * DAY),
    biometricPhotosWipedAt: null,
  });
  // No photoUrl - only a selfie/ file could be left in Storage.
  await db.collection("companies").doc(c).collection("employees").doc("emp2").set({ name: "Bo", active: true });
  await funcs.cleanupCanceledCompanyPhotos.run({});
  assert.ok(deletedPrefixes.includes(`companies/${c}/employees/`));
  assert.ok(!deletedPrefixes.some((p) => p.includes("/clockEvents")));
  assert.ok((await db.doc(`companies/${c}`).get()).data().biometricPhotosWipedAt);
});

// ---- Audit 12/02: paged + resumable sweep ----
const { cleanupClockEventPhotosRun } = require("../lib/biometricRetention.js");

test("cleanupClockEventPhotos: a pass stopped part-way continues next run; counts per company", async () => {
  const c = "br-pages";
  await db.collection("companies").doc(c).set({ name: "Co", planTier: "pro_tier1" });
  const old = ["o1", "o2", "o3", "o4", "o5", "o6", "o7"];
  for (const id of old) await eventRef(c, id).set(clockEvent(c, id, 120));
  await eventRef(c, "r1").set(clockEvent(c, "r1", 10));
  await eventRef(c, "r2").set(clockEvent(c, "r2", 89));
  await eventRef(c, "b1").set(clockEvent(c, "b1", 300));
  await db.collection("companies").doc(c).collection("alerts").doc("open").set({ eventId: "b1", alertType: "faceMismatch" });
  // Resolved 30 days ago on a 300-day-old photo: due at resolved + 90 -> kept.
  await eventRef(c, "x1").set(clockEvent(c, "x1", 300));
  await db.collection("companies").doc(c).collection("alerts").doc("res").set({ eventId: "x1", alertType: "faceNoFace" });
  await db.collection("companies").doc(c).collection("alertActions").doc("a1").set({ alertKey: "res", resolvedAt: ts(Date.now() - 30 * DAY) });
  const now = Date.now();
  const photosLeft = async () => (await db.collection("companies").doc(c).collection("clockEvents").where("photoUrl", "!=", null).get()).size;

  // Run 1: one page of 3, stops, cursor saved.
  const [r1] = await cleanupClockEventPhotosRun(now, { pageSize: 3, maxPages: 1 });
  assert.equal(r1.companyId, c);
  assert.equal(r1.scanned, 3);
  assert.equal(r1.passComplete, false);
  const state1 = (await db.doc(`jobState/clockPhotoCleanup-${c}`).get()).data();
  assert.ok(state1.cursor && state1.cursor.afterId);
  const left1 = await photosLeft();

  // Run 2: continues after the cursor (never rescans the first page).
  const [r2] = await cleanupClockEventPhotosRun(now, { pageSize: 3, maxPages: 1 });
  assert.equal(r2.scanned, 3);
  assert.equal(r2.passComplete, false);
  assert.ok((await photosLeft()) <= left1);

  // Run 3: no limit -> finishes the pass, cursor reset.
  const [r3] = await cleanupClockEventPhotosRun(now, { pageSize: 3 });
  assert.equal(r3.passComplete, true);
  const state3 = (await db.doc(`jobState/clockPhotoCleanup-${c}`).get()).data();
  assert.equal(state3.cursor, null);
  assert.ok(state3.lastPassCompletedAt);

  // Every old photo gone exactly once; recent, blocked and late-resolved kept.
  assert.equal(r1.scanned + r2.scanned + r3.scanned, 11);
  assert.equal(r1.deleted + r2.deleted + r3.deleted, old.length);
  assert.equal(r1.blockedByAlert + r2.blockedByAlert + r3.blockedByAlert, 1);
  assert.equal(r3.remaining, 4);
  for (const id of old) assert.equal((await eventRef(c, id).get()).data().photoUrl, undefined);
  for (const id of ["r1", "r2", "b1", "x1"]) assert.ok((await eventRef(c, id).get()).data().photoUrl);
  assert.equal(deletedPaths.length, old.length);
  assert.equal(new Set(deletedPaths).size, old.length);
});

test("cleanupClockEventPhotos: companies whose last pass is oldest go first; budget 0 does nothing", async () => {
  for (const c of ["br-a", "br-b"]) {
    await db.collection("companies").doc(c).set({ name: c });
    await eventRef(c, "o").set(clockEvent(c, "o", 120));
  }
  await db.doc("jobState/clockPhotoCleanup-br-a").set({ job: "clockPhotoCleanup", companyId: "br-a", cursor: null, lastPassCompletedAt: ts(Date.now() - DAY) });
  const order = (await cleanupClockEventPhotosRun(Date.now())).map((r) => r.companyId);
  assert.deepEqual(order, ["br-b", "br-a"]);
  await eventRef("br-a", "o2").set(clockEvent("br-a", "o2", 120));
  assert.deepEqual(await cleanupClockEventPhotosRun(Date.now(), { budgetMs: 0 }), []);
  assert.ok((await eventRef("br-a", "o2").get()).data().photoUrl);
});

// ---- Audit 12/02 (item 2): canceled + deactivated sweeps paged / budgeted ----
const { cleanupCanceledCompanyPhotosRun, cleanupDeactivatedEmployeePhotosRun } = require("../lib/biometricRetention.js");

test("cleanupCanceledCompanyPhotos: 650 photos over 3 pages all cleared; budget 0 = untouched + not marked", async () => {
  const c = "br-canceled-many";
  await db.collection("companies").doc(c).set({
    name: "Co",
    planTier: "pro_tier1",
    planCanceledAt: ts(Date.now() - 95 * DAY),
    biometricPhotosWipedAt: null,
  });
  await seedEmployee(c);
  const ids = Array.from({ length: 650 }, (_, i) => `ev${String(i).padStart(4, "0")}`);
  for (let i = 0; i < ids.length; i += 400) {
    const b = db.batch();
    for (const id of ids.slice(i, i + 400)) b.set(eventRef(c, id), clockEvent(c, id, 10));
    await b.commit();
  }

  const none = await cleanupCanceledCompanyPhotosRun(Date.now(), 0);
  assert.equal(none.swept, 0);
  assert.equal(none.skipped, 1);
  assert.equal((await db.doc(`companies/${c}`).get()).data().biometricPhotosWipedAt, null);

  const res = await cleanupCanceledCompanyPhotosRun(Date.now());
  assert.equal(res.swept, 1);
  const left = await db.collection(`companies/${c}/clockEvents`).where("photoUrl", "!=", null).count().get();
  assert.equal(left.data().count, 0);
  const marked = await db.collection(`companies/${c}/clockEvents`).where("photoRemovedAt", "!=", null).count().get();
  assert.equal(marked.data().count, 650);
  assert.equal((await db.doc(`companies/${c}/employees/emp1`).get()).data().photoUrl, undefined);
  assert.ok((await db.doc(`companies/${c}`).get()).data().biometricPhotosWipedAt);
});

test("cleanupDeactivatedEmployeePhotos: every company swept, each counted; budget 0 starts none", async () => {
  for (const c of ["br-d1", "br-d2", "br-d3"]) {
    await db.collection("companies").doc(c).set({ name: c, planTier: "pro_tier1" });
    await db.collection("companies").doc(c).collection("employees").doc("emp1").set({
      name: "Ana",
      active: false,
      deactivatedAt: ts(Date.now() - 400 * DAY),
      photoUrl: urlFor(`companies/${c}/employees/emp1/reference.jpg`),
    });
  }
  const none = await cleanupDeactivatedEmployeePhotosRun(Date.now(), 0);
  assert.deepEqual(none, { swept: 0, failed: 0, skipped: 3 });
  assert.ok((await db.doc("companies/br-d1/employees/emp1").get()).data().photoUrl);

  const res = await cleanupDeactivatedEmployeePhotosRun(Date.now());
  assert.deepEqual(res, { swept: 3, failed: 0, skipped: 0 });
  for (const c of ["br-d1", "br-d2", "br-d3"]) {
    assert.equal((await db.doc(`companies/${c}/employees/emp1`).get()).data().photoUrl, undefined);
  }
});
