"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/AuthContext";
import { useCompanySettings } from "@/lib/hooks/useCompanySettings";
import { useReports, type ReportData } from "@/lib/hooks/useReports";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import { useSubcontractors } from "@/lib/hooks/useSubcontractors";
import { useSites } from "@/lib/hooks/useSites";
import { reportSiteOptions, siteFilterFor, type ReportSiteFilter } from "@/lib/reportSiteFilter";
import { ALL_COMPANIES, type CompanyFilter } from "@/lib/reportCompanyFilter";
import { defaultReportRange } from "@/lib/reportUtils";
import { toTimesheetsCsv, downloadCsv } from "@/lib/reportUtils";
import { buildExportFilename, exportAllReportsExcel } from "@/lib/reportExcelUtils";
import { buildDailyBreakdownRows, computeEmployeeRoundedTotals } from "@/lib/reportDailyBreakdown";
import { applyOvertimeOverrides, computeOvertimeTotals } from "@/lib/reportOvertime";
import { payrollExportOptions, type ReportComputedWith } from "@/lib/reportRunSettings";
import AttendanceCards from "@/components/reports/AttendanceCards";
import TimeTrendsCharts from "@/components/reports/TimeTrendsCharts";
import PayrollTable from "@/components/reports/PayrollTable";
import PayrollDayView from "@/components/reports/PayrollDayView";
import ShiftNotesTable from "@/components/reports/ShiftNotesTable";
import ExportMenu, { ExportDropdown } from "@/components/reports/ExportMenu";
import CompanyFilterSelect from "@/components/reports/CompanyFilterSelect";
import SiteExitsReportTable from "@/components/reports/SiteExitsReportTable";
import SiteFilterPicker from "@/components/reports/SiteFilterPicker";

// Placeholder before the first run finishes (Export is hidden until then).
const NOT_RUN_YET: ReportComputedWith = { overtimeEnabled: false, tipsEnabled: false, overtimeMultiplier: 1.5 };

const ROUNDING_LABELS: Record<number, string> = {
  0: "Off",
  5: "5 min",
  15: "15 min",
  30: "30 min",
};

