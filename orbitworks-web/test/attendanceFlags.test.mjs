// 12/02 attendance flags (lib/sessionWarnings.ts scheduledShiftWarnings):
// a clock-in is never blocked; early / wrong site / late / no shift become
// flags on the Approvals row. From the clock-in's server-written shiftCheck.
// Run: node --test test/attendanceFlags.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const W = await import("../lib/sessionWarnings.ts");

const M = 60_000;
const START = Date.UTC(2026, 11, 2, 17); // 11:00 AM CST
const END = START + 6 * 60 * M; // 5:00 PM
const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
const KK = "krazy";
const names = { [KK]: "Krazy Korner", other: "Other Place" };
const siteNameOf = (id) => names[id];
const clockIn = (ms, siteId, shiftCheck) => ({ id: "in1", type: "in", employeeId: "e", siteId, siteName: names[siteId] ?? "", timestamp: ts(ms), shiftCheck });
const shift = (siteId = KK) => ({ kind: "shift", startMs: START, endMs: END, siteId });
const types = (ws) => ws.map((w) => w.type);

test("Leila: 9:54 AM at Krazy Korner for an 11:00 AM shift -> Early clock-in only", () => {
  const ws = W.scheduledShiftWarnings(clockIn(START - 66 * M, KK, shift()), 5, siteNameOf);
  assert.deepEqual(types(ws), ["shiftEarlyClockIn"]);
  assert.equal(ws[0].inMs, START - 66 * M);
  assert.equal(ws[0].startMs, START);
  assert.equal(ws[0].severity, "yellow");
});

test("wrong site replaces early (never both); names both sites", () => {
  const ws = W.scheduledShiftWarnings(clockIn(START - 66 * M, "other", shift()), 5, siteNameOf);
  assert.deepEqual(types(ws), ["shiftWrongSite"]);
  assert.equal(ws[0].shiftSiteName, "Krazy Korner");
  assert.equal(ws[0].punchSiteName, "Other Place");
  // No site on the punch (Leila on dev: "Not specified") = can't tell -> early, not wrong site.
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START - 66 * M, null, shift()), 5, siteNameOf)), ["shiftEarlyClockIn"]);
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START, null, shift()), 5, siteNameOf)), []);
});

test("late uses Late after (grace); early uses Early after (12/06, >= Early after)", () => {
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START + 5 * M, KK, shift()), 5)), []);
  // Default Early after = 5: exactly 5 before = early, 4 = no flag.
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START - 5 * M, KK, shift()), 5)), ["shiftEarlyClockIn"]);
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START - 4 * M, KK, shift()), 5)), []);
  // Early after 30, Late after 5: 20 min early = none; 30 = early.
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START - 20 * M, KK, shift()), 5, siteNameOf, 30)), []);
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START - 30 * M, KK, shift()), 5, siteNameOf, 30)), ["shiftEarlyClockIn"]);
  // Late after 60 no longer hides an early punch.
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START - 10 * M, KK, shift()), 60, siteNameOf, 5)), ["shiftEarlyClockIn"]);
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START + 6 * M, KK, shift()), 5)), ["shiftLateClockIn"]);
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START + 20 * M, "other", shift()), 5, siteNameOf)), ["shiftWrongSite", "shiftLateClockIn"]);
});

test("a shift with no site: early can still be raised, never wrong site", () => {
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START - 30 * M, "other", shift(null)), 5)), ["shiftEarlyClockIn"]);
});

test("no shift while the company schedules -> Worked, no shift; not scheduling / older clock-in -> nothing", () => {
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START, KK, { kind: "none" }), 5)), ["noShift"]);
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START, KK, null), 5)), []);
  assert.deepEqual(types(W.scheduledShiftWarnings(clockIn(START, KK, undefined), 5)), []);
});

test("evaluateSessionWarnings: shift late replaces the business-hours late; flags never block (just warnings)", () => {
  const base = {
    clockOutEvent: { id: "out1", type: "out", employeeId: "e", timestamp: ts(END) },
    hours: 6, breakHours: 0, realBreakHours: 0, weekHoursThroughSession: 6, assignedSiteNames: [],
    alerts: { lateClockInAlert: true, earlyClockOutAlert: false, maxHoursWarning: false, overtimeWarning: false, maxBreakWarning: false, missedClockOutAlert: false, siteMismatchWarning: false, clockedInOutsideGeofence: false, leftJobSiteAlert: false },
    businessHours: { open: "00:00", close: "23:59" }, gracePeriodMinutes: 5, weeklyOvertimeThreshold: 40,
    faceVerification: {}, isPro: false, siteNameOf,
  };
  const late = W.evaluateSessionWarnings({ ...base, clockInEvent: clockIn(START + 30 * M, KK, shift()) });
  assert.deepEqual(types(late), ["shiftLateClockIn"]);
  const noShift = W.evaluateSessionWarnings({ ...base, clockInEvent: clockIn(START + 30 * M, KK, { kind: "none" }) });
  assert.deepEqual(types(noShift).sort(), ["lateClockIn", "noShift"]);
  assert.equal(W.worstSeverity(W.evaluateSessionWarnings({ ...base, clockInEvent: clockIn(START, "other", shift()) })), "red");
});

