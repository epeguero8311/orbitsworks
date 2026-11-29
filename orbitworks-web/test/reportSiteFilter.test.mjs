// Task 8 - Reports job site picker (lib/reportSiteFilter.ts + the site
// options of lib/reportOvertime.ts buildOvertimeReportRows). Plain Node.
// Run via: node --test test/reportSiteFilter.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const {
  reportSiteOptions,
  siteFilterFor,
  siteIdsForServer,
  singleSiteLabel,
  filterEventsBySite,
  linkedRecordAllowed,
} = await import("../lib/reportSiteFilter.ts");
const { buildOvertimeReportRows, dayTotalsFromRows } = await import("../lib/reportOvertime.ts");
const { resolveAdminAccess, EVERY_PERMISSION } = await import("../lib/adminAccess.ts");

// Chicago (CST, UTC-6) local time on Nov <day> 2026. Mon = Nov 16.
const ct = (day, hour, minute = 0) => Date.UTC(2026, 10, day, hour + 6, minute);

const SITES = [
  { id: "C", name: "Site C", active: true },
  { id: "A", name: "Site A", active: true },
  { id: "B", name: "Site B", active: true },
  { id: "Z", name: "Old Site", active: false },
];
const owner = resolveAdminAccess("owner", null);
const admin = (sites) => resolveAdminAccess("admin", { level: "admin", sites, permissions: EVERY_PERMISSION });
const values = (opts) => opts.map((o) => o.value);

test("picker lists only the admin's own options; Unassigned only with access (req 3-4)", () => {
  assert.deepEqual(values(reportSiteOptions(SITES, owner)), ["A", "B", "C", "Z", "unassigned"], "owner: active, then inactive (B1), then Unassigned");
  assert.equal(reportSiteOptions(SITES, owner).find((o) => o.value === "Z").inactive, true);
  assert.deepEqual(values(reportSiteOptions(SITES, resolveAdminAccess("admin", { level: "full" }))), ["A", "B", "C", "Z", "unassigned"], "Full access");
  assert.deepEqual(values(reportSiteOptions(SITES, admin("all"))), ["A", "B", "C", "Z", "unassigned"], "All sites admin");
  assert.deepEqual(values(reportSiteOptions(SITES, resolveAdminAccess("admin", null))), ["A", "B", "C", "Z", "unassigned"], "legacy admin");
  assert.deepEqual(values(reportSiteOptions(SITES, admin(["A", "B"]))), ["A", "B"]);
  assert.deepEqual(values(reportSiteOptions(SITES, admin(["A", "B", "unassigned"]))), ["A", "B", "unassigned"]);
  // A deleted site still in the admin's list is not an option.
  assert.deepEqual(values(reportSiteOptions(SITES, admin(["A", "gone"]))), ["A"]);
  assert.deepEqual(values(reportSiteOptions(SITES, admin([]))), []);
});

test("one option = 'Site: A' label (req 5); Unassigned-only too", () => {
  assert.equal(singleSiteLabel(reportSiteOptions(SITES, admin(["A"]))), "Site: Site A");
  assert.equal(singleSiteLabel(reportSiteOptions(SITES, admin(["unassigned"]))), "Site: Unassigned");
  assert.equal(singleSiteLabel(reportSiteOptions(SITES, admin(["A", "B"]))), null);
});

test("selection -> filter: default / every option = no narrowing; a subset narrows", () => {
  const opts = reportSiteOptions(SITES, owner);
  assert.equal(siteFilterFor(opts, null), null);
  assert.equal(siteFilterFor(opts, ["A", "B", "C", "Z", "unassigned"]), null);
  assert.deepEqual([...siteFilterFor(opts, ["A", "unassigned"])].sort(), ["A", "unassigned"]);
  // A value that isn't one of the admin's options is dropped.
  const restricted = reportSiteOptions(SITES, admin(["A", "B"]));
  assert.deepEqual([...siteFilterFor(restricted, ["A", "C"])], ["A"]);
  assert.equal(siteIdsForServer(null), undefined);
  assert.deepEqual(siteIdsForServer(new Set(["B", "A"])), ["A", "B"]);
});

