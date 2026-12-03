"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  collection,
  query,
  where,
  orderBy,
  getDocs,
  Timestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import { fetchShiftData, type DocLike, type ShiftDataResult } from "@/lib/shiftData";
import { DAY_MS, mergeShiftData, REPORT_CHUNK_WEEKS, reportChunks } from "@/lib/reportChunks";
import { useAuth } from "@/lib/AuthContext";
import { useCompanySettings, overtimeSettingsFrom } from "@/lib/hooks/useCompanySettings";
import { overtimeWeekKey } from "@/lib/overtime";
import {
  buildOvertimeReportRows,
  dayTotalsFromRows,
  pairReportShifts,
  type OvertimeReportRow,
  type ReportEmployee,
} from "@/lib/reportOvertime";
import type {
  EmployeeSummary,
  AttendanceStats,
  TimeTrendsPoint,
  EmployeesPerDayPoint,
  JobSiteReport,
  SessionRecord,
  EmployeeExportRecord,
  AttendanceRecord,
  ShiftNote,
  SiteExit,
  Job,
} from "@/lib/types";
import { ALL_COMPANIES, companyMatches, type CompanyFilter } from "@/lib/reportCompanyFilter";
import { APPROVALS_CUTOVER_DATE } from "@/lib/reportUtils";
import { approvalsQueryStart } from "@/lib/approvalsWindow";
import {
  type EventWithDate,
  computeExcludedEventIds,
  buildEmployeeDerivedMaps,
  buildEmployeeExportRecords,
  buildShiftNotes,
  computePayrollAndSessions,
  computeAttendanceAndSiteReports,
} from "@/lib/reportComputations";
import { toastIfPermissionDenied } from "@/lib/permissionErrors";
import { reportComputedWith, reportSettingsKey, type ReportComputedWith } from "@/lib/reportRunSettings";
import { fillSessionJobIds, pickedSessionJobId } from "@/lib/sessionJob";
import {
  employeeInSites,
  filterEventsBySite,
  linkedRecordAllowed,
  siteAllowed,
  siteIdsForServer,
  type ReportSiteFilter,
} from "@/lib/reportSiteFilter";

// Everything one report run produces (Task 4: computed once per source).
export type ReportData = {
  summaries: EmployeeSummary[];
  attendance: AttendanceStats | null;
  hoursPerDay: TimeTrendsPoint[];
  employeesPerDay: EmployeesPerDayPoint[];
  avgHoursPerEmployee: number;
  jobSiteReports: JobSiteReport[];
  activeJobSiteCount: number;
  sessions: SessionRecord[];
  employeeRecords: EmployeeExportRecord[];
  attendanceRecords: AttendanceRecord[];
  shiftNotes: ShiftNote[];
  siteExits: SiteExit[];
  jobs: Job[];
  employeeJobIdById: Map<string, string | null>;
  hoursByEmployeeDay: Map<string, number>;
  breakHoursByEmployeeDay: Map<string, number>;
  tipsByEmployeeDay: Map<string, number>;
  approvedJobIdByEmployeeDay: Map<string, string | null>;
  overtimeRows: OvertimeReportRow[] | null;
  // Task 4 rule 2 / Task 8 F1: the employee-days' FULL (all sites) worked +
  // OT minutes whenever the view is narrowed to some sites (restricted
  // admin, or fewer sites picked), "employeeId__date" -> totals. Overtime
  // ON only; null otherwise.
  allSitesDayTotals: Map<string, { workedMinutes: number; overtimeMinutes: number }> | null;
  // The settings this run was computed with - the downloads follow these,
  // never the live settings (lib/reportRunSettings.ts).
  computedWith: ReportComputedWith;
};

