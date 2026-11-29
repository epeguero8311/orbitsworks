// Task 10 (B) - Excel Est. Pay = the Reports screen to the cent: hidden
// exact-minutes columns drive the pay formulas; the shown hours are
// unchanged. Plain Node: each pay formula is evaluated from the cell values.
// Run via: node --test test/excelPayExact.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";

const { buildDayRows, addPayrollSheet, addPayrollSheetWithOvertime } = await import("../lib/payrollExcelSheets.ts");
const { buildDailyBreakdownRows } = await import("../lib/reportDailyBreakdown.ts");
const { buildOvertimeReportRows } = await import("../lib/reportOvertime.ts");

const ct = (day, hour, minute = 0) => Date.UTC(2026, 10, day, hour + 6, minute);
const cents = (n) => Math.round(n * 100);

// Tiny evaluator: cell refs (A1) and + - * / ( ) only - what the pay
// formulas use once there are no jobs (no VLOOKUP).
function evalCell(sheet, ref) {
  const v = sheet.getCell(ref).value;
  if (typeof v === "number") return v;
  if (v == null || v === "") return 0;
  if (typeof v === "object" && v.formula) return evalFormula(sheet, v.formula);
  throw new Error(`cell ${ref} = ${JSON.stringify(v)}`);
}
function evalFormula(sheet, f) {
  const expr = f.replace(/\b([A-Z]{1,2}\d+)\b/g, (ref) => `(${evalCell(sheet, ref)})`);
  if (!/^[\d.+\-*/() e]+$/.test(expr)) throw new Error(`can't evaluate ${f}`);
  return Function(`"use strict"; return (${expr});`)();
}
function payRows(sheet, payCol) {
  const out = [];
  sheet.eachRow((row, r) => {
    const f = row.getCell(payCol).value;
    if (r > 1 && f && typeof f === "object" && f.formula && !/SUM/.test(f.formula)) out.push({ r, pay: evalFormula(sheet, f.formula) });
  });
  return out;
}

const SUMMARY = [{ employeeId: "juan", employeeName: "Juan", totalHours: 0, totalBreakHours: 0, sessionCount: 2, openSessions: 0, hourlyRate: 17, estimatedPay: null, tips: 0 }];

for (const showTips of [false, true]) {
  test(`Overtime OFF (${showTips ? "Tips ON" : "Tips OFF"}): 7h 3m and 7h 4m at $17 - Excel = screen to the cent, shown hours unchanged`, () => {
    const hours = new Map([["juan__2026-11-09", 7 + 3 / 60], ["juan__2026-11-10", 7 + 4 / 60]]);
    const breaks = new Map();
    const tips = showTips ? new Map([["juan__2026-11-10", 12.34]]) : new Map();
    const screen = buildDailyBreakdownRows(SUMMARY, hours, breaks, [], {}, 0, tips);
    const wb = new ExcelJS.Workbook();
    const dayRows = buildDayRows(SUMMARY, hours, breaks, new Map(), [], 0, new Map(), tips);
    addPayrollSheet(wb, SUMMARY, [], dayRows, 0, "Acme", "2026-11-09", "2026-11-15", showTips);
    const sheet = wb.getWorksheet("Payroll Hours");
    const PAY = showTips ? 9 : 8;
    const excel = payRows(sheet, PAY).map((x) => cents(x.pay));
    assert.deepEqual(excel, screen.map((r) => cents(r.pay)));
    // 7h 3m = $119.85; 7h 4m = $120.13 (+ $12.34 tips) - the old formula
    // (rate x shown 7.07 h) would have said $120.19.
    assert.deepEqual(excel, [11985, 12013 + (showTips ? 1234 : 0)]);
    // Shown Total Worked stays the 2-decimal hours; the minutes column is hidden.
    const first = payRows(sheet, PAY)[1].r;
    assert.equal(sheet.getCell(first, 7).value, 7.07);
    const WM = showTips ? 12 : 11;
    assert.equal(sheet.getCell(first, WM).value, 424);
    assert.ok(sheet.getColumn(WM).hidden);
  });

  test(`Overtime ON (${showTips ? "Tips ON" : "Tips OFF"}): regular + OT priced from exact minutes - Excel = screen to the cent`, () => {
    const shifts = [
      { id: "a", employeeId: "juan", startMs: ct(9, 8), endMs: ct(9, 15, 3), breakMs: 0 }, // 7h 3m
      { id: "b", employeeId: "juan", startMs: ct(10, 6), endMs: ct(10, 15, 4), breakMs: 0 }, // 9h 4m -> 1h 4m OT
    ];
    const rows = buildOvertimeReportRows({
      shifts,
      employees: new Map([["juan", { name: "Juan", defaultJobId: null, customRate: 17, isSubcontractor: false, subcontractorName: null }]]),
      jobs: new Map(),
      jobIdByClockInId: new Map(),
      autoBreakByClockInId: new Map(),
      settings: { enabled: true, weeklyThresholdHours: 40, dailyThresholdHours: 8, weekStartsOn: 1, multiplier: 1.5, roundOvertimeMinutes: 0, automaticBreakMinutes: 0, minimumShiftHours: 0, timeZone: "America/Chicago" },
      roundDailyMinutes: 0,
      startDate: "2026-11-09",
      endDate: "2026-11-15",
      tipCentsByClockInId: showTips ? new Map([["b", 1234]]) : new Map(),
    });
    const wb = new ExcelJS.Workbook();
    addPayrollSheetWithOvertime(wb, SUMMARY, [], rows, 1.5, 0, "Acme", "2026-11-09", "2026-11-15", showTips);
    const sheet = wb.getWorksheet("Payroll Hours");
    const PAY = showTips ? 11 : 10;
    const excel = payRows(sheet, PAY).map((x) => cents(x.pay));
    assert.deepEqual(excel, rows.map((r) => cents(r.pay)));
    // Day 2: 8h x $17 + 64 min x $25.50 = $136 + $27.20 (+ tips).
    assert.equal(excel[1], 13600 + 2720 + (showTips ? 1234 : 0));
    const r2 = payRows(sheet, PAY)[1].r;
    const WM = showTips ? 16 : 15;
    assert.deepEqual([sheet.getCell(r2, WM).value, sheet.getCell(r2, WM + 1).value], [544, 64]);
    assert.ok(sheet.getColumn(WM).hidden && sheet.getColumn(WM + 1).hidden);
  });
}