test("events follow their session's clock-in site; no clock-in in range = left out when narrowed", () => {
  const ev = (id, type, h, siteId, employeeId = "juan") => ({ id, employeeId, type, siteId, ms: ct(16, h) });
  const events = [
    ev("orphanOut", "out", 6, "A"), // session started before the range
    ev("inA", "in", 7, "A"),
    ev("bA", "breakStart", 9, null), // break events carry no site of their own
    ev("beA", "breakEnd", 10, null),
    ev("outA", "out", 12, "C"), // clocked out somewhere else: still the A shift
    ev("inC", "in", 13, "C"),
    ev("outC", "out", 22, "C"),
    ev("inN", "in", 8, null, "ana"),
    ev("outN", "out", 9, null, "ana"),
  ];
  const ms = (e) => e.ms;
  assert.equal(filterEventsBySite(events, ms, null).length, events.length, "no filter = everything");
  assert.deepEqual(filterEventsBySite(events, ms, new Set(["A"])).map((e) => e.id), ["inA", "bA", "beA", "outA"]);
  assert.deepEqual(filterEventsBySite(events, ms, new Set(["unassigned"])).map((e) => e.id), ["inN", "outN"]);
  const clockInSite = new Map([["inA", "A"], ["inC", "C"]]);
  assert.equal(linkedRecordAllowed(new Set(["A"]), clockInSite, "inA", "C"), true, "a note goes by its shift's site");
  assert.equal(linkedRecordAllowed(new Set(["A"]), clockInSite, "inC", "A"), false);
  assert.equal(linkedRecordAllowed(new Set(["A"]), clockInSite, undefined, "A"), true, "a site note goes by its own site");
  assert.equal(linkedRecordAllowed(new Set(["A"]), clockInSite, undefined, null), false, "no site = Unassigned");
});

// ---- Overtime: computed on the full day/week, only picked rows show ----
const JOBS = new Map([["laborer", { id: "laborer", name: "Laborer", hourlyRate: 20, active: true }]]);
const EMP = new Map([["juan", { name: "Juan", defaultJobId: "laborer", customRate: null, isSubcontractor: false, subcontractorName: null }]]);
const OT = {
  enabled: true,
  weeklyThresholdHours: 40,
  dailyThresholdHours: 8,
  weekStartsOn: 1,
  multiplier: 1.5,
  roundOvertimeMinutes: 0,
  automaticBreakMinutes: 0,
  minimumShiftHours: 0,
  timeZone: "America/Chicago",
};
function rows(shifts, extra = {}, settings = {}) {
  return buildOvertimeReportRows({
    shifts,
    employees: EMP,
    jobs: JOBS,
    jobIdByClockInId: new Map(),
    autoBreakByClockInId: new Map(),
    settings: { ...OT, ...settings },
    roundDailyMinutes: 0,
    startDate: "2026-11-16",
    endDate: "2026-11-22",
    ...extra,
  });
}
const pick = (r) => [r.kind, r.clockedMinutes / 60, r.breakMinutes / 60, r.workedMinutes / 60, r.overtimeMinutes / 60, r.pay];

test("Juan: Mon 5h Site A + 9h Site C, daily OT after 8 -> Site A view = 5h, OT 0 (the 6h OT stays on C)", () => {
  const shifts = [
    { id: "sA", employeeId: "juan", startMs: ct(16, 6), endMs: ct(16, 11), breakMs: 0 },
    { id: "sC", employeeId: "juan", startMs: ct(16, 12), endMs: ct(16, 21), breakMs: 0 },
  ];
  // Site A view (direct path): OT on every shift, only A's row.
  const siteA = rows(shifts, { visibleClockInIds: new Set(["sA"]) });
  assert.deepEqual(siteA.map(pick), [["single", 5, 0, 5, 0, 100]]);
  // Site C view: the 6h OT is on the C shift.
  const siteC = rows(shifts, { visibleClockInIds: new Set(["sC"]) });
  assert.deepEqual(siteC.map(pick), [["single", 9, 0, 9, 6, 3 * 20 + 6 * 30]]);
  // The "All sites that day" line: 14h worked, 6h OT.
  assert.deepEqual(dayTotalsFromRows(rows(shifts)).get("juan__2026-11-16"), { workedMinutes: 14 * 60, overtimeMinutes: 6 * 60 });
  // Restricted admin (server path): only sA comes back, with the server's
  // all-sites numbers -> the same Site A row.
  const server = rows([shifts[0]], {
    frozenOvertimeMinutesByClockInId: new Map([["sA", 0]]),
    allSitesShiftMinutes: new Map([["sA", { workedMinutes: 300, overtimeMinutes: 0 }]]),
  });
  assert.deepEqual(server.map(pick), siteA.map(pick));
});

