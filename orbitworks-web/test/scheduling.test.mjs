// Scheduling V1 Step 2 - lib/scheduling.ts (hours, repeat, warnings).
// Plain Node. Run via: node --test test/scheduling.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const {
  addDays,
  followingInGroup,
  formatMinutes,
  formatShiftTime,
  nowInZone,
  repeatDays,
  repeatWeekdays,
  ticksForNewDate,
  scheduledMinutes,
  shiftWarnings,
  warningReadRange,
  weekStartOf,
  weekdayOrder,
} = await import("../lib/scheduling.ts");

const MON = 1;
const S = (day, start, end, extra = {}) => ({ employeeId: "e1", siteId: "A", day, start, end, breakMin: 0, ...extra });
const baseCtx = (candidates, others = [], over = {}) => ({
  candidates,
  others,
  employee: { active: true, assignedSiteIds: ["A"] },
  siteName: (id) => `Site ${id}`,
  weeklyOvertimeHours: 40,
  weekStartsOn: MON,
  minRestHours: 8,
  maxDayHours: 12,
  now: { day: "2026-11-01", minutes: 0 },
  checkPast: true,
  ...over,
});
const kinds = (w) => w.map((x) => x.kind).sort();

test("days + times: week start, order, formatting, next day", () => {
  assert.equal(weekStartOf("2026-12-03", MON), "2026-11-30"); // Thu -> Mon
  assert.equal(weekStartOf("2026-12-03", 0), "2026-11-29"); // Sunday start
  assert.deepEqual(weekdayOrder(MON), [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(formatMinutes(0), "12:00 AM");
  assert.equal(formatMinutes(780), "1:00 PM");
  assert.equal(formatShiftTime({ start: 1320, end: 1800 }), "10:00 PM - 6:00 AM (next day)");
  assert.deepEqual(nowInZone(Date.UTC(2026, 10, 30, 3, 30), "America/Chicago"), { day: "2026-11-29", minutes: 21 * 60 + 30 });
});

test("scheduled hours: overlaps counted once, minus planned breaks", () => {
  assert.equal(scheduledMinutes([S("2026-11-30", 540, 1020, { breakMin: 30 })]), 450);
  // 9-5 at A and 1-7 at B overlap 1-5: covered 9-7 = 10 h, no breaks.
  assert.equal(scheduledMinutes([S("2026-11-30", 540, 1020), S("2026-11-30", 780, 1140, { siteId: "B" })]), 600);
  // Overnight 10 PM - 6 AM = 8 h.
  assert.equal(scheduledMinutes([S("2026-11-30", 1320, 1800)]), 480);
});

test("repeat: Mon/Wed/Fri for 2 weeks from Mon Nov 30 (answer 5 example)", () => {
  assert.deepEqual(repeatDays("2026-11-30", [1, 3, 5], 2, MON), [
    "2026-11-30", "2026-12-02", "2026-12-04", "2026-12-07", "2026-12-09", "2026-12-11",
  ]);
  // Starting mid-week: days before the date are skipped.
  assert.deepEqual(repeatDays("2026-12-02", [1, 3, 5], 1, MON), ["2026-12-02", "2026-12-04"]);
});

test("repeat weekdays: the date's weekday follows the date, hand-ticked days stay", () => {
  // 2026-11-30 = Monday, 2026-12-03 = Thursday.
  assert.deepEqual(repeatWeekdays("2026-11-30", {}), [1]);
  // Date moved Monday -> Thursday: Monday is gone (the old bug kept it).
  assert.deepEqual(repeatWeekdays("2026-12-03", ticksForNewDate({})), [4]);
  assert.deepEqual(repeatDays("2026-12-03", repeatWeekdays("2026-12-03", {}), 2, MON), ["2026-12-03", "2026-12-10"]);
  // Wednesday + Friday ticked by hand, then the date moves.
  assert.deepEqual(repeatWeekdays("2026-11-30", { 3: true, 5: true }), [1, 3, 5]);
  assert.deepEqual(repeatWeekdays("2026-12-03", ticksForNewDate({ 3: true, 5: true })), [3, 4, 5]);
  // Through a cleared date (the input goes empty while typing).
  assert.deepEqual(repeatWeekdays("", { 3: true }), [3]);
  // Own weekday unticked by hand stays off until the date changes.
  assert.deepEqual(repeatWeekdays("2026-11-30", { 1: false, 3: true }), [3]);
  assert.deepEqual(repeatWeekdays("2026-12-07", ticksForNewDate({ 1: false, 3: true })), [1, 3]);
});

test("this and following: same group, on/after this day", () => {
  const g = [
    { id: "a", day: "2026-11-30", repeatGroupId: "g" },
    { id: "b", day: "2026-12-02", repeatGroupId: "g" },
    { id: "c", day: "2026-12-04", repeatGroupId: "g" },
    { id: "x", day: "2026-12-05", repeatGroupId: "other" },
  ];
  assert.deepEqual(followingInGroup(g, g[1]).map((s) => s.id), ["b", "c"]);
  assert.deepEqual(followingInGroup(g, { day: "2026-12-02", repeatGroupId: null }), []);
});

test("read range: 1 day around the candidates, widened to whole weeks", () => {
  // Repeat Thu Dec 3 + Mon Dec 7: Dec 2..Dec 8 -> weeks of Nov 30 and Dec 7.
  assert.deepEqual(warningReadRange(["2026-12-07", "2026-12-03"], MON), { from: "2026-11-30", to: "2026-12-13" });
  // A Monday candidate also reads the Sunday before (previous week).
  assert.deepEqual(warningReadRange(["2026-11-30"], MON), { from: "2026-11-23", to: "2026-12-06" });
});

test("repeat that crosses into a 2nd week goes over OT only there (saved shifts in week 2)", () => {
  // Repeat Mon-Fri 9-5 (8 h) for 2 weeks from Mon Nov 30. Week 1 = 40 h (not
  // over). Week 2 already has a saved Saturday 8 h shift -> 48 h, over 40.
  const days = repeatDays("2026-11-30", [1, 2, 3, 4, 5], 2, MON);
  assert.equal(days.length, 10);
  const saved = [S("2026-12-12", 540, 1020, { id: "sat" })];
  const w = shiftWarnings(baseCtx(days.map((d) => S(d, 540, 1020)), saved));
  const ot = w.filter((x) => x.kind === "overWeekly");
  assert.equal(ot.length, 1);
  assert.equal(ot[0].day, "2026-12-07");
  assert.match(ot[0].text, /48 h scheduled the week of Mon, Dec 7 - over 40 h/);
});

test("warnings: inactive, not assigned, next day, very long (>16h), past, rest, day max", () => {
  const w1 = shiftWarnings(
    baseCtx([S("2026-10-30", 480, 480 + 17 * 60, { siteId: "B" })], [], { employee: { active: false, assignedSiteIds: ["A"] } })
  );
  assert.deepEqual(kinds(w1), ["endsNextDay", "inPast", "inactive", "notAssigned", "overDayMax", "veryLong"]);
  // No assigned sites = no "not assigned" (same as isSiteMismatch).
  assert.deepEqual(kinds(shiftWarnings(baseCtx([S("2026-12-01", 540, 1020)], [], { employee: { active: true, assignedSiteIds: [] } }))), []);
  // 16 h exactly is not "very long" (but over 12 h a day).
  assert.deepEqual(kinds(shiftWarnings(baseCtx([S("2026-12-01", 0, 960)]))), ["overDayMax"]);
  // Short rest: prior day ends 11 PM, this starts 6 AM = 7 h.
  const rest = shiftWarnings(baseCtx([S("2026-12-02", 360, 840)], [S("2026-12-01", 900, 1380)]));
  assert.deepEqual(kinds(rest), ["shortRest"]);
  assert.match(rest[0].text, /Only 7 h rest/);
  // Starts in the past: off when checkPast is false (opening an old shift).
  assert.deepEqual(kinds(shiftWarnings(baseCtx([S("2026-10-30", 540, 1020)], [], { checkPast: false }))), []);
});

test("split shift: two same-day shifts save, no short-rest warning / Issue / tag; rest still flagged across days, day max still counts the total", async () => {
  const { shiftInputSchema } = await import("../lib/validators/shift.ts");
  const St = await import("../lib/scheduleStatus.ts");
  const lunch = S("2026-12-01", 660, 780, { id: "l" }); // 11-1
  const dinner = S("2026-12-01", 960, 1260, { id: "d" }); // 4-9
  for (const s of [lunch, dinner]) {
    assert.equal(shiftInputSchema.safeParse({ employeeId: "e1", siteId: "A", jobId: null, day: s.day, start: s.start, end: s.end, breakMin: 0 }).success, true);
  }
  assert.deepEqual(shiftWarnings(baseCtx([dinner], [lunch])), []);
  assert.deepEqual(shiftWarnings(baseCtx([lunch], [dinner])), []);
  // Next morning 4 AM: 7 h after the dinner shift, and the other way round.
  const early = S("2026-12-02", 240, 600, { id: "n" });
  assert.deepEqual(kinds(shiftWarnings(baseCtx([early], [lunch, dinner]))), ["shortRest"]);
  assert.deepEqual(kinds(shiftWarnings(baseCtx([dinner], [lunch, early]))), ["shortRest"]);
  // An overnight shift and the next day's shift are different days.
  const night = S("2026-12-01", 1320, 1800, { id: "o" }); // 10 PM - 6 AM
  assert.deepEqual(kinds(shiftWarnings(baseCtx([S("2026-12-02", 600, 900)], [night]))), ["shortRest"]);
  // Split day over 12 h in total: the day max still applies, no short rest.
  assert.deepEqual(kinds(shiftWarnings(baseCtx([S("2026-12-01", 840, 1290)], [S("2026-12-01", 480, 780)]))), ["overDayMax"]);
  // Issues panel + warning tag.
  const issues = (shifts) =>
    St.weekIssues({
      weekStart: "2026-11-30", employeeIds: ["e1"], employee: () => ({ active: true, assignedSiteIds: [] }), shifts,
      statuses: new Map(), unmatched: [], siteName: (id) => id, weeklyOvertimeHours: 40, weekStartsOn: MON, minRestHours: 8, maxDayHours: 12,
      timeLabel: () => "", rangeLabel: () => "",
    });
  assert.deepEqual(issues([lunch, dinner]), []);
  assert.equal(St.hasWarningTag(issues([lunch, dinner]), "e1"), false);
  assert.ok(issues([dinner, early]).some((i) => i.kind === "shortRest"));
  assert.equal(St.hasWarningTag(issues([dinner, early]), "e1"), true);
});

test("Day view: someone whose last shift was just deleted keeps an (empty, last) column", async () => {
  const D = await import("../lib/scheduleDay.ts");
  const W = await import("../lib/scheduleWeek.ts");
  const emps = [{ id: "a", name: "Ann", active: true }, { id: "b", name: "Bob", active: true }];
  const shifts = [{ ...S("2026-12-01", 540, 600), id: "x", employeeId: "b", jobId: null }];
  const cols = (keep, f = {}) => D.dayColumns(emps, shifts, "2026-12-01", { ...W.EMPTY_ROW_FILTERS, ...f }, () => null, keep);
  assert.deepEqual(cols().map((c) => c.employee.id), ["b"]);
  const kept = cols(new Set(["a"]), { siteIds: ["A"] });
  assert.deepEqual(kept.map((c) => [c.employee.id, c.segments.length, c.fromLastNight]), [["b", 1, false], ["a", 0, false]]);
});

test("warnings: double-booked same site vs also at another site (allowed, counted once)", () => {
  const same = shiftWarnings(baseCtx([S("2026-12-01", 540, 1020)], [S("2026-12-01", 600, 900, { id: "o" })]));
  assert.deepEqual(kinds(same), ["doubleBooked"]);
  const other = shiftWarnings(
    baseCtx([S("2026-12-01", 540, 1020)], [S("2026-12-01", 600, 900, { id: "o", siteId: "B" })], {
      employee: { active: true, assignedSiteIds: [] },
    })
  );
  assert.deepEqual(kinds(other), ["otherSite"]);
  assert.match(other[0].text, /Also at Site B at the same time - allowed, hours counted once/);
});

test("weekly OT warns even when the week is exactly at the threshold? no - only over", () => {
  const days = repeatDays("2026-11-30", [1, 2, 3, 4, 5], 1, MON);
  assert.deepEqual(kinds(shiftWarnings(baseCtx(days.map((d) => S(d, 540, 1020))))), []);
});

// ---- Step 3: week view (lib/scheduleWeek.ts) ----
const W = await import("../lib/scheduleWeek.ts");
const { weekDays } = await import("../lib/scheduling.ts");

test("week days follow overtimeWeekStartsOn (Mon, Sun, Sat)", () => {
  // Wed Dec 2 2026
  assert.deepEqual(weekDays(weekStartOf("2026-12-02", 1)), [
    "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06",
  ]);
  assert.equal(weekStartOf("2026-12-02", 0), "2026-11-29");
  assert.equal(weekStartOf("2026-12-02", 6), "2026-11-28");
  assert.equal(weekStartOf("2026-11-29", 1), "2026-11-23"); // Sunday belongs to the Mon week before
});

const jobNames = { j1: "Server", j2: "Cook" };
const jobName = (id) => jobNames[id];
const E = (id, over = {}) => ({ id, name: `Emp ${id}`, active: true, assignedSiteIds: ["A"], jobId: null, ...over });
const titleOf = (e) => W.mainTitle(e, jobName);
const WS = (employeeId, day, over = {}) => ({ employeeId, siteId: "A", jobId: null, day, start: 540, end: 1020, breakMin: 0, ...over });

test("main title: job name, else typed jobTitle, else null (Other)", () => {
  assert.equal(titleOf(E("a", { jobId: "j1" })), "Server");
  assert.equal(titleOf(E("a", { jobId: "gone", jobTitle: "Old" })), "Old");
  assert.equal(titleOf(E("a", { jobTitle: "  Valet " })), "Valet");
  assert.equal(titleOf(E("a")), null);
  assert.equal(W.groupOf(null), "Other");
});

test("group order: alphabetical (case-insensitive), Other last; names sorted inside", () => {
  const rows = [
    E("1", { name: "Zed", jobTitle: "valet" }),
    E("2", { name: "Amy" }),
    E("3", { name: "Bo", jobId: "j2" }),
    E("4", { name: "Al", jobId: "j1" }),
    E("5", { name: "Cy", jobId: "j2" }),
    E("6", { name: "Ann", jobTitle: "Bartender" }),
  ];
  const groups = W.groupRows(rows, titleOf);
  assert.deepEqual(groups.map((g) => g.name), ["Bartender", "Cook", "Server", "valet", "Other"]);
  assert.deepEqual(groups[1].employees.map((e) => e.name), ["Bo", "Cy"]);
  assert.equal(W.compareGroups("Other", "Zzz"), 1);
});

test("rows: active + anyone with a shift; site filter = assigned there or shift there", () => {
  const emps = [
    E("act"), // active, site A
    E("off", { active: false }), // inactive, no shift -> hidden
    E("offShift", { active: false, assignedSiteIds: [] }), // inactive with a shift -> shown
    E("b", { assignedSiteIds: ["B"] }), // site B only
    E("bShiftA", { assignedSiteIds: ["B"] }), // site B, shift at A
  ];
  const shifts = [WS("offShift", "2026-12-01", { siteId: "B" }), WS("bShiftA", "2026-12-02")];
  const ids = (f) => W.visibleEmployees(emps, shifts, { ...W.EMPTY_ROW_FILTERS, ...f }, titleOf).map((e) => e.id);
  assert.deepEqual(ids({}), ["act", "offShift", "b", "bShiftA"]);
  assert.deepEqual(ids({ siteIds: ["A"] }), ["act", "bShiftA"]);
  assert.deepEqual(ids({ siteIds: ["B"] }), ["offShift", "b", "bShiftA"]);
  // 12/02 multi-select: two sites = either one (OR).
  assert.deepEqual(ids({ siteIds: ["A", "B"] }), ["act", "offShift", "b", "bShiftA"]);
  // Only people with shifts: at the filtered site(s) when one is on.
  assert.deepEqual(ids({ onlyWithShifts: true }), ["offShift", "bShiftA"]);
  assert.deepEqual(ids({ siteIds: ["B"], onlyWithShifts: true }), ["offShift"]);
  // Show only overrides everything; several people = all of them.
  assert.deepEqual(ids({ siteIds: ["B"], onlyEmployeeIds: ["act"] }), ["act"]);
  assert.deepEqual(ids({ onlyEmployeeIds: ["b", "act"] }), ["act", "b"]);
});

test("12/02 rows: Status filter = someone with a shift (or worked item) of a picked status; AND with site", () => {
  const emps = [E("late"), E("done"), E("lateAtB"), E("worker"), E("none")];
  const items = [
    WS("late", "2026-12-01"),
    WS("done", "2026-12-01"),
    WS("lateAtB", "2026-12-01", { siteId: "B" }),
    { ...WS("worker", "2026-12-01"), worked: true },
  ];
  const status = (i) => ("worked" in i ? "worked" : i.employeeId === "done" ? "done" : "late");
  const ids = (f) => W.visibleEmployees(emps, items, { ...W.EMPTY_ROW_FILTERS, ...f }, titleOf, status).map((e) => e.id);
  assert.deepEqual(ids({ statuses: ["late"] }), ["late", "lateAtB"]);
  assert.deepEqual(ids({ statuses: ["late", "worked"] }), ["late", "lateAtB", "worker"]);
  assert.deepEqual(ids({ statuses: ["late"], siteIds: ["B"] }), ["lateAtB"]); // a late shift AT B
  assert.deepEqual(ids({ statuses: ["deleted"] }), []);
  // Status not known (clock data still loading) -> no match.
  assert.deepEqual(W.visibleEmployees(emps, items, { ...W.EMPTY_ROW_FILTERS, statuses: ["late"] }, titleOf).map((e) => e.id), []);
  assert.equal(W.itemMatches({ siteId: "A" }, { siteIds: [], statuses: [] }, null), true);
  assert.equal(W.itemMatches({ siteId: null }, { siteIds: ["A"], statuses: [] }, null), false);
});

test("Working on (weekdays): A Mon-Sun, B Mon + Fri, C Mon/Tue/Thu; deleted shifts never count", () => {
  // Week Mon Nov 30 - Sun Dec 6, 2026. Weekdays: 0 = Sun ... 3 = Wed, 4 = Thu, 5 = Fri.
  const WEEK = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];
  const [MON, TUE, , THU, FRI] = WEEK;
  const emps = [E("A"), E("B"), E("C")];
  const shifts = [
    ...WEEK.map((d) => WS("A", d)),
    WS("B", MON), WS("B", FRI),
    WS("C", MON), WS("C", TUE), WS("C", THU),
  ];
  const ids = (weekdays, list = shifts, over = {}) =>
    W.visibleEmployees(emps, list, { ...W.EMPTY_ROW_FILTERS, weekdays, ...over }, titleOf).map((e) => e.id);
  assert.deepEqual(ids([3]), ["A"]); // Wed
  assert.deepEqual(ids([4]), ["A", "C"]); // Thu
  assert.deepEqual(ids([5]), ["A", "B"]); // Fri
  assert.deepEqual(ids([4, 5]), ["A", "B", "C"]); // Thu + Fri (OR)
  assert.deepEqual(ids([]), ["A", "B", "C"]); // nothing picked = off
  // Wed + a DELETED shift for B on Wed -> still A only.
  const withDeleted = [...shifts, WS("B", "2026-12-02", { deletedAt: { toMillis: () => 1 }, deletedBy: "admin" })];
  assert.deepEqual(ids([3], withDeleted), ["A"]);
  // ...unless the Status filter asks for Deleted.
  const deletedStatus = (x) => (x.deletedBy ? "deleted" : "scheduled");
  assert.deepEqual(
    W.visibleEmployees(emps, withDeleted, { ...W.EMPTY_ROW_FILTERS, weekdays: [3], statuses: ["deleted"] }, titleOf, deletedStatus).map((e) => e.id),
    ["B"]
  );
  // AND with the site filter: the shift on that day must be at the site.
  const atB = [...shifts.filter((x) => !(x.employeeId === "C" && x.day === THU)), WS("C", THU, { siteId: "B" })];
  assert.deepEqual(ids([4], atB, { siteIds: ["B"] }), ["C"]);
  assert.deepEqual(ids([4], atB, { siteIds: ["A"] }), ["A"]);
  // AND with role.
  assert.deepEqual(ids([4, 5], shifts, { groups: ["Other"] }), ["A", "B", "C"]);
  // Per-day counts: only the picked days count.
  const counts = W.dayShiftCounts(WEEK, shifts, new Set(["A", "B", "C"]), { ...W.EMPTY_ROW_FILTERS, weekdays: [4, 5] });
  assert.deepEqual(Object.values(counts), [0, 0, 0, 2, 2, 0, 0]);
  // Non-picked days fade (itemMatches false), picked ones don't.
  assert.equal(W.itemMatches(WS("A", MON), { siteIds: [], statuses: [], weekdays: [4] }), false);
  assert.equal(W.itemMatches(WS("A", THU), { siteIds: [], statuses: [], weekdays: [4] }), true);
  // Weekdays, not dates: the same pick works the next week.
  assert.deepEqual(W.visibleEmployees(emps, [WS("B", "2026-12-11")], { ...W.EMPTY_ROW_FILTERS, weekdays: [5] }, titleOf).map((e) => e.id), ["B"]);
  assert.equal(W.weekdayLabel(4), "Thu");
});

test("Working on: Week view only - Day view ignores it, its count and Clear filters keep it", () => {
  const f = { ...W.EMPTY_ROW_FILTERS, siteIds: ["A"], weekdays: [4, 5] };
  assert.deepEqual(W.filtersForView(f, "day").weekdays, []);
  assert.equal(W.filtersForView(f, "week"), f);
  assert.equal(W.activeFilterCount(f, "week"), 3);
  assert.equal(W.activeFilterCount(f, "day"), 1);
  assert.deepEqual(W.clearPanelFilters(f, "week").weekdays, []);
  assert.deepEqual(W.clearPanelFilters(f, "day").weekdays, [4, 5]);
  assert.deepEqual(W.clearAllFilters(f, "week"), W.EMPTY_ROW_FILTERS);
});

test("rows: role group + search on name or title", () => {
  const emps = [E("1", { name: "Ana Reyes", jobId: "j1" }), E("2", { name: "Luis Cook", jobId: "j2" }), E("3", { name: "Bo" })];
  const ids = (f) => W.visibleEmployees(emps, [], { ...W.EMPTY_ROW_FILTERS, ...f }, titleOf).map((e) => e.id);
  assert.deepEqual(ids({ groups: ["Server"] }), ["1"]);
  assert.deepEqual(ids({ groups: ["Other"] }), ["3"]);
  assert.deepEqual(ids({ groups: ["Server", "Other"] }), ["1", "3"]); // OR inside one filter
  assert.deepEqual(ids({ search: "cook" }), ["2"]);
  assert.deepEqual(ids({ search: "  SERV " }), ["1"]);
});

test("day header count: shown rows only, only the filtered site", () => {
  const days = ["2026-12-01", "2026-12-02"];
  const shifts = [WS("a", "2026-12-01"), WS("a", "2026-12-01", { siteId: "B" }), WS("hidden", "2026-12-01"), WS("a", "2026-12-09")];
  const F = (f) => ({ ...W.EMPTY_ROW_FILTERS, ...f });
  assert.deepEqual(W.dayShiftCounts(days, shifts, new Set(["a"]), F({})), { "2026-12-01": 2, "2026-12-02": 0 });
  assert.deepEqual(W.dayShiftCounts(days, shifts, new Set(["a"]), F({ siteIds: ["B"] })), { "2026-12-01": 1, "2026-12-02": 0 });
  assert.deepEqual(W.dayShiftCounts(days, shifts, new Set(["a"]), F({ siteIds: ["A", "B"] })), { "2026-12-01": 2, "2026-12-02": 0 });
  // 12/02 Status filter: only shifts with a picked status count.
  const st = (s) => (s.siteId === "B" ? "late" : "done");
  assert.deepEqual(W.dayShiftCounts(days, shifts, new Set(["a"]), F({ statuses: ["late"] }), st), { "2026-12-01": 1, "2026-12-02": 0 });
  assert.deepEqual(W.dayShiftCounts(days, shifts, new Set(["a"]), F({ siteIds: ["A"], statuses: ["late"] }), st), { "2026-12-01": 0, "2026-12-02": 0 });
});

test("most common times: highest count, tie -> earlier start; none -> fallback", () => {
  const fb = { start: 480, end: 1020 };
  assert.deepEqual(W.mostCommonTimes([], fb), fb);
  assert.deepEqual(
    W.mostCommonTimes([{ start: 600, end: 960 }, { start: 540, end: 1020 }, { start: 600, end: 960 }], fb),
    { start: 600, end: 960 }
  );
  assert.deepEqual(W.mostCommonTimes([{ start: 600, end: 960 }, { start: 540, end: 1020 }], fb), { start: 540, end: 1020 });
});

test("business hours fallback, short name, compact time", () => {
  assert.deepEqual(W.businessHoursMinutes({ open: "08:00", close: "17:30" }), { start: 480, end: 1050 });
  assert.deepEqual(W.businessHoursMinutes({ open: "18:00", close: "02:00" }), { start: 1080, end: 1560 });
  assert.equal(W.businessHoursMinutes({ open: "nope", close: "17:00" }), null);
  assert.equal(W.businessHoursMinutes(null), null);
  assert.equal(W.shortName("Ana Maria Reyes"), "Ana R.");
  assert.equal(W.shortName("Cher"), "Cher");
  assert.equal(W.formatCompactRange({ start: 540, end: 1050 }), "9a-5:30p");
  assert.equal(W.formatCompactRange({ start: 1320, end: 1500 }), "10p-1a");
  assert.equal(W.formatCompactMinutes(0), "12a");
});

// Shown week Mon Nov 30 - Sun Dec 6; previous week Nov 23-29. Today = Wed Dec 2.
const copyArgs = (shifts, over = {}) => ({
  weekStart: "2026-11-30",
  shifts,
  siteIds: [],
  today: "2026-12-02",
  isActiveEmployee: (id) => id !== "gone",
  isActiveSite: (id) => id !== "closed",
  ...over,
});

test("copy last week: +7 days, keeps job/break, skips already there / inactive / past", () => {
  const shifts = [
    WS("a", "2026-11-25", { jobId: "j2", breakMin: 30 }), // Wed -> Wed Dec 2 (today, not past): copy
    WS("a", "2026-11-26"), // Thu -> Dec 3, already there (break + job differ, still a dup)
    WS("a", "2026-12-03", { breakMin: 60, jobId: "j1" }),
    WS("gone", "2026-11-27"), // inactive employee
    WS("a", "2026-11-28", { siteId: "closed" }), // inactive site
    WS("a", "2026-11-23"), // Mon -> Nov 30, in the past
    WS("a", "2026-11-29", { start: 1320, end: 1800 }), // Sun overnight -> Dec 6: copy
    WS("a", "2026-11-22"), // two weeks back: ignored
    WS("a", "2026-11-30", { start: 600 }), // shown week itself: not a source
  ];
  const plan = W.planCopyLastWeek(copyArgs(shifts));
  assert.deepEqual(plan.toCopy, [
    { employeeId: "a", siteId: "A", jobId: "j2", day: "2026-12-02", start: 540, end: 1020, breakMin: 30 },
    { employeeId: "a", siteId: "A", jobId: null, day: "2026-12-06", start: 1320, end: 1800, breakMin: 0 },
  ]);
  assert.deepEqual([plan.already, plan.inactive, plan.past, plan.skipped], [1, 2, 1, 4]);
  assert.equal(W.copyConfirmText(plan), "Copy 2 shifts from last week? 4 skipped (1 already there, 2 inactive, 1 in the past).");
  assert.equal(W.copyResultText(2, 4), "Copied 2 shifts from last week, 4 skipped.");
});

test("copy last week: respects the site filter; same time at another site is not a duplicate", () => {
  const shifts = [WS("a", "2026-11-26"), WS("a", "2026-11-26", { siteId: "B" }), WS("a", "2026-12-03", { siteId: "B" })];
  const all = W.planCopyLastWeek(copyArgs(shifts));
  assert.deepEqual(all.toCopy.map((s) => s.siteId), ["A"]);
  assert.equal(all.already, 1);
  const onlyA = W.planCopyLastWeek(copyArgs(shifts, { siteIds: ["A"] }));
  assert.deepEqual([onlyA.toCopy.length, onlyA.skipped], [1, 0]);
  assert.equal(W.copyConfirmText(onlyA), "Copy 1 shift from last week?");
});

test("copy last week: identical shifts last week copy once; N = 0 -> nothing to copy", () => {
  const twin = W.planCopyLastWeek(copyArgs([WS("a", "2026-11-26"), WS("a", "2026-11-26")]));
  assert.deepEqual([twin.toCopy.length, twin.already], [1, 1]);
  const none = W.planCopyLastWeek(copyArgs([WS("a", "2026-11-23")]));
  assert.equal(none.toCopy.length, 0);
  assert.equal(W.NOTHING_TO_COPY, "Nothing new to copy from last week.");
});

test("batches of 500", () => {
  const parts = W.chunk(Array.from({ length: 1201 }, (_, i) => i), W.BATCH_LIMIT);
  assert.deepEqual(parts.map((p) => p.length), [500, 500, 201]);
  assert.deepEqual(W.chunk([], 500), []);
});

// ---- Step 4: Day view (lib/scheduleDay.ts) ----
const D = await import("../lib/scheduleDay.ts");
const DS = (employeeId, day, start, end, extra = {}) => ({ id: `${employeeId}-${day}-${start}`, employeeId, siteId: "A", jobId: null, day, start, end, breakMin: 0, ...extra });
const DE = (id, name, extra = {}) => ({ id, name, active: true, assignedSiteIds: ["A"], jobId: null, jobTitle: "", ...extra });

test("day segments: start day clipped at midnight (ends next day), night before = (cont.)", () => {
  const segs = D.daySegments(
    [DS("a", "2026-11-30", 1320, 1800), DS("a", "2026-12-01", 1080, 1560), DS("a", "2026-12-01", 540, 1020), DS("a", "2026-11-30", 540, 1020)],
    "2026-12-01"
  );
  assert.deepEqual(
    segs.map((g) => [g.top, g.bottom, g.cont, g.endsNextDay]),
    [
      [0, 360, true, false], // 10p-6a from last night
      [540, 1020, false, false],
      [1080, 1440, false, true], // 6p-2a, clipped at the bottom
    ]
  );
});

test("day columns: first start then name; last-night-only go last by name; hours = start day only", () => {
  const emps = [DE("z", "Zed"), DE("b", "Bea"), DE("a", "Ana"), DE("n", "Nia"), DE("m", "Max"), DE("off", "Off Today")];
  const shifts = [
    DS("z", "2026-11-30", 1320, 1800), // last night only
    DS("n", "2026-11-30", 1260, 1500), // last night only
    DS("b", "2026-12-01", 600, 900),
    DS("a", "2026-12-01", 600, 1080, { breakMin: 30 }),
    DS("m", "2026-12-01", 420, 600),
    DS("m", "2026-11-30", 1380, 1500), // also from last night, but starts today too
    DS("off", "2026-12-02", 540, 1020),
  ];
  const cols = D.dayColumns(emps, shifts, "2026-12-01", W.EMPTY_ROW_FILTERS, () => null);
  assert.deepEqual(cols.map((c) => c.employee.name), ["Max", "Ana", "Bea", "Nia", "Zed"]);
  assert.deepEqual(cols.map((c) => c.fromLastNight), [false, false, false, true, true]);
  assert.deepEqual(cols.map((c) => c.minutes), [180, 450, 300, 0, 0]);
});

test("day columns: site filter = a shift that day there; role, search, show only", () => {
  const emps = [DE("a", "Ana", { jobTitle: "Cook" }), DE("b", "Bea", { jobTitle: "Server" }), DE("c", "Cal", { jobTitle: "Cook" })];
  const shifts = [
    DS("a", "2026-12-01", 540, 1020),
    DS("b", "2026-12-01", 540, 1020, { siteId: "B" }),
    DS("c", "2026-11-30", 1320, 1560, { siteId: "B" }), // (cont.) at B
    DS("c", "2026-12-01", 600, 700),
  ];
  const t = (e) => e.jobTitle || null;
  const names = (f) => D.dayColumns(emps, shifts, "2026-12-01", { ...W.EMPTY_ROW_FILTERS, ...f }, t).map((c) => c.employee.name);
  assert.deepEqual(names({ siteIds: ["B"] }), ["Bea", "Cal"]);
  assert.deepEqual(names({ groups: ["Cook"] }), ["Ana", "Cal"]);
  assert.deepEqual(names({ groups: ["Cook", "Server"] }), ["Ana", "Bea", "Cal"]);
  assert.deepEqual(names({ siteIds: ["B"], groups: ["Cook"] }), ["Cal"]); // AND across filters
  assert.deepEqual(names({ search: "serv" }), ["Bea"]);
  assert.deepEqual(names({ onlyEmployeeIds: ["a"], siteIds: ["B"] }), ["Ana"]); // show only overrides
  assert.deepEqual(names({ onlyEmployeeIds: ["a", "c"] }), ["Ana", "Cal"]);
  assert.deepEqual(names({ onlyWithShifts: true }), ["Ana", "Bea", "Cal"]); // no effect in Day view
  // Cal keeps both blocks (other-site one gets faded in the UI).
  assert.equal(D.dayColumns(emps, shifts, "2026-12-01", { ...W.EMPTY_ROW_FILTERS, siteIds: ["B"] }, t)[1].segments.length, 2);
  // 12/02 Status filter: a block that day with a picked status.
  const st = (sh) => (sh.employeeId === "b" ? "notCompleted" : "done");
  const byStatus = (f) => D.dayColumns(emps, shifts, "2026-12-01", { ...W.EMPTY_ROW_FILTERS, ...f }, t, undefined, st).map((c) => c.employee.name);
  assert.deepEqual(byStatus({ statuses: ["notCompleted"] }), ["Bea"]);
  assert.deepEqual(byStatus({ statuses: ["notCompleted", "done"] }), ["Ana", "Bea", "Cal"]);
  assert.deepEqual(byStatus({ statuses: ["done"], siteIds: ["B"] }), ["Cal"]); // Cal's (cont.) block at B is done
});

test("lanes: overlaps side by side, touching = same lane, clusters separate", () => {
  const lanes = D.assignLanes([
    { top: 540, bottom: 1020 }, // 9-5
    { top: 600, bottom: 840 }, // 10-2 overlaps
    { top: 840, bottom: 1080 }, // 2-6 touches the 10-2 -> reuses lane 1
    { top: 1200, bottom: 1320 }, // 8-10p alone
  ]);
  assert.deepEqual(lanes, [
    { lane: 0, lanes: 2 },
    { lane: 1, lanes: 2 },
    { lane: 1, lanes: 2 },
    { lane: 0, lanes: 1 },
  ]);
  assert.deepEqual(D.assignLanes([]), []);
});

test("click position -> minutes snapped down to 15, inside the day", () => {
  assert.equal(D.minutesAtOffset(0, 48), 0);
  assert.equal(D.minutesAtOffset(8 * 48 + 11, 48), 480); // 8:13 -> 8:00
  assert.equal(D.minutesAtOffset(8 * 48 + 12, 48), 495); // 8:15
  assert.equal(D.minutesAtOffset(-5, 48), 0);
  assert.equal(D.minutesAtOffset(24 * 48 + 30, 48), 1425);
});

test("clicked-spot end: most common shift length (ties -> shorter), fallback 8h", () => {
  assert.equal(D.mostCommonLength([{ start: 540, end: 1020 }, { start: 600, end: 1080 }, { start: 600, end: 840 }]), 480);
  assert.equal(D.mostCommonLength([{ start: 540, end: 840 }, { start: 600, end: 1080 }]), 300);
  assert.equal(D.mostCommonLength([{ start: 1320, end: 1800 }]), 480);
  assert.equal(D.mostCommonLength([]), 480);
});

test("week -> day: today if in the shown week, else the week's first day; day label", () => {
  assert.equal(D.dayForWeek("2026-11-30", "2026-12-02"), "2026-12-02");
  assert.equal(D.dayForWeek("2026-12-07", "2026-12-02"), "2026-12-07");
  assert.equal(D.dayForWeek("2026-11-30", "2026-12-06"), "2026-12-06");
  assert.equal(D.dayLabel("2026-12-01"), "Tue, Dec 1, 2026");
});

test("header Add shift date: today in the shown week, else the week's first day; Day view = the shown day", () => {
  assert.equal(D.headerAddDay("week", "2026-12-02", "2026-11-30", "2026-12-02"), "2026-12-02");
  assert.equal(D.headerAddDay("week", "2026-12-02", "2026-12-07", "2026-12-02"), "2026-12-07"); // a later week
  assert.equal(D.headerAddDay("week", "2026-12-02", "2026-11-23", "2026-12-02"), "2026-11-23"); // an earlier week
  // The remembered Day view day doesn't matter in Week view.
  assert.equal(D.headerAddDay("week", "2026-12-04", "2026-11-30", "2026-12-06"), "2026-12-06");
  assert.equal(D.headerAddDay("day", "2026-12-10", "2026-12-07", "2026-12-02"), "2026-12-10");
});

// ---- Step 5: status colors, worked hours, issues (lib/scheduleStatus.ts) ----
const St = await import("../lib/scheduleStatus.ts");
const TZ = "America/Chicago";
const MIN = 60_000;
const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
const CE = (id, employeeId, type, ms, extra = {}) => ({ id, employeeId, type, siteId: "A", siteName: "Site A", timestamp: ts(ms), ...extra });
const at = (day, min) => St.zonedMs(day, min, TZ);

test("zonedMs: company wall time -> ms (CST), overnight end = next day", () => {
  assert.equal(at("2026-12-01", 540), Date.UTC(2026, 11, 1, 15));
  assert.equal(at("2026-12-01", 1500), Date.UTC(2026, 11, 2, 7));
  assert.equal(at("2026-07-01", 540), Date.UTC(2026, 6, 1, 14)); // CDT
});

test("sessions: breaks + live Automatic Break, approved = frozen settings, open = live to now", () => {
  const d = "2026-12-01";
  const events = [
    CE("i1", "e1", "in", at(d, 540)),
    CE("b1", "e1", "breakStart", at(d, 720)),
    CE("b2", "e1", "breakEnd", at(d, 735)),
    CE("o1", "e1", "out", at(d, 1020)),
    CE("i2", "e2", "in", at(d, 540)),
    CE("o2", "e2", "out", at(d, 1020)),
    CE("i3", "e3", "in", at(d, 600)),
    CE("b3", "e3", "breakStart", at(d, 660)),
  ];
  const approvals = new Map([["i2", { status: "approved", autoBreakMinutesApplied: 0 }]]);
  const now = at(d, 700);
  const s = St.buildWorkSessions(events, approvals, { minutes: 30, minShiftHours: 6 }, TZ, now);
  const by = Object.fromEntries(s.map((x) => [x.employeeId, x]));
  assert.equal(by.e1.workedMs / MIN, 480 - 15 - 30); // 8h - real 15 - auto 30
  assert.equal(by.e2.workedMs / MIN, 480); // approved with no auto break frozen
  assert.equal(by.e3.outMs, null);
  assert.equal(by.e3.workedMs / MIN, 60); // on break since 11:00, not counting
  assert.equal(by.e1.day, d);
  const byDay = St.workedByDay(s);
  assert.equal(St.workedMinutesIn(byDay, "e1", ["2026-11-30", d]), 435);
});

test("Dec 2: a future shift is only ever Scheduled - an open session from earlier in the week doesn't make it Working now", () => {
  const sess = { id: "open", employeeId: "e1", siteId: "A", siteName: "", inMs: at("2026-11-30", 540), outMs: null, workedMs: 0, day: "2026-11-30" };
  const spans = [
    { id: "mon", employeeId: "e1", siteId: "A", startMs: at("2026-11-30", 540), endMs: at("2026-11-30", 1020) },
    { id: "wed", employeeId: "e1", siteId: "A", startMs: at("2026-12-02", 540), endMs: at("2026-12-02", 1020) },
    { id: "fri", employeeId: "e1", siteId: "A", startMs: at("2026-12-04", 540), endMs: at("2026-12-04", 1020) },
  ];
  const now = at("2026-12-01", 600); // Tuesday
  const r = St.scheduleStatuses({ spans, sessions: [sess], nowMs: now, graceMin: 5, noClockInMin: 15, siteVisible: () => true });
  assert.equal(r.byShift.get("mon").kind, "working");
  assert.equal(r.byShift.get("wed").kind, "scheduled");
  assert.equal(r.byShift.get("fri").kind, "scheduled");
  // Never Late / No clock-in before the start either, at any grace.
  for (const id of ["wed", "fri"]) assert.ok(!["working", "late", "noClockIn"].includes(r.byShift.get(id).kind));
  // shiftStatus guard: a covered match before the start is ignored.
  const span = spans[1];
  assert.equal(St.shiftStatus(span, { session: sess, via: "covered" }, now, 5, 15).kind, "scheduled");
  // A real early clock-in (within 60 min) does show Working now.
  const early = { ...sess, id: "early", inMs: span.startMs - 10 * MIN };
  assert.equal(St.shiftStatus(span, { session: early, via: "clockIn" }, span.startMs - 5 * MIN, 5, 15).kind, "working");
});

test("Dec 2 soft delete: isDeletedShift, label, deleted shifts add no Day view minutes", () => {
  assert.equal(St.isDeletedShift({}), false);
  assert.equal(St.isDeletedShift({ deletedAt: null, deletedBy: null }), false);
  assert.equal(St.isDeletedShift({ deletedAt: ts(1) }), true);
  assert.equal(St.isDeletedShift({ deletedAt: null, deletedBy: "uid1" }), true); // pending server time
  assert.equal(St.statusLabel(St.DELETED_STATUS), "Deleted");
  assert.equal(St.deletedText({ deletedAt: ts(Date.UTC(2026, 11, 2, 21, 15)), deletedByName: "Sam" }, TZ), "Deleted by Sam · Dec 2, 3:15 PM");
  assert.equal(St.deletedText({ deletedAt: null, deletedByName: "" }, TZ), "Deleted");
  const emps = [{ id: "e1", name: "Ana", active: true, assignedSiteIds: ["A"] }];
  const live = { id: "a", employeeId: "e1", siteId: "A", jobId: null, day: "2026-12-01", start: 540, end: 600, breakMin: 0 };
  const gone = { ...live, id: "b", start: 700, end: 900, deletedAt: ts(1), deletedBy: "u" };
  const [col] = D.dayColumns(emps, [live, gone], "2026-12-01", W.EMPTY_ROW_FILTERS, () => null);
  assert.equal(col.segments.length, 2); // both shown
  assert.equal(col.minutes, 60); // only the live one counts
});

test("status: grace edge, 15-min no clock-in edge, covered never late, late stays late", () => {
  const span = { startMs: at("2026-12-01", 540), endMs: at("2026-12-01", 1020) };
  const sess = (inMin, outMin) => ({ id: "x", employeeId: "e1", siteId: "A", siteName: "", inMs: at("2026-12-01", inMin), outMs: outMin === null ? null : at("2026-12-01", outMin), workedMs: 0, day: "2026-12-01" });
  const now = at("2026-12-01", 600);
  assert.equal(St.shiftStatus(span, { session: sess(545, null), via: "clockIn" }, now, 5, 15).kind, "working"); // exactly 5 = on time
  const late = St.shiftStatus(span, { session: sess(546, null), via: "clockIn" }, now, 5, 15);
  assert.deepEqual([late.kind, late.lateMin, late.working], ["late", 6, true]);
  assert.equal(St.statusLabel(late), "Late by 6 min - working now");
  const lateDone = St.shiftStatus(span, { session: sess(560, 1020), via: "clockIn" }, at("2026-12-01", 1100), 5, 15);
  assert.equal(St.statusLabel(lateDone), "Late by 20 min - done");
  assert.equal(St.shiftStatus(span, { session: sess(300, null), via: "covered" }, now, 5, 15).kind, "working");
  assert.equal(St.shiftStatus(span, { session: sess(530, 1020), via: "clockIn" }, at("2026-12-01", 1100), 5, 15).kind, "done");
  assert.equal(St.shiftStatus(span, null, at("2026-12-01", 554), 5, 15).kind, "scheduled");
  assert.equal(St.shiftStatus(span, null, at("2026-12-01", 555), 5, 15).kind, "noClockIn");
  assert.equal(St.statusLabel(St.HIDDEN_STATUS), "Status not shown (other site)");
});

test("12/02 Not completed: out more than Early clock-out after before the end; edge = Done; beats Late", () => {
  const span = { startMs: at("2026-12-01", 540), endMs: at("2026-12-01", 1020) }; // 9 - 5
  const sess = (inMin, outMin) => ({ id: "x", employeeId: "e1", siteId: "A", siteName: "", inMs: at("2026-12-01", inMin), outMs: outMin === null ? null : at("2026-12-01", outMin), workedMs: 0, day: "2026-12-01" });
  const after = at("2026-12-01", 1100);
  const st = (inMin, outMin, earlyOutMin = 15) =>
    St.shiftStatus(span, { session: sess(inMin, outMin), via: "clockIn" }, after, 5, 15, { earlyOutMin });
  assert.equal(st(540, 1005).kind, "done"); // exactly 15 before = Done
  const nc = st(540, 1004);
  assert.deepEqual([nc.kind, nc.earlyOutMin, nc.lateMin, nc.working], ["notCompleted", 16, null, false]);
  assert.equal(St.statusLabel(nc), "Not completed - Left early by 16 min");
  // 3:40 PM out of a 5 PM shift, 20 min late too -> Not completed (purple), late kept in the label.
  const both = st(560, 940);
  assert.deepEqual([both.kind, both.lateMin, both.earlyOutMin], ["notCompleted", 20, 80]);
  assert.equal(St.statusLabel(both), "Not completed - Late by 20 min - Left early by 1 h 20 min");
  assert.equal(St.statusMinutesText(both), "Late by 20 min - Left early by 1 h 20 min");
  // Late but stayed to the end -> still Late.
  assert.equal(st(560, 1020).kind, "late");
  // Setting 0 = any minute early.
  assert.equal(st(540, 1019, 0).kind, "notCompleted");
  assert.equal(st(540, 1020, 0).kind, "done");
  // Without the setting (old callers): never Not completed.
  assert.equal(St.shiftStatus(span, { session: sess(540, 900), via: "clockIn" }, after, 5, 15).kind, "done");
});

test("12/02 Not completed uses the shift's LAST clock-out: lunch out + back in = working, then Done", () => {
  const d = "2026-12-01";
  const shifts = [{ id: "s1", employeeId: "e1", siteId: "A", jobId: null, day: d, start: 540, end: 1020, breakMin: 0 }];
  const se = (id, i, o) => ({ id, employeeId: "e1", siteId: "A", siteName: "", inMs: at(d, i), outMs: o === null ? null : at(d, o), workedMs: 0, day: d });
  const run = (sessions, now) =>
    St.scheduleStatuses({ spans: St.shiftSpans(shifts, TZ), sessions, nowMs: at(d, now), graceMin: 5, noClockInMin: 15, earlyOutMin: 15, siteVisible: () => true }).byShift.get("s1");
  assert.equal(run([se("a", 540, 720)], 730).kind, "notCompleted"); // out at noon, not back (yet)
  assert.equal(run([se("a", 540, 720), se("b", 750, null)], 800).kind, "working"); // back from lunch
  assert.equal(run([se("a", 540, 720), se("b", 750, 1020)], 1100).kind, "done");
  assert.equal(run([se("a", 540, 720), se("b", 750, 900)], 1100).earlyOutMin, 120);
  // Deleted still wins over everything (the grid checks it first).
  assert.equal(St.DELETED_STATUS.kind, "deleted");
});

test("statuses: other-site shifts hidden for site-limited; worked with no shift -> dashed item", () => {
  const d = "2026-12-01";
  const shifts = [
    { id: "s1", employeeId: "e1", siteId: "A", jobId: null, day: d, start: 540, end: 1020, breakMin: 0 },
    { id: "s2", employeeId: "e2", siteId: "B", jobId: null, day: d, start: 540, end: 1020, breakMin: 0 },
  ];
  const sessions = [
    { id: "x", employeeId: "e1", siteId: "A", siteName: "Site A", inMs: at(d, 538), outMs: null, workedMs: 0, day: d },
    { id: "y", employeeId: "e3", siteId: "A", siteName: "Site A", inMs: at(d, 1320), outMs: at(d, 1560), workedMs: 0, day: d },
  ];
  const r = St.scheduleStatuses({ spans: St.shiftSpans(shifts, TZ), sessions, nowMs: at(d, 600), graceMin: 5, noClockInMin: 15, siteVisible: (s) => s === "A" });
  assert.equal(r.byShift.get("s1").kind, "working");
  assert.equal(r.byShift.get("s2").kind, "hidden");
  assert.deepEqual(r.unmatched.map((s) => s.id), ["y"]);
  const items = St.workedItems(r.unmatched, TZ, at(d, 600));
  assert.deepEqual([items[0].day, items[0].start, items[0].end, items[0].worked], [d, 1320, 1560, true]);
  // The dashed item lands in the Day view like an overnight shift.
  assert.deepEqual(D.daySegments(items, "2026-12-02").map((g) => [g.top, g.bottom, g.cont]), [[0, 120, true]]);
});

test("issues: per type, site filter, one per kind/person/day, warning tag kinds only; attendance never in Issues (12/02)", () => {
  const sh = (id, emp, day, start, end, siteId = "A") => ({ id, employeeId: emp, siteId, jobId: null, day, start, end, breakMin: 0 });
  const shifts = [
    sh("a1", "a", "2026-12-01", 540, 1020),
    sh("a2", "a", "2026-12-01", 600, 900), // double-booked at A
    sh("b1", "b", "2026-12-01", 540, 1020, "B"),
    sh("b2", "b", "2026-12-01", 600, 700), // also at A at the same time
    sh("c1", "c", "2026-11-29", 1080, 1440), // prev week (Sun) - short rest into Mon
    sh("c2", "c", "2026-11-30", 180, 600),
    sh("d1", "d", "2026-12-02", 0, 780), // 13 h > 12 h day max
    ...[0, 1, 2, 3, 4].map((i) => sh(`o${i}`, "o", addDays("2026-11-30", i), 480, 1020)), // 45 h
  ];
  const statuses = new Map([
    ["a1", { kind: "late", lateMin: 9, working: false, session: null }],
    ["b1", { kind: "noClockIn", lateMin: null, working: false, session: null }],
  ]);
  const all = St.weekIssues({
    weekStart: "2026-11-30",
    employeeIds: ["a", "b", "c", "d", "o", "z"],
    employee: (id) => ({ active: id !== "d", assignedSiteIds: [] }),
    shifts,
    statuses,
    unmatched: [{ id: "u", employeeId: "z", siteId: "A", siteName: "Site A", inMs: at("2026-12-03", 600), outMs: null, workedMs: 0, day: "2026-12-03" }],
    siteName: (id) => `Site ${id}`,
    weeklyOvertimeHours: 40,
    weekStartsOn: 1,
    minRestHours: 8,
    maxDayHours: 12,
    timeLabel: () => "10:00 AM",
    rangeLabel: () => "9-5",
  });
  const kinds = (list) => [...new Set(list.map((i) => `${i.kind}:${i.employeeId}`))].sort();
  // late (a1), no clock-in (b1) and worked-no-shift (z) are passed in but
  // stay out: they are shift colors + Approvals flags, not Issues.
  assert.deepEqual(kinds(all), [
    "doubleBooked:a", "inactive:d", "otherSite:b", "overDayMax:d", "overtime:o", "shortRest:c",
  ]);
  for (const k of ["late", "noClockIn", "workedNoShift", "early", "wrongSite"]) assert.ok(!St.ISSUE_ORDER.includes(k), k);
  const onlyB = St.visibleIssues(all, ["B"]);
  assert.deepEqual(kinds(onlyB), ["inactive:d", "otherSite:b", "overtime:o"]);
  assert.equal(St.visibleIssues(all, []).filter((i) => i.kind === "doubleBooked").length, 1); // both shifts -> one item
  assert.deepEqual(kinds(St.visibleIssues(all, ["A", "B"])), kinds(St.visibleIssues(all, [])));
  assert.equal(St.hasWarningTag(all, "a"), true); // double-booked
  assert.equal(St.hasWarningTag(all, "b"), false); // other site + no clock-in = no tag
  assert.equal(St.hasWarningTag(all, "o"), false); // overtime has its own OT tag
  assert.equal(St.hasWarningTag(all, "d"), true); // inactive + over day max
});

test("badge counts actionable only; site-limited: an other-site session matched to their shift (Step 6) is not No clock-in", () => {
  const I = (kind) => ({ kind, employeeId: "e", day: null, siteId: null, text: "" });
  assert.equal(St.actionableCount([I("doubleBooked"), I("otherSite"), I("overtime")]), 2);
  const d = "2026-12-01";
  const spans = St.shiftSpans([{ id: "s1", employeeId: "e1", siteId: "A", jobId: null, day: d, start: 540, end: 1020, breakMin: 0 }], TZ);
  const args = { spans, sessions: [], nowMs: at(d, 600), graceMin: 5, noClockInMin: 15, siteVisible: () => true };
  assert.equal(St.statusLabel(St.scheduleStatuses(args).byShift.get("s1")), "No clock-in");
  // Site-limited (only site A visible): plain "No clock-in" with no punch...
  const onlyA = (siteId) => siteId === "A";
  assert.equal(St.statusLabel(St.scheduleStatuses({ ...args, siteVisible: onlyA }).byShift.get("s1")), "No clock-in");
  // ...and the site B session the server sends for their site A shift (getShiftData "schedule") counts.
  const fromB = St.buildWorkSessions([CE("i1", "e1", "in", at(d, 545), { siteId: "B" })], new Map(), { minutes: 0, minShiftHours: 0 }, TZ, at(d, 600));
  const r = St.scheduleStatuses({ ...args, sessions: fromB, siteVisible: onlyA });
  assert.equal(r.byShift.get("s1").kind, "working");
  assert.deepEqual(r.unmatched, []);
});

test("Filters panel: one count per picked value; clears and lists like the other filters", () => {
  const all = { siteIds: ["A", "B"], groups: ["Cook"], statuses: ["late"], weekdays: [], search: "ana", onlyWithShifts: true, onlyEmployeeIds: ["e1"] };
  assert.equal(W.activeFilterCount(W.EMPTY_ROW_FILTERS, "week"), 0);
  assert.equal(W.activeFilterCount({ ...W.EMPTY_ROW_FILTERS, siteIds: ["A"] }, "week"), 1);
  assert.equal(W.activeFilterCount({ ...W.EMPTY_ROW_FILTERS, siteIds: ["A"] }, "day"), 1);
  assert.equal(W.activeFilterCount(all, "week"), 5);
  assert.equal(W.activeFilterCount(all, "day"), 4); // "Only people with shifts" has no effect in Day view
  // Clear filters: the panel's; search and Show only stay. Day view keeps "Only people with shifts".
  assert.deepEqual(W.clearPanelFilters(all, "week"), { ...W.EMPTY_ROW_FILTERS, search: "ana", onlyEmployeeIds: ["e1"] });
  assert.deepEqual(W.clearPanelFilters(all, "day"), { ...W.EMPTY_ROW_FILTERS, search: "ana", onlyEmployeeIds: ["e1"], onlyWithShifts: true });
  // Clear all (chips): Show only too; search keeps its box.
  assert.deepEqual(W.clearAllFilters(all, "week"), { ...W.EMPTY_ROW_FILTERS, search: "ana" });
  assert.deepEqual(W.toggleValue(["a"], "b"), ["a", "b"]);
  assert.deepEqual(W.toggleValue(["a", "b"], "a"), ["b"]);
  // Options: active A-Z, plus the filtered one if it went inactive.
  const sites = [
    { id: "B", name: "Beta", active: true },
    { id: "X", name: "Closed", active: false },
    { id: "A", name: "Alpha", active: true },
  ];
  const names = (ids) => W.siteFilterOptions(sites, ids).map((s) => s.name);
  assert.deepEqual(names([]), ["Alpha", "Beta"]);
  assert.deepEqual(names(["X", "A"]), ["Alpha", "Beta", "Closed"]);
  assert.deepEqual(sites.map((s) => s.id), ["B", "X", "A"]); // not sorted in place
});

test("Early clock-in + Left late: thresholds (>=), priority, system clock-outs never left late", () => {
  const span = { startMs: at("2026-12-01", 540), endMs: at("2026-12-01", 1020) }; // 9 - 5
  const sess = (inMin, outMin, outSystem = false) => ({ id: "x", employeeId: "e1", siteId: "A", siteName: "", inMs: at("2026-12-01", inMin), outMs: outMin === null ? null : at("2026-12-01", outMin), workedMs: 0, day: "2026-12-01", outSource: null, outSystem });
  const more = { earlyInMin: 5, leftLateMin: 15 };
  const st = (inMin, outMin, nowMin, opts = {}) =>
    St.shiftStatus(span, { session: sess(inMin, outMin, opts.system), via: opts.via ?? "clockIn" }, at("2026-12-01", nowMin), 5, 15, { earlyOutMin: 15 }, opts.more ?? more);
  // Early: exactly 5 min before = early; 4 = not. Before the start it is already Early (orange).
  const e = st(535, null, 536);
  assert.deepEqual([e.kind, e.earlyInMin, e.working], ["earlyIn", 5, true]);
  assert.equal(St.statusMinutesText(e), "Early by 5 min");
  assert.equal(st(536, null, 600).kind, "working");
  // Stays Early for the whole shift, and after it (done on time).
  assert.equal(st(530, null, 900).kind, "earlyIn");
  assert.equal(st(530, 1020, 1100).kind, "earlyIn");
  // A covered shift is never early.
  assert.equal(st(300, null, 600, { via: "covered" }).kind, "working");
  // Left late: exactly 15 after = left late; 14 = Done.
  const ll = st(540, 1035, 1100);
  assert.deepEqual([ll.kind, ll.leftLateMin], ["leftLate", 15]);
  assert.equal(St.statusLabel(ll), "Left late by 15 min");
  assert.equal(st(540, 1034, 1100).kind, "done");
  // Early + left late: Left late wins the color, both minutes on the card.
  const both = st(530, 1040, 1100);
  assert.equal(both.kind, "leftLate");
  assert.equal(St.statusMinutesText(both), "Early by 10 min - Left late by 20 min");
  // Late + left late: Left late wins; Not completed beats everything.
  assert.equal(st(560, 1040, 1100).kind, "leftLate");
  assert.equal(st(530, 900, 1100).kind, "notCompleted");
  assert.equal(St.statusMinutesText(st(530, 900, 1100)), "Early by 10 min - Left early by 2 h");
  // Auto clock-out / stale close: never left late.
  const sys = st(540, 1200, 1300, { system: true });
  assert.deepEqual([sys.kind, sys.leftLateMin], ["done", null]);
  // Without the settings (old callers): never Early / Left late.
  assert.equal(st(500, 1100, 1200, { more: {} }).kind, "done");
  // No clock-in: no minutes.
  assert.equal(St.statusMinutesText(St.shiftStatus(span, null, at("2026-12-01", 600), 5, 15)), "");
});

test("buildWorkSessions: the clock-out's source; auto clock-out / deactivation / stale close / server flag = system", async () => {
  const { isSystemClockOut } = await import("../lib/systemClockOut.ts");
  assert.equal(isSystemClockOut({ source: "autoClockOut" }), true);
  assert.equal(isSystemClockOut({ source: "employeeDeactivated" }), true);
  assert.equal(isSystemClockOut({ source: "adminManual", note: "Auto-closed stale session from 2026-12-01 before clocking in today" }), true);
  assert.equal(isSystemClockOut({ source: "adminManual", note: "fixed" }), false);
  assert.equal(isSystemClockOut({ source: "pin" }), false);
  const d = "2026-12-01";
  const T = (min) => ({ toMillis: () => at(d, min) });
  const ev = (id, employeeId, type, min, extra = {}) => ({ id, employeeId, type, siteId: "A", siteName: "A", timestamp: T(min), ...extra });
  const events = [
    ev("i1", "e1", "in", 540), ev("o1", "e1", "out", 1100, { source: "autoClockOut" }),
    ev("i2", "e2", "in", 540), ev("o2", "e2", "out", 1100, { source: "pin" }),
    ev("i3", "e3", "in", 540), ev("o3", "e3", "out", 1100, { systemOut: true }),
  ];
  const out = St.buildWorkSessions(events, new Map(), { minutes: 0, minShiftHours: 0 }, TZ, at(d, 1300));
  const by = new Map(out.map((s) => [s.employeeId, s]));
  assert.deepEqual([by.get("e1").outSource, by.get("e1").outSystem], ["autoClockOut", true]);
  assert.deepEqual([by.get("e2").outSource, by.get("e2").outSystem], ["pin", false]);
  assert.equal(by.get("e3").outSystem, true);
  // scheduleStatuses: the e1 shift ended by an auto clock-out 80 min late = Done, e2 = Left late.
  const spans = ["e1", "e2"].map((e) => ({ id: e, employeeId: e, siteId: "A", startMs: at(d, 540), endMs: at(d, 1020), dayStartMs: at(d, 0) }));
  const { byShift } = St.scheduleStatuses({ spans, sessions: out, nowMs: at(d, 1300), graceMin: 5, noClockInMin: 15, earlyOutMin: 15, earlyInMin: 5, leftLateMin: 15, siteVisible: () => true });
  assert.equal(byShift.get("e1").kind, "done");
  assert.deepEqual([byShift.get("e2").kind, byShift.get("e2").leftLateMin], ["leftLate", 80]);
});