// The Reports page (app/dashboard/reports/page.tsx renders only this, to
// keep page.tsx small). Phase 9: one company filter for every section and
// export (H9 a/a) and the "Job site exits" table + Excel data (H7 a).
// Task 8: a job site picker (the admin's own sites only); every download is
// exactly the report on screen - same run dates, same sites, same company.
export default function ReportsPageView() {
  const { userData } = useAuth();
  const { settings, loading: settingsLoading } = useCompanySettings();
  const { roundDailyMinutes, roundTotalMinutes, automaticBreakMinutes, minimumShiftHours } =
    settings.exportSettings;
  const [companyName, setCompanyName] = useState("OrbitWorks");

  useEffect(() => {
    if (!userData?.companyId) return;
    const companyRef = doc(db, "companies", userData.companyId);
    const unsubscribe = onSnapshot(companyRef, (snapshot) => {
      if (snapshot.exists() && snapshot.data().name) {
        setCompanyName(snapshot.data().name);
      }
    });
    return unsubscribe;
  }, [userData?.companyId]);

  // This week to today in the company time zone. Set again (with the
  // company's own time zone) when the settings load, before the first run.
  const [startDate, setStartDate] = useState(() => defaultReportRange(settings.timeZone).start);
  const [endDate, setEndDate] = useState(() => defaultReportRange(settings.timeZone).end);

  // Report-time-only job overrides, keyed "employeeId__yyyy-mm-dd" -> jobId.
  // Never touches clock sessions.
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const { subcontractors } = useSubcontractors();
  const [companyFilter, setCompanyFilter] = useState<CompanyFilter>(ALL_COMPANIES);
  // Task 8: the job site picker. null = every option checked (default).
  const { sites } = useSites();
  const { access, can, serverReads } = useAdminAccess();
  const siteOptions = useMemo(() => reportSiteOptions(sites, access), [sites, access]);
  const [selectedSites, setSelectedSites] = useState<string[] | null>(null);
  const siteFilter: ReportSiteFilter = useMemo(() => siteFilterFor(siteOptions, selectedSites), [siteOptions, selectedSites]);

  const {
    loading,
    error,
    summaries,
    attendance,
    hoursPerDay,
    employeesPerDay,
    avgHoursPerEmployee,
    sessions,
    employeeRecords,
    attendanceRecords,
    shiftNotes,
    siteExits,
    jobs,
    hoursByEmployeeDay,
    breakHoursByEmployeeDay,
    tipsByEmployeeDay,
    employeeJobIdById,
    approvedJobIdByEmployeeDay,
    overtimeRows,
    computedWith,
    allSitesDayTotals,
    runRange,
    runReport,
  } = useReports();
  // Downloads need Export payroll (Task 4 D21). Task 8 (D1): they are built
  // from the report on screen - a restricted admin's data already comes from
  // the server limited to their (picked) sites, so no other site can be in
  // a file. Never export before the settings and the run they belong to are
  // loaded (the first run used to go out on the default settings).
  const canExport = can("exportPayroll");
  const exportReady = canExport && !settingsLoading && computedWith !== null && runRange !== null;
  // The run's dates: the downloads AND the tables below use these, never the
  // live date inputs (they can be edited without Refresh).
  const exportStart = runRange?.startDate ?? startDate;
  const exportEnd = runRange?.endDate ?? endDate;
  const ex: Omit<ReportData, "allSitesDayTotals"> = {
          summaries: summaries ?? [],
          attendance,
          hoursPerDay,
          employeesPerDay,
          avgHoursPerEmployee,
          jobSiteReports: [],
          activeJobSiteCount: 0,
          sessions,
          employeeRecords,
          attendanceRecords,
          shiftNotes,
          siteExits,
          jobs,
          employeeJobIdById,
          hoursByEmployeeDay,
          breakHoursByEmployeeDay,
          tipsByEmployeeDay,
          approvedJobIdByEmployeeDay,
          overtimeRows,
          computedWith: computedWith ?? NOT_RUN_YET,
        };
  // Tips (Task 3): Tips columns everywhere only while the toggle is ON
  // (OFF = useReports reads no tips, so every number is as before). Taken
  // from the settings the report was run with, not the live ones, so the
  // Tips column and the tips in it always come from the same run.
  const tipsEnabled = computedWith?.tipsEnabled ?? false;

  // Overtime (Task 1): only non-null with the Overtime toggle ON. Every
  // section and export below falls back to today's data when it's null.
  const overtimeMultiplier = computedWith?.overtimeMultiplier ?? settings.overtimeMultiplier;
  // The downloads' overtime view (same overrides) - from `ex`.
  const exportOvertimeView = useMemo(() => {
    if (!ex.overtimeRows) return null;
    const multiplier = ex.computedWith.overtimeMultiplier;
    const rows = applyOvertimeOverrides(ex.overtimeRows, overrides, ex.jobs, multiplier);
    return {
      baseRows: ex.overtimeRows,
      rows,
      totals: computeOvertimeTotals(rows, roundTotalMinutes),
      multiplier,
    };
  }, [ex.overtimeRows, ex.jobs, ex.computedWith.overtimeMultiplier, overrides, roundTotalMinutes]);
  // Overtime layout + Tips column for the downloads, from the export data's
  // own run (lib/reportRunSettings.ts).
  const exportPayroll = payrollExportOptions(ex);

  const overtimeView = useMemo(() => {
    if (!overtimeRows) return null;
    const rows = applyOvertimeOverrides(overtimeRows, overrides, jobs, overtimeMultiplier);
    return {
      baseRows: overtimeRows,
      rows,
      totals: computeOvertimeTotals(rows, roundTotalMinutes),
      multiplier: overtimeMultiplier,
    };
  }, [overtimeRows, overrides, jobs, overtimeMultiplier, roundTotalMinutes]);

  function handleRunReport(
    start: string,
    end: string,
    filter: CompanyFilter = companyFilter,
    sitesFilter: ReportSiteFilter = siteFilter
  ) {
    setOverrides({});
    runReport(start, end, filter, sitesFilter);
  }

  function handleCompanyChange(filter: CompanyFilter) {
    setCompanyFilter(filter);
    handleRunReport(startDate, endDate, filter);
  }

  // A1: a new site pick re-runs the report straight away.
  function handleSitesChange(next: string[] | null) {
    setSelectedSites(next);
    handleRunReport(startDate, endDate, companyFilter, siteFilterFor(siteOptions, next));
  }

  // First run once the settings have loaded (overrides start empty, so
  // nothing to reset here): the default range needs the company time zone.
  // Later runs go through handleRunReport.
  const firstRunDone = useRef(false);
  useEffect(() => {
    if (settingsLoading || firstRunDone.current) return;
    firstRunDone.current = true;
    const range = defaultReportRange(settings.timeZone);
    setStartDate(range.start);
    setEndDate(range.end);
    runReport(range.start, range.end, ALL_COMPANIES, null);
  }, [settingsLoading, settings.timeZone, runReport]);

  function handleOverrideChange(employeeId: string, date: string, jobId: string) {
    const key = `${employeeId}__${date}`;
    setOverrides((prev) => {
      if (!jobId) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: jobId };
    });
  }

  // Single source for every rounded/break-aware number on this page - the
  // Daily Breakdown table, the Payroll summary's Est. pay, and the Payroll
  // CSV export all read from this same pair of values, so none of them can
  // drift apart from each other.
  const dailyRows = useMemo(
    () =>
      summaries
        ? buildDailyBreakdownRows(
            summaries,
            hoursByEmployeeDay,
            breakHoursByEmployeeDay,
            jobs,
            overrides,
            roundDailyMinutes,
            tipsByEmployeeDay,
            approvedJobIdByEmployeeDay
          )
        : [],
    [summaries, hoursByEmployeeDay, breakHoursByEmployeeDay, jobs, overrides, roundDailyMinutes, tipsByEmployeeDay, approvedJobIdByEmployeeDay]
  );
  const roundedTotalsByEmployee = useMemo(
    () => computeEmployeeRoundedTotals(dailyRows, roundTotalMinutes),
    [dailyRows, roundTotalMinutes]
  );

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-gray-950">Reports</h1>
          <p className="mt-1 text-sm text-gray-600">
            Attendance, time trends, and payroll.
          </p>
        </div>
        {summaries && exportReady && (
          <ExportDropdown
            label="Export"
            onExcel={() =>
              exportAllReportsExcel(
                ex.sessions,
                ex.summaries,
                ex.employeeRecords,
                ex.attendanceRecords,
                ex.shiftNotes,
                ex.jobs,
                ex.hoursByEmployeeDay,
                ex.breakHoursByEmployeeDay,
                ex.employeeJobIdById,
                ex.approvedJobIdByEmployeeDay,
                roundDailyMinutes,
                roundTotalMinutes,
                companyName,
                exportStart,
                exportEnd,
                ex.siteExits,
                exportPayroll.overtime,
                exportPayroll.tips
              )
            }
            onCsv={() =>
              downloadCsv(
                toTimesheetsCsv(ex.sessions, exportStart, exportEnd),
                buildExportFilename(companyName, "Timesheets", "csv", exportStart, exportEnd)
              )
            }
          />
        )}
      </div>

      <div className="mt-6 rounded-lg border border-gray-200 bg-white p-4">
        <p className="mb-3 text-xs text-gray-500">
          Only approved hours will show on the export. Sessions still pending approval on
          Timesheet Approvals are left out of totals until they&apos;re approved.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div>
              <label htmlFor="startDate" className="mb-1.5 block text-sm font-medium text-gray-950">
                Start date
              </label>
              <input
                id="startDate"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
              />
            </div>
            <div>
              <label htmlFor="endDate" className="mb-1.5 block text-sm font-medium text-gray-950">
                End date
              </label>
              <input
                id="endDate"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
              />
            </div>
            <SiteFilterPicker options={siteOptions} selected={selectedSites} onChange={handleSitesChange} />
            <CompanyFilterSelect value={companyFilter} onChange={handleCompanyChange} subcontractors={subcontractors} mainCompanyName={companyName} />
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/dashboard/settings"
              className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-600 hover:bg-gray-200"
            >
              Daily rounding: {ROUNDING_LABELS[roundDailyMinutes]}
            </Link>
            <Link
              href="/dashboard/settings"
              className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-600 hover:bg-gray-200"
            >
              Total rounding: {ROUNDING_LABELS[roundTotalMinutes]}
            </Link>
            <Link
              href="/dashboard/settings"
              className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-600 hover:bg-gray-200"
            >
              Auto break: {automaticBreakMinutes > 0 ? `${automaticBreakMinutes} min` : "Off"}
            </Link>
            <Link
              href="/dashboard/settings"
              className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-600 hover:bg-gray-200"
            >
              Min shift: {minimumShiftHours > 0 ? `${minimumShiftHours}h` : "None"}
            </Link>
            <button
              onClick={() => handleRunReport(startDate, endDate)}
              disabled={loading}
              className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {loading ? "Calculating..." : "Refresh"}
            </button>
          </div>
        </div>
      </div>
      <p className="mt-2 text-xs text-gray-600">
        Unapproved time entries won&apos;t appear in these reports or exports.{" "}
        <Link href="/dashboard/timesheet-approvals" className="font-medium text-accent hover:underline">
          Approve hours
        </Link>{" "}
        to include them.
      </p>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {summaries && (
        <div className="mt-6 space-y-8">
          {exportReady && (
            <ExportMenu
              summaries={ex.summaries}
              sessions={ex.sessions}
              employeeRecords={ex.employeeRecords}
              attendanceRecords={ex.attendanceRecords}
              shiftNotes={ex.shiftNotes}
              jobs={ex.jobs}
              hoursByEmployeeDay={ex.hoursByEmployeeDay}
              breakHoursByEmployeeDay={ex.breakHoursByEmployeeDay}
              employeeJobIdById={ex.employeeJobIdById}
              approvedJobIdByEmployeeDay={ex.approvedJobIdByEmployeeDay}
              overrides={overrides}
              roundDailyMinutes={roundDailyMinutes}
              roundTotalMinutes={roundTotalMinutes}
              startDate={exportStart}
              endDate={exportEnd}
              companyName={companyName}
              siteExits={ex.siteExits}
              overtime={exportOvertimeView}
              tipsByEmployeeDay={ex.tipsByEmployeeDay}
              tipsEnabled={ex.computedWith.tipsEnabled}
            />
          )}
          {(serverReads || siteFilter) && (
            <p className="text-xs text-gray-600">
              {serverReads && !siteFilter
                ? "This report shows the job sites you have access to."
                : "This report shows the job sites you picked."}{" "}
              Day totals and overtime count every site.
              {canExport && " Downloads match this view."}
            </p>
          )}
          <AttendanceCards attendance={attendance} />
          <TimeTrendsCharts
            hoursPerDay={hoursPerDay}
            employeesPerDay={employeesPerDay}
            avgHoursPerEmployee={avgHoursPerEmployee}
          />
          <PayrollTable
            summaries={summaries}
            startDate={exportStart}
            endDate={exportEnd}
            roundedTotalsByEmployee={roundedTotalsByEmployee}
            overtimeTotals={overtimeView?.totals ?? null}
            tipsEnabled={tipsEnabled}
          />
          <PayrollDayView
            startDate={exportStart}
            endDate={exportEnd}
            summaries={summaries}
            jobs={jobs}
            hoursByEmployeeDay={hoursByEmployeeDay}
            breakHoursByEmployeeDay={breakHoursByEmployeeDay}
            roundDailyMinutes={roundDailyMinutes}
            overrides={overrides}
            onOverrideChange={handleOverrideChange}
            dayJobIdByEmployeeDay={approvedJobIdByEmployeeDay}
            overtimeRows={overtimeView?.rows ?? null}
            tipsByEmployeeDay={tipsByEmployeeDay}
            tipsEnabled={tipsEnabled}
            allSitesDayTotals={allSitesDayTotals}
          />
          <ShiftNotesTable notes={shiftNotes} />
          <SiteExitsReportTable exits={siteExits} />
        </div>
      )}
    </div>
  );
}