test("12/02 early clock-out: from the clock-out's shiftCheck; more than Early clock-out after only; replaces the business-hours one", () => {
  const out = (ms, shiftCheck) => ({ id: "out1", type: "out", employeeId: "e", timestamp: ts(ms), shiftCheck });
  const w = W.shiftEarlyClockOutWarning(out(END - 80 * M, shift()), 15); // 3:40 PM, shift ends 5 PM
  assert.deepEqual([w.type, w.outMs, w.endMs, w.severity], ["shiftEarlyClockOut", END - 80 * M, END, "yellow"]);
  assert.equal(W.shiftEarlyClockOutWarning(out(END - 15 * M, shift()), 15), null);
  assert.equal(W.shiftEarlyClockOutWarning(out(END - 16 * M, shift()), 15).type, "shiftEarlyClockOut");
  assert.equal(W.shiftEarlyClockOutWarning(out(END - 80 * M, null), 15), null); // ended no shift (lunch, no shift)
  assert.equal(W.shiftEarlyClockOutWarning(out(END - 80 * M, undefined), 15), null);
  const base = {
    clockInEvent: clockIn(START, KK, shift()),
    clockOutEvent: out(END - 80 * M, shift()),
    hours: 5, breakHours: 0, realBreakHours: 0, weekHoursThroughSession: 5, assignedSiteNames: [],
    alerts: { lateClockInAlert: false, earlyClockOutAlert: true, maxHoursWarning: false, overtimeWarning: false, maxBreakWarning: false, missedClockOutAlert: false, siteMismatchWarning: false, clockedInOutsideGeofence: false, leftJobSiteAlert: false },
    businessHours: { open: "00:00", close: "23:59" }, gracePeriodMinutes: 5, weeklyOvertimeThreshold: 40,
    faceVerification: {}, isPro: false, siteNameOf, earlyClockOutAfterMin: 15,
  };
  assert.deepEqual(types(W.evaluateSessionWarnings(base)), ["shiftEarlyClockOut"]);
  assert.deepEqual(types(W.evaluateSessionWarnings({ ...base, earlyClockOutAfterMin: 120 })), []);
});

// ---- punch capture fix (12/06): a break with no clock-in ----

test("break with no clock-in: red warning, plus a Corruption Error when its punches have capture issues", async () => {
  const { breakNoClockInWarnings, WARNING_SEVERITY } = await import("../lib/sessionWarnings.ts");
  const at = (ms) => ({ toMillis: () => ms });
  const plain = breakNoClockInWarnings([{ id: "b1", type: "breakStart", timestamp: at(1) }]);
  assert.deepEqual(plain, [{ type: "breakNoClockIn", severity: "red" }]);
  const flagged = breakNoClockInWarnings([
    { id: "b1", type: "breakStart", timestamp: at(1) },
    { id: "b2", type: "breakEnd", timestamp: at(2), captureIssues: ["pinNotVerified"] },
  ]);
  assert.deepEqual(flagged.map((w) => w.type), ["breakNoClockIn", "captureIssue"]);
  assert.equal(flagged[1].punches[0].id, "b2");
  assert.equal(WARNING_SEVERITY.captureIssue, "red");
});

test("12/06 Left late: the clock-out's shiftCheck, Left late after or more past the end; never a system clock-out", () => {
  const out = (ms, check, extra = {}) => ({ id: "out1", type: "out", employeeId: "e", timestamp: ts(ms), shiftCheck: check, ...extra });
  const w = W.shiftLeftLateWarning(out(END + 20 * M, shift()), 15);
  assert.deepEqual([w.type, w.outMs, w.endMs, w.severity], ["shiftLeftLate", END + 20 * M, END, "yellow"]);
  assert.equal(W.shiftLeftLateWarning(out(END + 15 * M, shift()), 15).type, "shiftLeftLate"); // exactly 15 = left late
  assert.equal(W.shiftLeftLateWarning(out(END + 14 * M, shift()), 15), null);
  assert.equal(W.shiftLeftLateWarning(out(END - 30 * M, shift()), 15), null);
  assert.equal(W.shiftLeftLateWarning(out(END + 60 * M, null), 15), null);
  assert.equal(W.shiftLeftLateWarning(out(END + 60 * M, shift(), { source: "autoClockOut" }), 15), null);
  assert.equal(W.shiftLeftLateWarning(out(END + 60 * M, shift(), { source: "employeeDeactivated" }), 15), null);
  assert.equal(W.shiftLeftLateWarning(out(END + 60 * M, shift(), { source: "adminManual", note: "Auto-closed stale session from 2026-12-01 before clocking in today" }), 15), null);
  assert.equal(W.shiftLeftLateWarning(out(END + 60 * M, shift(), { source: "adminManual", note: "forgot" }), 15).type, "shiftLeftLate");
});