export function useReports() {
  const { userData } = useAuth();
  // settingsLoading: a report never runs on the default settings
  // (Overtime OFF, Tips OFF) - runReport waits for the company doc.
  const { settings, loading: settingsLoading } = useCompanySettings();
  const companyId = userData?.companyId;
  const { serverReads, access } = useAdminAccess();

  // Task 4: the server data for a restricted admin's report - the widest
  // window any part of the report reads (the OT week before startDate).
  // Task 8: their sites only, narrowed to the picked sites (siteIds) - the
  // downloads use this same data (D1), so they never hold other sites.
  const overtimeWeekStartsOn = settings.overtimeWeekStartsOn;
  const loadServerReportData = useCallback(async (
    startDate: string,
    endDate: string,
    start: Date,
    end: Date,
    siteIds: string[] | undefined
  ): Promise<ShiftDataResult> => {
    const purpose = "shifts" as const;
    const wideStart = new Date(`${overtimeWeekKey(startDate, overtimeWeekStartsOn)}T00:00:00`);
    wideStart.setDate(wideStart.getDate() - 1);
    if (wideStart > start) wideStart.setTime(start.getTime());
    const wideEnd = new Date(end);
    wideEnd.setDate(wideEnd.getDate() + 1);
    const wideStartKey = `${wideStart.getFullYear()}-${String(wideStart.getMonth() + 1).padStart(2, "0")}-${String(wideStart.getDate()).padStart(2, "0")}`;
    const approvalsStart = approvalsQueryStart(wideStartKey < startDate ? wideStartKey : startDate, APPROVALS_CUTOVER_DATE);
    const oneCall = () =>
      Promise.all([
        fetchShiftData({
          purpose,
          startMs: wideStart.getTime(),
          endMs: wideEnd.getTime(),
          startDate: approvalsStart,
          endDate,
          siteIds,
          want: { clockEvents: true, approvals: true, overtime: true },
        }),
        fetchShiftData({ purpose, startMs: start.getTime(), endMs: end.getTime(), siteIds, want: { shiftNotes: true, siteExits: true } }),
      ]).then(([shiftsPart, notesPart]) => ({ ...shiftsPart, shiftNotes: notesPart.shiftNotes, siteExits: notesPart.siteExits }));
    // Audit 12/02: a long range is loaded in chunks of REPORT_CHUNK_WEEKS
    // whole overtime weeks (week start = the company's), one after another,
    // and merged - one call no longer holds months of every site's events.
    // Each shift's overtime is computed by the server over its own whole
    // week, so it doesn't depend on where a chunk ends.
    const weekStart = new Date(`${overtimeWeekKey(startDate, overtimeWeekStartsOn)}T00:00:00`);
    if (wideEnd.getTime() - weekStart.getTime() <= (REPORT_CHUNK_WEEKS + 1) * 7 * DAY_MS) return oneCall();
    const chunks = reportChunks(weekStart, wideStart, wideEnd, approvalsStart, endDate, start, end);
    const parts: ShiftDataResult[] = [];
    for (const c of chunks) {
      const [shiftsPart, notesPart] = await Promise.all([
        fetchShiftData({
          purpose,
          startMs: c.startMs,
          endMs: c.endMs,
          startDate: c.startDate,
          endDate: c.endDate,
          siteIds,
          want: { clockEvents: true, approvals: true, overtime: true },
        }),
        c.notesStartMs <= c.notesEndMs
          ? fetchShiftData({ purpose, startMs: c.notesStartMs, endMs: c.notesEndMs, siteIds, want: { shiftNotes: true, siteExits: true } })
          : null,
      ]);
      parts.push({ ...shiftsPart, shiftNotes: notesPart?.shiftNotes ?? [], siteExits: notesPart?.siteExits ?? [] });
    }
    return mergeShiftData(parts);
  }, [overtimeWeekStartsOn]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [summaries, setSummaries] = useState<EmployeeSummary[] | null>(null);
  const [attendance, setAttendance] = useState<AttendanceStats | null>(null);
  const [hoursPerDay, setHoursPerDay] = useState<TimeTrendsPoint[]>([]);
  const [employeesPerDay, setEmployeesPerDay] = useState<EmployeesPerDayPoint[]>([]);
  const [avgHoursPerEmployee, setAvgHoursPerEmployee] = useState(0);
  const [jobSiteReports, setJobSiteReports] = useState<JobSiteReport[]>([]);
  const [activeJobSiteCount, setActiveJobSiteCount] = useState(0);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [employeeRecords, setEmployeeRecords] = useState<EmployeeExportRecord[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [shiftNotes, setShiftNotes] = useState<ShiftNote[]>([]);
  // Phase 9 (H7 a): job site exits that started in the range (Reports
  // table, Excel Detail columns + "Job site exits" sheet).
  const [siteExits, setSiteExits] = useState<SiteExit[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [employeeJobIdById, setEmployeeJobIdById] = useState<Map<string, string | null>>(
    new Map()
  );
  const [hoursByEmployeeDay, setHoursByEmployeeDay] = useState<Map<string, number>>(
    new Map()
  );
  const [breakHoursByEmployeeDay, setBreakHoursByEmployeeDay] = useState<Map<string, number>>(
    new Map()
  );
  // Tips (Task 3): dollars per "employeeId__date" (empty while Tips is OFF).
  const [tipsByEmployeeDay, setTipsByEmployeeDay] = useState<Map<string, number>>(new Map());
  const [approvedJobIdByEmployeeDay, setApprovedJobIdByEmployeeDay] = useState<
    Map<string, string | null>
  >(new Map());
  // Overtime (Task 1): day rows with Overtime, only when the company's
  // Overtime toggle is ON. null = OFF - every section and export then uses
  // the existing (unchanged) data above.
  const [overtimeRows, setOvertimeRows] = useState<OvertimeReportRow[] | null>(null);
  // The settings the report on screen was computed with (null = no run yet).
  const [computedWith, setComputedWith] = useState<ReportComputedWith | null>(null);

  // Task 4 (D2): one report computation, from a source - Firestore directly
  // ("direct"), or the server for an Admin limited to some sites ("server",
  // their sites only). Task 8: siteFilter = the Reports site picker (null =
  // no narrowing). The direct path filters here; the server path sends it
  // as siteIds and the server applies it together with their access. The
  // downloads are built from this same result (D1).
  const computeReport = useCallback(
    async (
      startDate: string,
      endDate: string,
      companyFilter: CompanyFilter,
      siteFilter: ReportSiteFilter,
      source: "direct" | "server"
    ): Promise<ReportData> => {
      if (!companyId) throw new Error("No company loaded.");
      const out = { allSitesDayTotals: null } as unknown as ReportData;
      out.computedWith = reportComputedWith(settings);
        const start = new Date(startDate + "T00:00:00");
        const end = new Date(endDate + "T23:59:59");

        const eventsRef = collection(db, "companies", companyId, "clockEvents");
        const q = query(
          eventsRef,
          where("timestamp", ">=", Timestamp.fromDate(start)),
          where("timestamp", "<=", Timestamp.fromDate(end)),
          orderBy("timestamp", "asc")
        );
        // Task 4 (D2): a restricted admin's data comes from the server -
        // their sites only, narrowed by the picker (Task 8).
        const serverData =
          source === "direct" ? null : await loadServerReportData(startDate, endDate, start, end, siteIdsForServer(siteFilter));
        const inNarrowRange = (d: DocLike) => {
          const ms = (d.data().timestamp as Timestamp | undefined)?.toMillis() ?? 0;
          return ms >= start.getTime() && ms <= end.getTime();
        };
        const snapshot = serverData ? { docs: serverData.clockEvents.filter(inNarrowRange) } : await getDocs(q);
        const events = snapshot.docs.map((d) => {
          const data = d.data() as Omit<EventWithDate, "id">;
          // Reports use the corrected time when a clock event has been
          // adjusted by an admin, so payroll/hours/attendance reflect
          // corrections. The date-range query filter above still runs on
          // the original (unadjusted) timestamp so a correction can't
          // move an event in or out of the selected report window.
          const effectiveTimestamp = data.adjustedTimestamp ?? data.timestamp;
          return { id: d.id, ...data, timestamp: effectiveTimestamp };
        });

        const approvalsRef = collection(db, "companies", companyId, "timesheetApprovals");
        const approvalsQuery = query(
          approvalsRef,
          // Phase 10 (W8 a): from the range's start (one day early), not
          // from the cutover - lib/approvalsWindow.ts.
          where("date", ">=", approvalsQueryStart(startDate, APPROVALS_CUTOVER_DATE)),
          where("date", "<=", endDate)
        );
        const narrowApprovalsStart = approvalsQueryStart(startDate, APPROVALS_CUTOVER_DATE);
        const approvalsSnapshot = serverData
          ? { docs: serverData.approvals.filter((d) => String(d.data().date ?? "") >= narrowApprovalsStart) }
          : await getDocs(approvalsQuery);
        const approvalStatusByClockInId = new Map<string, "pending" | "approved">();
        // Auto Break settings frozen on an approved session at the moment
        // it was approved - same frozen-vs-live split the Timesheet
        // Approvals page already applies. Only populated for approved
        // docs; a pending or pre-cutover (no doc at all) session has no
        // entry here, so computePayrollAndSessions falls back to the
        // company's live settings for those, same as before this existed.
        const autoBreakByClockInId = new Map<string, { minutes: number; minShiftHours: number }>();
        // Job picked and saved on a Timesheet Approvals row, rolled up to
        // one vote per employee+day - keyed the same way as
        // hoursByEmployeeDay ("employeeId__date") so buildDayRows can look
        // it up directly. A day with more than one session can have more
        // than one approval doc; if they picked different jobs, that's
        // ambiguous at the day level so it falls back to the employee's
        // assigned job rather than guessing which session's pick wins.
        // Step 6: a pending session with no job kept on its doc votes its
        // shift's job (scheduledJobId) - lib/sessionJob.ts.
        const approvedJobIdVotesByDay = new Map<string, Set<string>>();
        const scheduledJobIdByClockInId = new Map(
          events.filter((e) => e.type === "in").map((e) => [e.id, e.scheduledJobId ?? null] as const)
        );
        // Tips (Task 3): only read while the Tips toggle is ON - OFF leaves
        // every export exactly as before (saved tips are kept, D7).
        const tipCentsByClockInId = new Map<string, number>();
        const readTip = (id: string, raw: unknown) => {
          if (settings.tipsEnabled && typeof raw === "number" && raw > 0) tipCentsByClockInId.set(id, raw);
        };
        approvalsSnapshot.docs.forEach((d) => {
          const data = d.data() as {
            status?: "pending" | "approved";
            employeeId?: string;
            date?: string;
            jobId?: string | null;
            autoBreakMinutesApplied?: number;
            autoBreakMinShiftHoursApplied?: number;
            tipCents?: number;
            siteId?: string | null;
          };
          approvalStatusByClockInId.set(d.id, data.status ?? "pending");
          readTip(d.id, data.tipCents);
          if (data.status === "approved") {
            autoBreakByClockInId.set(d.id, {
              minutes: data.autoBreakMinutesApplied ?? 0,
              minShiftHours: data.autoBreakMinShiftHoursApplied ?? 0,
            });
          }
          // Task 8: a narrowed view's day job comes from its own sites' shifts
          // (the server path only returns those approvals anyway).
          const voteCounts = !!serverData || siteAllowed(siteFilter, data.siteId);
          const voteJobId = pickedSessionJobId(data, scheduledJobIdByClockInId.get(d.id));
          if (voteCounts && voteJobId && data.employeeId && data.date) {
            const key = `${data.employeeId}__${data.date}`;
            const votes = approvedJobIdVotesByDay.get(key) ?? new Set<string>();
            votes.add(voteJobId);
            approvedJobIdVotesByDay.set(key, votes);
          }
        });
        const approvedJobIdByEmployeeDayOut = new Map<string, string | null>();
        approvedJobIdVotesByDay.forEach((votes, key) => {
          approvedJobIdByEmployeeDayOut.set(key, votes.size === 1 ? Array.from(votes)[0] : null);
        });
        out.approvedJobIdByEmployeeDay = (approvedJobIdByEmployeeDayOut);

        const excludedEventIds = computeExcludedEventIds(events, approvalStatusByClockInId);
        // Task 8: the direct path narrows to the picked sites by each
        // session's clock-in site (the server path already did).
        const siteFiltered = serverData ? null : siteFilter;
        const siteEvents = filterEventsBySite(events, (e) => e.timestamp.toMillis(), siteFiltered);
        const clockInSiteById = new Map(events.filter((e) => e.type === "in").map((e) => [e.id, e.siteId ?? null]));

        const employeesRef = collection(db, "companies", companyId, "employees");
        const employeesSnapshot = await getDocs(employeesRef);
        const companyOfEmployee = new Map(employeesSnapshot.docs.map((d) => [d.id, (d.data().subcontractorId as string | null | undefined) ?? null]));
        const inCompany = (employeeId: string | null | undefined) =>
          !!employeeId && companyMatches(companyFilter, companyOfEmployee.get(employeeId) ?? null);
        const gatedEvents = siteEvents.filter((event) => !excludedEventIds.has(event.id) && inCompany(event.employeeId));
        // Task 5 (K8): kiosk records never clock in - never a report row.
        const employeeDocs = employeesSnapshot.docs.filter((d) => inCompany(d.id) && d.get("kiosk") !== true);

        // ---- Jobs (name + live hourly rate) ----
        const jobsRef = collection(db, "companies", companyId, "jobs");
        const jobsSnapshot = await getDocs(jobsRef);
        const jobsMap = new Map<string, Job>();
        jobsSnapshot.docs.forEach((d) => {
          const data = d.data() as Omit<Job, "id">;
          jobsMap.set(d.id, { id: d.id, ...data });
        });
        out.jobs = (Array.from(jobsMap.values()));

        const { employeeJobIdById: employeeJobIdByIdOut, defaultRateByEmployeeId, subcontractorByEmployeeId } =
          buildEmployeeDerivedMaps(employeeDocs, jobsMap);
        out.employeeJobIdById = (employeeJobIdByIdOut);

        const sitesRef = collection(db, "companies", companyId, "jobSites");
        const sitesSnapshot = await getDocs(sitesRef);
        let activeSites = 0;
        const siteNameByIdAll = new Map<string, string>();
        sitesSnapshot.docs.forEach((d) => {
          const data = d.data() as { name?: string; active?: boolean };
          siteNameByIdAll.set(d.id, data.name ?? "Unknown site");
          if (data.active) activeSites += 1;
        });
        out.activeJobSiteCount = (activeSites);

        // E1 change (Task 8): a narrowed view (picked sites, or an Admin
        // limited to some sites) lists only employees with a shown shift or
        // assigned to a shown site, and only the shown sites in their row.
        const shownSites: ReadonlySet<string> | null =
          siteFilter ?? (source === "server" && access.sites !== "all" ? new Set(access.sites) : null);
        const employeeIdsWithShift = new Set(gatedEvents.map((e) => e.employeeId));
        out.employeeRecords = (
          buildEmployeeExportRecords(
            employeeDocs.filter((d) =>
              employeeInSites(d.id, d.data().assignedSiteIds as string[] | undefined, shownSites, employeeIdsWithShift)
            ),
            jobsMap,
            siteNameByIdAll,
            defaultRateByEmployeeId,
            (id) => !shownSites || shownSites.has(id)
          )
        );

        // ---- Shift notes (supervisor-written, scoped to the same date range) ----
        const usersRef = collection(db, "users");
        const usersQuery = query(usersRef, where("companyId", "==", companyId));
        const usersSnapshot = await getDocs(usersQuery);
        const nameByUid = new Map<string, string>();
        usersSnapshot.docs.forEach((d) => {
          const data = d.data() as { name?: string };
          nameByUid.set(d.id, data.name ?? "Unknown");
        });

        const notesRef = collection(db, "companies", companyId, "shiftNotes");
        const notesQuery = query(
          notesRef,
          where("timestamp", ">=", Timestamp.fromDate(start)),
          where("timestamp", "<=", Timestamp.fromDate(end)),
          orderBy("timestamp", "asc")
        );
        const notesSnapshot = serverData ? { docs: serverData.shiftNotes } : await getDocs(notesQuery);
        const notesDocs = (notesSnapshot.docs as DocLike[]).filter((d) =>
          linkedRecordAllowed(siteFiltered, clockInSiteById, d.data().clockEventId as string | undefined, d.data().siteId as string | null | undefined)
        );
        out.shiftNotes = (
          buildShiftNotes(notesDocs as unknown as Parameters<typeof buildShiftNotes>[0], nameByUid).filter((n) =>
            n.employeeId ? inCompany(n.employeeId) : companyFilter === ALL_COMPANIES
          )
        );

        const exitsSnapshot = serverData ? { docs: serverData.siteExits } : await getDocs(
          query(
            collection(db, "companies", companyId, "siteExits"),
            where("startMs", ">=", start.getTime()),
            where("startMs", "<=", end.getTime()),
            orderBy("startMs", "asc")
          )
        );
        out.siteExits = (
          exitsSnapshot.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<SiteExit, "id">) }))
            .filter((x) => inCompany(x.employeeId))
            .filter((x) => linkedRecordAllowed(siteFiltered, clockInSiteById, x.clockInEventId, x.siteId))
        );

        const payroll = computePayrollAndSessions(
          gatedEvents,
          subcontractorByEmployeeId,
          defaultRateByEmployeeId,
          settings.exportSettings.automaticBreakMinutes,
          settings.exportSettings.minimumShiftHours,
          autoBreakByClockInId,
          tipCentsByClockInId,
          settings.timeZone
        );
        // jobId: the employee's assigned job, for the Daily breakdown's
        // job label (job name / Customized / Not specified).
        out.summaries = payroll.summaries.map((s) => ({ ...s, jobId: employeeJobIdByIdOut.get(s.employeeId) ?? null }));
        out.hoursByEmployeeDay = (payroll.hoursByEmployeeDay);
        out.breakHoursByEmployeeDay = (payroll.breakHoursByEmployeeDay);
        out.tipsByEmployeeDay = (payroll.tipsByEmployeeDay);
        out.sessions = (payroll.sessions);
        out.avgHoursPerEmployee = (payroll.avgHoursPerEmployee);
        out.hoursPerDay = (payroll.hoursPerDay);

        const attendanceResult = computeAttendanceAndSiteReports(
          gatedEvents,
          payroll.siteHoursTotal,
          payroll.siteCostTotal,
          subcontractorByEmployeeId,
          settings.businessHours.open,
          settings.attendanceRules.gracePeriodMinutes ?? 0,
          payroll.breakHoursByEmployeeDay,
          settings.timeZone
        );
        // ---- Overtime (Task 1), only with the Overtime toggle ON ----
        // Weekly OT needs the whole week, so this loads from the start of
        // the week containing startDate (company week start + time zone),
        // with a day of margin each side; rows outside startDate..endDate
        // are computed but not shown. Same approval gating and company
        // filter as everything above.
        if (settings.overtimeEnabled) {
          const otSettings = overtimeSettingsFrom(settings);
          const weekStartKey = overtimeWeekKey(startDate, otSettings.weekStartsOn);
          const wideStart = new Date(`${weekStartKey}T00:00:00`);
          wideStart.setDate(wideStart.getDate() - 1);
          const wideEnd = new Date(end);
          wideEnd.setDate(wideEnd.getDate() + 1);
          const wideSnapshot = serverData ? { docs: serverData.clockEvents } : await getDocs(
            query(
              eventsRef,
              where("timestamp", ">=", Timestamp.fromDate(wideStart)),
              where("timestamp", "<=", Timestamp.fromDate(wideEnd)),
              orderBy("timestamp", "asc")
            )
          );
          const wideEvents = wideSnapshot.docs.map((d) => {
            const data = d.data() as Omit<EventWithDate, "id">;
            return { id: d.id, ...data, timestamp: data.adjustedTimestamp ?? data.timestamp };
          });
          const wideStartKey = `${wideStart.getFullYear()}-${String(wideStart.getMonth() + 1).padStart(2, "0")}-${String(wideStart.getDate()).padStart(2, "0")}`;
          const wideApprovals = serverData ? { docs: serverData.approvals } : await getDocs(
            query(
              approvalsRef,
              where("date", ">=", approvalsQueryStart(wideStartKey < startDate ? wideStartKey : startDate, APPROVALS_CUTOVER_DATE)),
              where("date", "<=", endDate)
            )
          );
          const wideStatus = new Map<string, "pending" | "approved">();
          const wideAutoBreak = new Map<string, { minutes: number; minShiftHours: number }>();
          const jobIdByClockInId = new Map<string, string | null>();
          const approvalJobById = new Map<string, { status?: string; jobId?: string | null }>();
          const frozenOvertimeMinutesByClockInId = new Map<string, number>();
          const frozenRatesByClockInId = new Map<string, { rate: number; overtimeRate: number | null }>();
          wideApprovals.docs.forEach((d) => {
            const data = d.data() as {
              status?: "pending" | "approved";
              jobId?: string | null;
              autoBreakMinutesApplied?: number;
              autoBreakMinShiftHoursApplied?: number;
              overtimeApplied?: { overtimeMinutes?: number; rate?: number | null; overtimeRate?: number | null };
              tipCents?: number;
            };
            readTip(d.id, data.tipCents);
            if (data.status === "approved" && typeof data.overtimeApplied?.overtimeMinutes === "number") {
              frozenOvertimeMinutesByClockInId.set(d.id, data.overtimeApplied.overtimeMinutes);
              // Decision 4B: rates frozen with it (docs approved before 4B
              // have none -> live rates).
              if (typeof data.overtimeApplied.rate === "number") {
                frozenRatesByClockInId.set(d.id, {
                  rate: data.overtimeApplied.rate,
                  overtimeRate: data.overtimeApplied.overtimeRate ?? null,
                });
              }
            }
            wideStatus.set(d.id, data.status ?? "pending");
            if (data.status === "approved") {
              wideAutoBreak.set(d.id, {
                minutes: data.autoBreakMinutesApplied ?? 0,
                minShiftHours: data.autoBreakMinShiftHoursApplied ?? 0,
              });
            }
            if (data.jobId) jobIdByClockInId.set(d.id, data.jobId);
            approvalJobById.set(d.id, { status: data.status, jobId: data.jobId });
          });
          // Step 6: each clock-in's job = approved / kept job -> its shift's
          // job -> main (resolveJob below); explicit null = main job.
          fillSessionJobIds(jobIdByClockInId, wideEvents, approvalJobById);
          // Task 4 rule 2: a restricted admin only has their sites' shifts, so
          // each shift's OT comes from the server (computed from every site).
          // Task 8 (H1): and each shift's worked minutes from that same run.
          const allSitesShiftMinutes = new Map<string, { workedMinutes?: number; overtimeMinutes?: number }>();
          if (serverData) {
            for (const [id, o] of Object.entries(serverData.overtime)) {
              if (typeof o.overtimeMinutes === "number") frozenOvertimeMinutesByClockInId.set(id, o.overtimeMinutes);
              allSitesShiftMinutes.set(id, { workedMinutes: o.workedMinutes, overtimeMinutes: o.overtimeMinutes });
            }
            const employeeOfClockIn = new Map(wideEvents.map((e) => [e.id, e.employeeId]));
            const totals = new Map<string, { workedMinutes: number; overtimeMinutes: number }>();
            for (const [id, o] of Object.entries(serverData.overtime)) {
              const emp = employeeOfClockIn.get(id);
              if (emp && o.dayKey) totals.set(`${emp}__${o.dayKey}`, { workedMinutes: o.dayWorkedMinutes ?? 0, overtimeMinutes: o.dayOvertimeMinutes ?? 0 });
            }
            out.allSitesDayTotals = totals;
          }
          const wideExcluded = computeExcludedEventIds(wideEvents, wideStatus);
          const otShifts = pairReportShifts(
            wideEvents
              .filter((e) => !wideExcluded.has(e.id) && inCompany(e.employeeId))
              .map((e) => ({ id: e.id, employeeId: e.employeeId, type: e.type, ms: e.timestamp.toMillis() }))
          );
          const otEmployees = new Map<string, ReportEmployee>();
          employeeDocs.forEach((d) => {
            const data = d.data() as {
              name?: string;
              jobId?: string | null;
              hourlyRate?: number | null;
              subcontractorId?: string | null;
              subcontractorName?: string | null;
            };
            otEmployees.set(d.id, {
              name: data.name ?? "",
              defaultJobId: data.jobId ?? null,
              customRate: data.hourlyRate ?? null,
              isSubcontractor: !!data.subcontractorId,
              subcontractorName: data.subcontractorName ?? null,
            });
          });
          const rowParams = {
            shifts: otShifts,
            employees: otEmployees,
            jobs: jobsMap,
            jobIdByClockInId,
            autoBreakByClockInId: wideAutoBreak,
            settings: otSettings,
            roundDailyMinutes: settings.exportSettings.roundDailyMinutes,
            startDate,
            endDate,
            frozenOvertimeMinutesByClockInId,
            frozenRatesByClockInId,
            tipCentsByClockInId,
            allSitesShiftMinutes,
          };
          // Task 8 (rule 7 / H1): the direct path computes OT on EVERY
          // site's shifts (full day + week), then shows only the picked
          // sites' shifts - their OT, worked hours and Automatic Break share
          // are exactly the full run's.
          let visibleClockInIds: Set<string> | undefined;
          if (siteFiltered) {
            const siteOfClockIn = new Map(wideEvents.filter((e) => e.type === "in").map((e) => [e.id, e.siteId ?? null]));
            visibleClockInIds = new Set(otShifts.filter((sh) => siteAllowed(siteFiltered, siteOfClockIn.get(sh.id))).map((sh) => sh.id));
            out.allSitesDayTotals = dayTotalsFromRows(buildOvertimeReportRows({ ...rowParams, roundDailyMinutes: 0 }));
          }
          out.overtimeRows = buildOvertimeReportRows({ ...rowParams, visibleClockInIds });
        }

        out.attendanceRecords = (attendanceResult.attendanceRecords);
        out.attendance = (attendanceResult.attendance);
        out.employeesPerDay = (attendanceResult.employeesPerDay);
        out.jobSiteReports = (attendanceResult.jobSiteReports);
      return out;
    },
    // settings as a whole: the Overtime branch reads several of its fields
    // (toggle, thresholds, multiplier, rounding, time zone).
    [companyId, settings, loadServerReportData, access]
  );

  // The latest run asked for (kept even while it waits for the settings or
  // fails) - re-run when a report setting changes.
  type RunRequest = { startDate: string; endDate: string; companyFilter: CompanyFilter; siteFilter: ReportSiteFilter };
  const lastRequest = useRef<RunRequest | null>(null);
  // The dates of the report on screen - the downloads' titles, file names
  // and data follow these, never the live date inputs (Task 8).
  const [runRange, setRunRange] = useState<{ startDate: string; endDate: string } | null>(null);
  // Asked for before the settings loaded: runs as soon as they do.
  const waitingForSettings = useRef(false);
  // Only the newest run may write its results (an older one that finishes
  // later must not overwrite a re-run with the new settings).
  const runSeq = useRef(0);
  const [allSitesDayTotals, setAllSitesDayTotals] = useState<ReportData["allSitesDayTotals"]>(null);

  const runReport = useCallback(
    // Phase 9 (H9 a/a): companyFilter narrows EVERY section and export to
    // one company, by the employee's current company (same as the reports
    // already show). Supervisor site notes (no employee) only show under
    // "All companies". Task 8: siteFilter = the job site picker (null =
    // every option checked, no narrowing).
    async (startDate: string, endDate: string, companyFilter: CompanyFilter = ALL_COMPANIES, siteFilter: ReportSiteFilter = null) => {
      if (!companyId) return;
      lastRequest.current = { startDate, endDate, companyFilter, siteFilter };
      setError("");
      setLoading(true);
      setSummaries(null);
      setOvertimeRows(null);
      setComputedWith(null);
      setRunRange(null);
      const seq = ++runSeq.current;
      if (settingsLoading) {
        waitingForSettings.current = true;
        return;
      }
      try {
        const d = await computeReport(startDate, endDate, companyFilter, siteFilter, serverReads ? "server" : "direct");
        if (seq !== runSeq.current) return;
        setSummaries(d.summaries);
        setHoursByEmployeeDay(d.hoursByEmployeeDay);
        setBreakHoursByEmployeeDay(d.breakHoursByEmployeeDay);
        setTipsByEmployeeDay(d.tipsByEmployeeDay);
        setSessions(d.sessions);
        setAvgHoursPerEmployee(d.avgHoursPerEmployee);
        setHoursPerDay(d.hoursPerDay);
        setJobs(d.jobs);
        setEmployeeJobIdById(d.employeeJobIdById);
        setActiveJobSiteCount(d.activeJobSiteCount);
        setEmployeeRecords(d.employeeRecords);
        setShiftNotes(d.shiftNotes);
        setSiteExits(d.siteExits);
        setApprovedJobIdByEmployeeDay(d.approvedJobIdByEmployeeDay);
        setOvertimeRows(d.overtimeRows ?? null);
        setAttendanceRecords(d.attendanceRecords);
        setAttendance(d.attendance);
        setEmployeesPerDay(d.employeesPerDay);
        setJobSiteReports(d.jobSiteReports);
        setAllSitesDayTotals(d.allSitesDayTotals ?? null);
        setComputedWith(d.computedWith);
        setRunRange({ startDate, endDate });
      } catch (err) {
        if (seq !== runSeq.current) return;
        console.error("Report generation error:", err);
        if (toastIfPermissionDenied(err, { action: "view this report" })) return;
        setError("Couldn't generate the report. Try again.");
      } finally {
        if (seq === runSeq.current) setLoading(false);
      }
    },
    [companyId, computeReport, serverReads, settingsLoading]
  );

  // Settings loaded: run the report that was waiting for them. A report
  // setting changed later (Overtime, Tips, thresholds, rounding, time
  // zone...): run the last report again with the same dates and company,
  // so the screen and the downloads never show numbers from old settings.
  const settingsKey = reportSettingsKey(settings);
  const prevSettingsKey = useRef(settingsKey);
  useEffect(() => {
    if (settingsLoading) return;
    const changed = prevSettingsKey.current !== settingsKey;
    prevSettingsKey.current = settingsKey;
    const request = lastRequest.current;
    if (!request || (!waitingForSettings.current && !changed)) return;
    waitingForSettings.current = false;
    void runReport(request.startDate, request.endDate, request.companyFilter, request.siteFilter);
  }, [settingsLoading, settingsKey, runReport]);

  return {
    loading,
    error,
    summaries,
    attendance,
    hoursPerDay,
    employeesPerDay,
    avgHoursPerEmployee,
    jobSiteReports,
    activeJobSiteCount,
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
    computedWith,
    allSitesDayTotals,
    runRange,
    runReport,
  };
}