test("Automatic Break with Overtime ON: the narrowed view matches the full-day run (H1)", () => {
  // 30 min Automatic Break once per day for a day over 6h, landing on the
  // day's last closed shift. A 5h + C 4h = 9h clocked -> 8.5h worked, 0.5h OT.
  const ab = { automaticBreakMinutes: 30, minimumShiftHours: 6 };
  const shifts = [
    { id: "sA", employeeId: "juan", startMs: ct(17, 6), endMs: ct(17, 11), breakMs: 0 },
    { id: "sC", employeeId: "juan", startMs: ct(17, 12), endMs: ct(17, 16), breakMs: 0 },
  ];
  const full = rows(shifts, {}, ab);
  // One job, so the full view is one row: 9h clocked, 0.5h break, 8.5h worked, 0.5h OT.
  assert.deepEqual(full.map(pick).map((r) => r.slice(0, 5)), [["single", 9, 0.5, 8.5, 0.5]]);

  // Site C view: C carries the day's break and the OT, exactly as in the full run.
  const siteC = rows(shifts, { visibleClockInIds: new Set(["sC"]) }, ab);
  assert.deepEqual(siteC.map(pick).map((r) => r.slice(0, 5)), [["single", 4, 0.5, 3.5, 0.5]]);
  // Site A view: no break, no OT on A.
  const siteA = rows(shifts, { visibleClockInIds: new Set(["sA"]) }, ab);
  assert.deepEqual(siteA.map(pick).map((r) => r.slice(0, 5)), [["single", 5, 0, 5, 0]]);
  // The two narrowed views add up to the full day.
  assert.equal(siteA[0].workedMinutes + siteC[0].workedMinutes, full[0].workedMinutes);
  assert.equal(siteA[0].overtimeMinutes + siteC[0].overtimeMinutes, full[0].overtimeMinutes);

  // Computing C on its own (the old restricted path) gets it wrong: 4h is
  // under the 6h minimum, so no break and no OT.
  const alone = rows([shifts[1]], {}, ab);
  assert.deepEqual(alone.map(pick).map((r) => r.slice(0, 5)), [["single", 4, 0, 4, 0]]);
  // ...the server's all-sites numbers (getShiftData workedMinutes + OT) fix it.
  const server = rows([shifts[1]], {
    frozenOvertimeMinutesByClockInId: new Map([["sC", 30]]),
    allSitesShiftMinutes: new Map([["sC", { workedMinutes: 210, overtimeMinutes: 30 }]]),
  }, ab);
  assert.deepEqual(server.map(pick), siteC.map(pick));
});

test("narrowed day with no picked shift = no row; unfiltered rows unchanged", () => {
  const shifts = [{ id: "sC", employeeId: "juan", startMs: ct(18, 7), endMs: ct(18, 15), breakMs: 0 }];
  assert.deepEqual(rows(shifts, { visibleClockInIds: new Set() }), []);
  assert.deepEqual(rows(shifts, { visibleClockInIds: new Set(["sC"]) }), rows(shifts));
});

test("E1 change: Employees sheet = shown shift OR assigned to a shown site (no sites = Unassigned)", async () => {
  const { employeeInSites } = await import("../lib/reportSiteFilter.ts");
  const shift = new Set(["worked-c"]);
  const picked = new Set(["A", "B"]);
  assert.equal(employeeInSites("x", ["A"], picked, shift), true, "assigned to A");
  assert.equal(employeeInSites("x", ["C", "B"], picked, shift), true, "assigned to B (and C)");
  assert.equal(employeeInSites("x", ["C"], picked, shift), false, "C only");
  assert.equal(employeeInSites("worked-c", ["C"], picked, shift), true, "has a shown shift");
  assert.equal(employeeInSites("x", [], picked, shift), false, "no sites, Unassigned not shown");
  assert.equal(employeeInSites("x", undefined, new Set(["unassigned"]), shift), true, "no sites = Unassigned");
  assert.equal(employeeInSites("x", ["C"], null, shift), true, "not narrowed = everyone");
});
