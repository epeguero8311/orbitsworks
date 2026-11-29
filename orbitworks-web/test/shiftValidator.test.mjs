// Scheduling V1 Step 1 - lib/validators/shift.ts + the Scheduling permission.
// Plain Node. Run via: node --test test/shiftValidator.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { shiftInputSchema, endMinutesFromClock, SHIFT_ERRORS } = await import("../lib/validators/shift.ts");
import { resolveAdminAccess, hasPermission, accessClaimsFor, PERMISSION_LABELS } from "../lib/adminAccess.ts";

const base = { employeeId: "e1", siteId: "s1", jobId: "cook", day: "2026-11-30", start: 540, end: 1020, breakMin: 30 };
const errorsOf = (v) => {
  const r = shiftInputSchema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

test("a normal day shift and an overnight shift are valid", () => {
  assert.deepEqual(errorsOf(base), []);
  assert.deepEqual(errorsOf({ ...base, start: 1320, end: 1440 + 360 }), []); // 10 PM -> 6 AM
  assert.deepEqual(errorsOf({ ...base, jobId: null, repeatGroupId: "g1" }), []);
});

test("shape errors: missing employee/site, bad date, same time, > 24 h, odd break", () => {
  assert.deepEqual(errorsOf({ ...base, employeeId: "" }), [SHIFT_ERRORS.employee]);
  assert.deepEqual(errorsOf({ ...base, siteId: " " }), [SHIFT_ERRORS.site]);
  assert.deepEqual(errorsOf({ ...base, day: "2026-02-30" }), [SHIFT_ERRORS.day]);
  assert.deepEqual(errorsOf({ ...base, end: 540 }), [SHIFT_ERRORS.sameTime]);
  assert.deepEqual(errorsOf({ ...base, start: 0, end: 1441 }), [SHIFT_ERRORS.tooLong]);
  assert.deepEqual(errorsOf({ ...base, breakMin: 20 }), [SHIFT_ERRORS.breakMin]);
});

test("end before start = ends next day; same clock time stays invalid", () => {
  assert.equal(endMinutesFromClock(1320, 360), 1800);
  assert.equal(endMinutesFromClock(540, 1020), 1020);
  assert.equal(endMinutesFromClock(540, 540), 540);
});

test("Scheduling permission: owner/Full yes, legacy admin no (decision 5), restricted only when given", () => {
  assert.equal(PERMISSION_LABELS.scheduling, "Scheduling (add / edit shifts)");
  assert.equal(hasPermission(resolveAdminAccess("owner", null), "scheduling"), true);
  assert.equal(hasPermission(resolveAdminAccess("admin", { level: "full" }), "scheduling"), true);
  const legacy = resolveAdminAccess("admin", undefined);
  assert.equal(hasPermission(legacy, "scheduling"), false);
  assert.equal(accessClaimsFor(legacy).perms.includes("sch"), false);
  const off = resolveAdminAccess("admin", { level: "admin", sites: "all", permissions: { approveHours: true } });
  assert.equal(hasPermission(off, "scheduling"), false);
  const on = resolveAdminAccess("admin", { level: "admin", sites: ["s1"], permissions: { scheduling: true } });
  assert.equal(hasPermission(on, "scheduling"), true);
  assert.deepEqual(accessClaimsFor(on).perms, ["sch"]);
});
