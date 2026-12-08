// Timesheet Approvals Filter (lib/approvalsFilters.ts). Plain Node.
// Run via: node --test test/approvalsFilters.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const {
  filterApprovalRows,
  activeApprovalsFilterCount,
  approvalsFilterOptions,
  EMPTY_APPROVALS_FILTERS: EMPTY,
  NO_SITE,
  NO_JOB,
  CUSTOM_JOB,
} = await import("../lib/approvalsFilters.ts");

const row = (id, extra = {}) => ({
  id,
  siteId: "s1",
  siteName: "Bar One",
  companyName: "Main Co",
  status: "pending",
  hours: 8,
  breakHours: 0.5,
  overtimeHours: 0,
  tipCents: 0,
  jobId: null,
  defaultJobId: "j1",
  clockInEvent: { source: "pin", deviceId: "d1", deviceNameSnapshot: "Front iPad" },
  clockOutEvent: { source: "employeeApp" },
  ...extra,
});

const ROWS = [
  row("a"),
  row("b", { siteId: "s2", siteName: "Bar Two", companyName: "Sub LLC", status: "approved", hours: 10, breakHours: 0, overtimeHours: 2, tipCents: 500, jobId: "j2" }),
  row("c", { siteId: null, siteName: "", hours: 3, defaultJobId: null, clockInEvent: { source: "kiosk", deviceNameSnapshot: "Kiosk 1" } }),
  row("d", { hours: null, breakHours: null }), // still clocked in
];
const ids = (list) => list.map((r) => r.id);
const ALL_COLS = ["name", "company", "site", "job", "break", "overtimeHours", "tips", "clockInType", "clockOutType", "clockInDevice", "clockOutDevice", "worked", "status"];
const DEFAULT_COLS = ["name", "company", "site", "job", "time", "break", "worked", "status"];

test("site / company / status", () => {
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, siteId: "s2" }, DEFAULT_COLS)), ["b"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, siteId: NO_SITE }, DEFAULT_COLS)), ["c"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, company: "Sub LLC" }, DEFAULT_COLS)), ["b"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, status: "approved" }, DEFAULT_COLS)), ["b"]);
});

test("worked over / under X hours (worked = shift - break; open shifts never match)", () => {
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, overHours: "8" }, DEFAULT_COLS)), ["b"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, overHours: "7" }, DEFAULT_COLS)), ["a", "b"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, underHours: "4" }, DEFAULT_COLS)), ["c"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, overHours: "2", underHours: "9" }, DEFAULT_COLS)), ["a", "c"]);
  // Junk input is ignored, not "match nothing".
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, overHours: "abc" }, DEFAULT_COLS)), ["a", "b", "c", "d"]);
});

test("column filters apply only while their column shows", () => {
  const f = { ...EMPTY, hasTips: "yes", clockInType: "Kiosk" };
  assert.deepEqual(ids(filterApprovalRows(ROWS, f, DEFAULT_COLS)), ["a", "b", "c", "d"]);
  assert.equal(activeApprovalsFilterCount(f, DEFAULT_COLS), 0);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, hasTips: "yes" }, ALL_COLS)), ["b"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, clockInType: "Kiosk" }, ALL_COLS)), ["c"]);
  assert.equal(activeApprovalsFilterCount(f, ALL_COLS), 2);
});

test("job, break, overtime, device", () => {
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, jobId: "j1" }, DEFAULT_COLS)), ["a", "d"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, jobId: NO_JOB }, DEFAULT_COLS)), ["c"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, hasBreak: "no" }, DEFAULT_COLS)), ["b", "d"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, hasOvertime: "yes" }, ALL_COLS)), ["b"]);
  assert.deepEqual(ids(filterApprovalRows(ROWS, { ...EMPTY, clockInDevice: "Front iPad" }, ALL_COLS)), ["a", "b", "d"]);
});

test("options come from the rows", () => {
  const o = approvalsFilterOptions(ROWS);
  assert.deepEqual(o.sites, [{ id: "s1", name: "Bar One" }, { id: "s2", name: "Bar Two" }]);
  assert.equal(o.anyNoSite, true);
  assert.deepEqual(o.companies, ["Main Co", "Sub LLC"]);
  assert.deepEqual(o.jobIds, ["j1", "j2"]);
  assert.equal(o.anyNotSpecified, true);
  assert.equal(o.anyCustomized, false);
  assert.ok(o.clockInTypes.includes("Kiosk"));
});

test("no job: Customized (employee has a set rate) vs Not specified", () => {
  const rows = [
    row("custom", { defaultJobId: null, defaultCustomRate: 15 }),
    row("none", { defaultJobId: null, defaultCustomRate: null }),
    row("job", {}),
  ];
  assert.deepEqual(ids(filterApprovalRows(rows, { ...EMPTY, jobId: CUSTOM_JOB }, DEFAULT_COLS)), ["custom"]);
  assert.deepEqual(ids(filterApprovalRows(rows, { ...EMPTY, jobId: NO_JOB }, DEFAULT_COLS)), ["none"]);
  const o = approvalsFilterOptions(rows);
  assert.equal(o.anyCustomized, true);
  assert.equal(o.anyNotSpecified, true);
});

test("Declined (12/08): hidden from Any / Pending / Approved, shown only with Status = Declined", () => {
  const rows = [...ROWS, row("e", { status: "declined" }), row("f", { siteId: "s2", status: "declined" })];
  assert.deepEqual(ids(filterApprovalRows(rows, EMPTY, DEFAULT_COLS)), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(filterApprovalRows(rows, { ...EMPTY, status: "pending" }, DEFAULT_COLS)), ["a", "c", "d"]);
  assert.deepEqual(ids(filterApprovalRows(rows, { ...EMPTY, status: "declined" }, DEFAULT_COLS)), ["e", "f"]);
  // The "Declined (N)" count follows the Site filter.
  assert.deepEqual(ids(filterApprovalRows(rows, { ...EMPTY, status: "declined", siteId: "s2" }, DEFAULT_COLS)), ["f"]);
});
