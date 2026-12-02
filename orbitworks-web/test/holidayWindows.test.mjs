// Holiday UI - every holiday's date window (docs/holiday-ui-plan.md
// "Holiday date windows"), ready for when each theme gets built.
// Plain Node. Run via: node --test test/holidayWindows.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const H = await import("../lib/seasonal/holidayDates.ts");
const { PLANNED_WINDOWS } = await import("../lib/seasonal/plannedWindows.ts");
const { SEASONAL_THEMES } = await import("../lib/seasonal/themes.ts");
const R = await import("../lib/seasonal/resolveTheme.ts");

test("Easter Sunday, calculated per year", () => {
  const known = {
    2024: "2024-03-31", 2025: "2025-04-20", 2026: "2026-04-05", 2027: "2027-03-28", 2028: "2028-04-16",
    2029: "2029-04-01", 2030: "2030-04-21", 2031: "2031-04-13", 2032: "2032-03-28", 2033: "2033-04-17",
    2034: "2034-04-09", 2035: "2035-03-25",
  };
  for (const [y, d] of Object.entries(known)) assert.equal(H.easterSunday(Number(y)), d, y);
  for (let y = 2026; y <= 2100; y++) {
    const d = H.easterSunday(y);
    assert.ok(d >= `${y}-03-22` && d <= `${y}-04-25`, d);
    assert.equal(new Date(`${d}T12:00:00Z`).getUTCDay(), 0, d);
  }
});

test("Thanksgiving = 4th Thursday of November, calculated per year", () => {
  const known = { 2026: "2026-11-26", 2027: "2027-11-25", 2028: "2028-11-23", 2029: "2029-11-22", 2030: "2030-11-28" };
  for (const [y, d] of Object.entries(known)) assert.equal(H.thanksgiving(Number(y)), d, y);
  for (let y = 2026; y <= 2100; y++) {
    const d = H.thanksgiving(y);
    assert.ok(d >= `${y}-11-22` && d <= `${y}-11-28`, d);
    assert.equal(new Date(`${d}T12:00:00Z`).getUTCDay(), 4, d);
  }
});

test("Lunar New Year table = the checked dates (day 1), 2027-2035", () => {
  assert.deepEqual(H.LUNAR_NEW_YEAR, {
    2027: "2027-02-06", 2028: "2028-01-26", 2029: "2029-02-13", 2030: "2030-02-03", 2031: "2031-01-23",
    2032: "2032-02-11", 2033: "2033-01-31", 2034: "2034-02-19", 2035: "2035-02-08",
  });
  assert.equal("DIWALI" in H, false);
});

test("addDays crosses months and years", () => {
  assert.equal(H.addDays("2027-12-31", 1), "2028-01-01");
  assert.equal(H.addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(H.addDays("2027-03-28", -2), "2027-03-26");
});

test("every planned window for 2027 (the plan doc table)", () => {
  const expected = {
    "new-year": ["2027-12-31", "2028-01-02"],
    "lunar-new-year": ["2027-02-06", "2027-02-08"],
    valentines: ["2027-02-13", "2027-02-15"],
    "st-patricks": ["2027-03-16", "2027-03-18"],
    easter: ["2027-03-26", "2027-03-28"],
    "cinco-de-mayo": ["2027-05-05", "2027-05-05"],
    "independence-day": ["2027-07-03", "2027-07-05"],
    halloween: ["2027-10-29", "2027-10-31"],
    "dia-de-los-muertos": ["2027-11-01", "2027-11-02"],
    thanksgiving: ["2027-11-25", "2027-11-27"],
    christmas: ["2027-12-01", "2027-12-26"],
  };
  assert.deepEqual(Object.keys(PLANNED_WINDOWS).sort(), Object.keys(expected).sort());
  for (const [id, [start, end]] of Object.entries(expected)) {
    assert.deepEqual(PLANNED_WINDOWS[id](2027), { start, end }, id);
  }
});

test("window lengths match the calendar list, every year 2027-2035", () => {
  const days = (w) => (Date.parse(`${w.end}T00:00:00Z`) - Date.parse(`${w.start}T00:00:00Z`)) / 86_400_000 + 1;
  const len = {
    "new-year": 3, "lunar-new-year": 3, valentines: 3, "st-patricks": 3, easter: 3, "cinco-de-mayo": 1,
    "independence-day": 3, halloween: 3, "dia-de-los-muertos": 2, thanksgiving: 3, christmas: 26,
  };
  for (let y = 2027; y <= 2035; y++) {
    for (const [id, n] of Object.entries(len)) assert.equal(days(PLANNED_WINDOWS[id](y)), n, `${id} ${y}`);
  }
});

test("a lunar table that ran out = no window, never an error", () => {
  assert.equal(PLANNED_WINDOWS["lunar-new-year"](2036), null);
  assert.equal(PLANNED_WINDOWS["lunar-new-year"](2026), null);
  assert.equal("diwali" in PLANNED_WINDOWS, false);
  const theme = { id: "lunar-new-year", label: "Lunar New Year", windowFor: PLANNED_WINDOWS["lunar-new-year"] };
  assert.equal(R.isInWindow(theme, new Date(2027, 1, 7, 12)), true);
  assert.equal(R.isInWindow(theme, new Date(2036, 0, 28, 12)), false);
  const newYear = { id: "new-year", label: "New Year", windowFor: PLANNED_WINDOWS["new-year"] };
  assert.equal(R.isInWindow(newYear, new Date(2028, 0, 2, 23, 59)), true); // last year's window
  assert.equal(R.isInWindow(newYear, new Date(2028, 0, 3, 0, 0)), false);
});

test("built themes use their planned window (registry = Christmas only for now)", () => {
  assert.deepEqual(SEASONAL_THEMES.map((t) => t.id), ["christmas"]);
  for (const t of SEASONAL_THEMES) {
    for (let y = 2026; y <= 2040; y++) assert.deepEqual(t.windowFor(y), PLANNED_WINDOWS[t.id](y), `${t.id} ${y}`);
  }
});
