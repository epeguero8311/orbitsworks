// Audit 12/02 (item 2): deactivateEmployeesBulk / deleteEmployeesBulk -
// caps, per-row { succeeded, failed } results.
// Run: firebase emulators:exec --only firestore,auth,storage "node --test test/bulkEmployees.test.js"
process.env.GCLOUD_PROJECT = "orbitworks-bulkemployees-test";
process.env.FIRESTORE_EMULATOR_HOST = "localhost:8090";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
process.env.FIREBASE_STORAGE_EMULATOR_HOST = "127.0.0.1:9199";
process.env.ALERTS_FEED_ENABLED = "false";
process.env.DEVICE_TRACKING_ENABLED = "false";
process.env.PUSH_NOTIFICATIONS_ENABLED = "false";

const test = require("node:test");
const assert = require("node:assert/strict");
const { db } = require("../lib/shared.js");
const funcs = require("../lib/index.js");

const auth = (c) => ({ uid: "owner-" + c, token: { role: "owner", companyId: c } });
const call = (fn, c, employeeIds) => funcs[fn].run({ data: { employeeIds }, auth: auth(c), rawRequest: {} });

async function seed(c, n) {
  await db.doc(`companies/${c}`).set({ name: c, planTier: "pro_tier1" });
  await db.doc(`users/owner-${c}`).set({ role: "owner", companyId: c });
  const ids = Array.from({ length: n }, (_, i) => `e${String(i).padStart(3, "0")}`);
  const b = db.batch();
  for (const id of ids) b.set(db.doc(`companies/${c}/employees/${id}`), { name: id, active: true, assignedSiteIds: [] });
  await b.commit();
  return ids;
}

test("deactivateEmployeesBulk: every row reported; a missing id is not-found; cap 200", async () => {
  const c = "bulk-deact";
  const ids = await seed(c, 30);
  const res = await call("deactivateEmployeesBulk", c, [...ids, "nobody", ids[0]]);
  assert.equal(res.succeeded.length, 30);
  assert.deepEqual(res.failed, [{ id: "nobody", reason: "not-found" }]);
  assert.equal(res.deactivatedCount, 30);
  const active = await db.collection(`companies/${c}/employees`).where("active", "==", true).get();
  assert.equal(active.size, 0);
  await assert.rejects(call("deactivateEmployeesBulk", c, Array.from({ length: 201 }, (_, i) => `x${i}`)), (e) => e.code === "invalid-argument");
});

test("deleteEmployeesBulk: every row reported; a missing id is not-found; cap 100", async () => {
  const c = "bulk-del";
  const ids = await seed(c, 12);
  const res = await call("deleteEmployeesBulk", c, [...ids, "nobody"]);
  assert.deepEqual([...res.succeeded].sort(), ids);
  assert.deepEqual(res.failed, [{ id: "nobody", reason: "not-found" }]);
  assert.equal(res.deletedCount, 12);
  const left = await db.collection(`companies/${c}/employees`).get();
  assert.equal(left.size, 0);
  await assert.rejects(call("deleteEmployeesBulk", c, Array.from({ length: 101 }, (_, i) => `x${i}`)), (e) => e.code === "invalid-argument");
});

// ---- Audit 12/02 (item 2): onEmployeeWrite recounts (idempotent) ----
test("recountEmployees: true counts without kiosks, repeated runs change nothing, deleted company untouched", async () => {
  const { recountEmployees } = require("../lib/employees.js");
  const c = "recount";
  await db.doc(`companies/${c}`).set({ name: c, activeEmployeeCount: 99, totalEmployeeCount: 99 });
  const emps = db.collection(`companies/${c}/employees`);
  await emps.doc("a").set({ name: "a", active: true });
  await emps.doc("b").set({ name: "b", active: true });
  await emps.doc("c").set({ name: "c", active: false });
  await emps.doc("k").set({ name: "kiosk", active: true, kiosk: true });

  assert.deepEqual(await recountEmployees(c), { activeEmployeeCount: 2, totalEmployeeCount: 3 });
  assert.deepEqual(await recountEmployees(c), { activeEmployeeCount: 2, totalEmployeeCount: 3 });
  const co = (await db.doc(`companies/${c}`).get()).data();
  assert.equal(co.activeEmployeeCount, 2);
  assert.equal(co.totalEmployeeCount, 3);

  // Many at once (simulated concurrent triggers) still end on the true count.
  await emps.doc("d").set({ name: "d", active: true });
  await Promise.all(Array.from({ length: 6 }, () => recountEmployees(c)));
  assert.equal((await db.doc(`companies/${c}`).get()).data().totalEmployeeCount, 4);

  assert.equal(await recountEmployees("no-such-company"), null);
  assert.equal((await db.doc("companies/no-such-company").get()).exists, false);
});
