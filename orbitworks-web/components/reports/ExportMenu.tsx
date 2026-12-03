"use client";

import { useState } from "react";
import { ChevronDown, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import type {
  EmployeeSummary,
  SessionRecord,
  EmployeeExportRecord,
  AttendanceRecord,
  ShiftNote,
  Job,
  RoundingIncrement,
  SiteExit,
} from "@/lib/types";
import {
  toPayrollCsv,
  toPayrollCsvWithOvertime,
  toTimesheetsCsv,
  toEmployeesCsv,
  toAttendanceCsv,
  downloadCsv,
} from "@/lib/reportUtils";
import {
  buildExportFilename,
  exportTimesheetsExcel,
  exportEmployeesExcel,
  exportPayrollExcel,
  exportAttendanceExcel,
} from "@/lib/reportExcelUtils";
import {
  buildDailyBreakdownRows,
  computeEmployeeRoundedTotals,
} from "@/lib/reportDailyBreakdown";
import type { OvertimeEmployeeTotal, OvertimeReportRow } from "@/lib/reportOvertime";

export function ExportDropdown({
  label,
  onExcel,
  onCsv,
}: {
  label: string;
  onExcel: () => void | Promise<void>;
  onCsv: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  async function handleSelect(action: () => void | Promise<void>) {
    setOpen(false);
    setExporting(true);
    try {
      await action();
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={exporting}
        className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 px-3 py-2 text-sm font-medium text-gray-950 transition-colors hover:border-gray-300 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {exporting ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-600" />
            Exporting...
          </>
        ) : (
          <>
            {label}
            <ChevronDown className="h-3.5 w-3.5 text-gray-600" />
          </>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full z-20 mt-1 w-48 overflow-hidden rounded-md border border-gray-200 bg-white shadow-lg">
            <button
              type="button"
              onClick={() => handleSelect(onExcel)}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-gray-950 hover:bg-gray-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-green-600" />
              Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => handleSelect(onCsv)}
              className="flex w-full items-center gap-2 border-t border-gray-100 px-3 py-2.5 text-left text-sm text-gray-950 hover:bg-gray-50"
            >
              <FileText className="h-4 w-4 text-gray-600" />
              CSV
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default function ExportMenu({
  summaries,
  sessions,
  employeeRecords,
  attendanceRecords,
  shiftNotes,
  jobs,
  hoursByEmployeeDay,
  breakHoursByEmployeeDay,
  employeeJobIdById,
  approvedJobIdByEmployeeDay,
  overrides,
  roundDailyMinutes,
  roundTotalMinutes,
  startDate,
  endDate,
  companyName,
  siteExits = [],
  overtime = null,
  tipsByEmployeeDay = new Map(),
  tipsEnabled = false,
}: {
  summaries: EmployeeSummary[];
  sessions: SessionRecord[];
  employeeRecords: EmployeeExportRecord[];
  attendanceRecords: AttendanceRecord[];
  shiftNotes: ShiftNote[];
  jobs: Job[];
  hoursByEmployeeDay: Map<string, number>;
  breakHoursByEmployeeDay: Map<string, number>;
  employeeJobIdById: Map<string, string | null>;
  approvedJobIdByEmployeeDay: Map<string, string | null>;
  overrides: Record<string, string>;
  roundDailyMinutes: RoundingIncrement;
  roundTotalMinutes: RoundingIncrement;
  startDate: string;
  endDate: string;
  companyName: string;
  // Phase 9 (H7 a): the Timesheets Excel gets the job site columns + sheet.
  siteExits?: SiteExit[];
  // Overtime (Task 1): only with the Overtime toggle ON. baseRows = the
  // Approve Hours jobs (Excel keeps its own live Job dropdown, like today);
  // rows/totals = with this page's report-only Job overrides (CSV).
  overtime?: {
    baseRows: OvertimeReportRow[];
    rows: OvertimeReportRow[];
    totals: Map<string, OvertimeEmployeeTotal>;
    multiplier: number;
  } | null;
  // Tips (Task 3): dollars per "employeeId__date" + the toggle. OFF = no
  // Tips column anywhere (and useReports read no tips).
  tipsByEmployeeDay?: Map<string, number>;
  tipsEnabled?: boolean;
}) {
  const dailyRows = buildDailyBreakdownRows(
    summaries,
    hoursByEmployeeDay,
    breakHoursByEmployeeDay,
    jobs,
    overrides,
    roundDailyMinutes,
    tipsByEmployeeDay,
    approvedJobIdByEmployeeDay
  );
  const tipsExport = tipsEnabled ? { byEmployeeDay: tipsByEmployeeDay } : null;
  const roundedTotalsByEmployee = computeEmployeeRoundedTotals(dailyRows, roundTotalMinutes);

  const reports = [
    {
      label: "Timesheets",
      onExcel: () =>
        exportTimesheetsExcel(
          sessions,
          summaries,
          shiftNotes,
          companyName,
          startDate,
          endDate,
          siteExits
        ),
      onCsv: () =>
        downloadCsv(
          toTimesheetsCsv(sessions, startDate, endDate),
          buildExportFilename(companyName, "Timesheets", "csv", startDate, endDate)
        ),
    },
    {
      label: "Employees",
      onExcel: () => exportEmployeesExcel(employeeRecords, companyName, startDate, endDate),
      onCsv: () =>
        downloadCsv(
          toEmployeesCsv(employeeRecords),
          buildExportFilename(companyName, "Employees", "csv")
        ),
    },
    {
      label: "Payroll Hours",
      onExcel: () =>
        exportPayrollExcel(
          summaries,
          jobs,
          hoursByEmployeeDay,
          breakHoursByEmployeeDay,
          employeeJobIdById,
          approvedJobIdByEmployeeDay,
          roundDailyMinutes,
          roundTotalMinutes,
          companyName,
          startDate,
          endDate,
          overtime ? { rows: overtime.baseRows, multiplier: overtime.multiplier } : null,
          tipsExport
        ),
      onCsv: () =>
        downloadCsv(
          overtime
            ? toPayrollCsvWithOvertime(summaries, startDate, endDate, overtime.rows, overtime.totals, tipsEnabled)
            : toPayrollCsv(summaries, startDate, endDate, dailyRows, roundedTotalsByEmployee, tipsEnabled),
          buildExportFilename(companyName, "Payroll", "csv", startDate, endDate)
        ),
    },
    {
      label: "Attendance Report",
      onExcel: () =>
        exportAttendanceExcel(attendanceRecords, companyName, startDate, endDate),
      onCsv: () =>
        downloadCsv(
          toAttendanceCsv(attendanceRecords, startDate, endDate),
          buildExportFilename(companyName, "Attendance", "csv", startDate, endDate)
        ),
    },
  ];

  return (
    <div className="flex flex-wrap gap-2">
      {reports.map((r) => (
        <ExportDropdown key={r.label} label={r.label} onExcel={r.onExcel} onCsv={r.onCsv} />
      ))}
    </div>
  );
}