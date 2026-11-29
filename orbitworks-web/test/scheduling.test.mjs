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
