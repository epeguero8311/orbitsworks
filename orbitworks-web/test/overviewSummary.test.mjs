// Task 9 (A1) - lib/overviewSummary.ts. Plain Node.
// Run via: node --test test/overviewSummary.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { activeAsEvents, attendanceForDays, OVERVIEW_ONLY_PREFIX } = await import("../lib/overviewSummary.ts");

test("server clocked-in values -> event-like entries (no photo, location or notes)", () => {
  const out = activeAsEvents(
    [
      { employeeId: "e1", employeeName: "Ana", status: "working", siteId: "c", siteName: "Site C", sinceMs: 1000, workedMinutes: 90 },
      { employeeId: "e2", employeeName: "Bo", status: "break", siteId: null, siteName: "", sinceMs: 2000, workedMinutes: 30 },
    ],
    (ms) => ({ ms })
  );
  assert.deepEqual(out[0], { id: `${OVERVIEW_ONLY_PREFIX}e1`, employeeId: "e1", employeeName: "Ana", type: "in", siteId: "c", siteName: "Site C", timestamp: { ms: 1000 } });
  assert.equal(out[1].type, "breakStart");
  assert.deepEqual(Object.keys(out[0]).sort(), ["employeeId", "employeeName", "id", "siteId", "siteName", "timestamp", "type"]);
});

test("weekly attendance counts map onto the chart's local days (missing day = 0)", () => {
  const days = [new Date(2026, 10, 23), new Date(2026, 10, 24), new Date(2026, 10, 25)];
  assert.deepEqual(attendanceForDays([{ dayKey: "2026-11-23", count: 12 }, { dayKey: "2026-11-25", count: 3 }], days), [12, 0, 3]);
});
