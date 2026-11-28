// Employees Filter (lib/employeeFilters.ts). Plain Node.
// Run via: node --test test/employeeFilters.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const {
  filterEmployees,
  activeEmployeeFilterCount,
  EMPTY_EMPLOYEE_FILTERS: EMPTY,
  NO_TAG,
  NO_JOB,
  CUSTOM_JOB,
  NO_SITE,
  MAIN_COMPANY,
} = await import("../lib/employeeFilters.ts");

const emp = (id, extra = {}) => ({ id, active: true, assignedSiteIds: ["s1"], jobId: "j1", subcontractorId: null, ...extra });
const ids = (rows) => rows.map((r) => r.id);

const list = [
  emp("admin", { isAdmin: true, appAccess: true }),
  emp("sup", { isSupervisor: true, jobId: null, jobTitle: "Foreman", hourlyRate: 20 }),
  emp("app", { appAccess: true, assignedSiteIds: ["s2"], subcontractorId: "sub1" }),
  emp("kiosk", { kiosk: true, assignedSiteIds: [], jobId: null }),
  emp("plain", { active: false, jobId: null, jobTitle: "Helper", hourlyRate: 0 }),
];

test("empty filters keep everyone", () => {
  assert.deepEqual(ids(filterEmployees(list, EMPTY)), ids(list));
  assert.equal(activeEmployeeFilterCount(EMPTY), 0);
});

test("tag filter, highest role wins, No tag = website-only", () => {
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, tag: "admin" })), ["admin"]);
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, tag: "employee" })), ["app"]);
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, tag: "kiosk" })), ["kiosk"]);
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, tag: NO_TAG })), ["plain"]);
});

test("job filter: job id, Customized (set rate), Not specified (no rate; a typed title alone doesn't count)", () => {
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, jobId: "j1" })), ["admin", "app"]);
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, jobId: CUSTOM_JOB })), ["sup"]);
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, jobId: NO_JOB })), ["kiosk", "plain"]);
});

test("company, status, site", () => {
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, company: "sub1" })), ["app"]);
  assert.equal(filterEmployees(list, { ...EMPTY, company: MAIN_COMPANY }).length, 4);
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, status: "inactive" })), ["plain"]);
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, siteId: "s2" })), ["app"]);
  assert.deepEqual(ids(filterEmployees(list, { ...EMPTY, siteId: NO_SITE })), ["kiosk"]);
});

test("filters combine and are counted", () => {
  const f = { ...EMPTY, tag: "employee", siteId: "s1" };
  assert.deepEqual(ids(filterEmployees(list, f)), []);
  assert.equal(activeEmployeeFilterCount(f), 2);
});
