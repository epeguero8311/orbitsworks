import type { EmployeeSummary, Job, RoundingIncrement } from "@/lib/types";
import {
  ceilTo,
  computeDailyPaidMinutes,
  hoursToMinutes,
} from "@/lib/utils/rounding";
import { jobOrNoJobLabel } from "@/lib/jobLabels";
import { hoursDisplay, sumHoursDisplay, totalHoursShown, type HoursDisplay } from "@/lib/hoursDisplay";

// One employee, one calendar day. Built once from hoursByEmployeeDay /
// breakHoursByEmployeeDay (same maps the Excel export and the old
// PayrollDayView already used) so the on-screen Daily Breakdown and its
// CSV export read from the exact same numbers - no second calculation path.
export type DailyBreakdownRow = {
  key: string; // employeeId__yyyy-mm-dd
  employeeId: string;
  employeeName: string;
  date: string;
  overrideJobId: string;
  jobLabel: string; // override job, else the day's job, else the assigned job, else Customized / Not specified
  rate: number | null;
  clockedMinutes: number; // "Hours" - gross clocked time, never rounded
  breakMinutes: number; // "Break" - never rounded
  workedMinutes: number; // "Total Worked" - break subtracted, then rounded
  // What the row shows (decimal hours), Shift - Break = Total Worked - the
  // same rounding as the Overtime ON rows (lib/hoursDisplay.ts).
  hours: HoursDisplay;
  // Tips (Task 3): that day's tips in dollars (0 = none / Tips OFF).
  tips: number;
  // Wages + tips (tips are added into Est. Pay). null = no rate.
  pay: number | null;
};

export function buildDailyBreakdownRows(
  summaries: EmployeeSummary[],
  hoursByEmployeeDay: Map<string, number>,
  breakHoursByEmployeeDay: Map<string, number>,
  jobs: Job[],
  overrides: Record<string, string>,
  roundDailyMinutes: RoundingIncrement,
  tipsByEmployeeDay: Map<string, number> = new Map(),
  // Step 6 (W9): the day's job from its sessions (useReports
  // approvedJobIdByEmployeeDay: approved / kept job -> shift's job, one job
  // that day, else none) - the same day job as the Overtime OFF Excel.
  dayJobIdByEmployeeDay: Map<string, string | null> = new Map()
): DailyBreakdownRow[] {
  const summaryById = new Map(summaries.map((s) => [s.employeeId, s]));

  const rows: DailyBreakdownRow[] = [];
  for (const [key, hours] of hoursByEmployeeDay) {
    const clockedMinutes = hoursToMinutes(hours);
    if (clockedMinutes <= 0) continue;

    const sep = key.indexOf("__");
    if (sep === -1) continue;
    const employeeId = key.slice(0, sep);
    const date = key.slice(sep + 2);
    const summary = summaryById.get(employeeId);
    if (!summary) continue;

    const breakMinutes = hoursToMinutes(breakHoursByEmployeeDay.get(key) ?? 0);
    const workedMinutes = computeDailyPaidMinutes(
      clockedMinutes,
      breakMinutes,
      roundDailyMinutes
    );

    const overrideJobId = overrides[key] ?? "";
    const overrideJob = overrideJobId ? jobs.find((j) => j.id === overrideJobId) : null;
    const dayJobId = dayJobIdByEmployeeDay.get(key) ?? null;
    const dayJob = dayJobId ? jobs.find((j) => j.id === dayJobId) ?? null : null;
    // The on-screen pick -> the day's job -> the employee's own rate.
    const rate = overrideJob ? overrideJob.hourlyRate : dayJob ? dayJob.hourlyRate : summary.hourlyRate;
    const tips = tipsByEmployeeDay.get(key) ?? 0;
    const pay = rate != null ? (workedMinutes / 60) * rate + tips : null;

    rows.push({
      key,
      employeeId,
      employeeName: summary.employeeName,
      date,
      overrideJobId,
      jobLabel: overrideJob
        ? overrideJob.name
        : dayJob
          ? dayJob.name
          : jobOrNoJobLabel(summary.jobId ? jobs.find((j) => j.id === summary.jobId)?.name : null, summary.hourlyRate),
      rate,
      clockedMinutes,
      breakMinutes,
      workedMinutes,
      hours: hoursDisplay(clockedMinutes, breakMinutes, workedMinutes),
      tips,
      pay,
    });
  }

  rows.sort((a, b) =>
    a.employeeName === b.employeeName
      ? a.date < b.date
        ? -1
        : 1
      : a.employeeName.localeCompare(b.employeeName)
  );
  return rows;
}

export type EmployeeRoundedTotal = {
  totalWorkedMinutes: number;
  // Includes tips (each day's pay already does).
  totalPay: number | null;
  totalTips: number;
  // Shown hours: column sums of the employee's shown day rows (the Excel
  // SUMIFs), Total Worked rounded up once more with total rounding ON.
  hours: HoursDisplay;
};

// Rolls the already daily-rounded rows up to one total per employee, then
// rounds that total once more. Pay adds the extra minutes total rounding
// contributes at the employee's default rate on top of the day-by-day pay
// sum (which already reflects any per-day job-override rate) - with a
// single constant rate this is exactly "rounded total hours x hourlyRate",
// and it degrades gracefully instead of silently dropping day overrides
// when a mix of rates is in play.
export function computeEmployeeRoundedTotals(
  rows: DailyBreakdownRow[],
  roundTotalMinutes: RoundingIncrement
): Map<string, EmployeeRoundedTotal> {
  const minutesByEmployee = new Map<string, number>();
  const paySumByEmployee = new Map<string, number>();
  const rateByEmployee = new Map<string, number | null>();
  const tipsByEmployee = new Map<string, number>();
  const hoursByEmployee = new Map<string, HoursDisplay[]>();

  for (const row of rows) {
    hoursByEmployee.set(row.employeeId, [...(hoursByEmployee.get(row.employeeId) ?? []), row.hours]);
    tipsByEmployee.set(row.employeeId, (tipsByEmployee.get(row.employeeId) ?? 0) + (row.tips ?? 0));
    minutesByEmployee.set(
      row.employeeId,
      (minutesByEmployee.get(row.employeeId) ?? 0) + row.workedMinutes
    );
    if (row.pay != null) {
      paySumByEmployee.set(row.employeeId, (paySumByEmployee.get(row.employeeId) ?? 0) + row.pay);
    }
    if (!rateByEmployee.has(row.employeeId)) {
      rateByEmployee.set(row.employeeId, row.overrideJobId ? null : row.rate);
    } else if (!row.overrideJobId && row.rate != null) {
      rateByEmployee.set(row.employeeId, row.rate);
    }
  }

  const totals = new Map<string, EmployeeRoundedTotal>();
  for (const [employeeId, sumMinutes] of minutesByEmployee) {
    const totalWorkedMinutes = ceilTo(sumMinutes, roundTotalMinutes);
    const extraMinutes = totalWorkedMinutes - sumMinutes;
    const defaultRate = rateByEmployee.get(employeeId) ?? null;
    const paySum = paySumByEmployee.get(employeeId) ?? null;
    const totalPay =
      paySum != null && defaultRate != null
        ? paySum + (extraMinutes / 60) * defaultRate
        : paySum;
    totals.set(employeeId, {
      totalWorkedMinutes,
      totalPay,
      totalTips: tipsByEmployee.get(employeeId) ?? 0,
      hours: totalHoursShown(sumHoursDisplay(hoursByEmployee.get(employeeId) ?? []), roundTotalMinutes),
    });
  }
  return totals;
}
