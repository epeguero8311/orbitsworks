"use client";

import { useEffect, useMemo, useState } from "react";
import {
  collection,
  onSnapshot,
  query,
  Timestamp,
  where,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { setShiftTipSchema } from "@/lib/validators/shiftTip";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/lib/AuthContext";
import { useEmployees } from "@/lib/hooks/useEmployees";
import { useCompanySettings, overtimeSettingsFrom } from "@/lib/hooks/useCompanySettings";
import { overtimeWeekKey } from "@/lib/overtime";
import { computeApprovalsOvertime, type ApprovalOvertimeInfo } from "@/lib/approvalsOvertime";
import { useSites } from "@/lib/hooks/useSites";
import { localDateKey, dateKey, startOfWeek } from "@/lib/reportUtils";
import { applyAutoBreak } from "@/lib/autoBreak";
import { breakNoClockInWarnings, evaluateSessionWarnings, type SessionWarning } from "@/lib/sessionWarnings";
import { useSiteExitsByClockIn } from "@/lib/hooks/useSiteExitsByClockIn";
import { useShiftCommentsByClockIn } from "@/lib/hooks/useShiftCommentsByClockIn";
import { clockInIds } from "@/lib/shiftComments";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import { fetchShiftData, SERVER_REFRESH_MS, type ServerShiftOvertime, pollWhileVisible } from "@/lib/shiftData";
import { sessionComments, type EventComment } from "@/lib/clockEventComments";
import { pickedSessionJobId } from "@/lib/sessionJob";
import type { ApprovalStatus, ClockEvent, Flag, ShiftNote, SiteExit, TimesheetApproval } from "@/lib/types";
import { BulkPartialError, chunkIds, realFailures, type BulkFailure } from "@/lib/bulkResult";

// Audit 12/02: setApprovalStatusBulk takes 250 rows per call.
const APPROVALS_PER_CALL = 250;

export type ApprovalRow = {
  key: string;
  employeeId: string;
  employeeName: string;
  companyName: string;
  isSubcontractor: boolean;
  date: string;
  siteName: string;
  siteId: string | null;
  hours: number | null;
  breakHours: number | null;
  // Overtime ON only (null when OFF): the shift's OT (frozen on approved
  // shifts that have it) and Regular = worked - OT, from the same OT run as
  // breakHours above, so Regular + Overtime = Worked. Approve Hours
  // Columns (Task 2) Regular Hours / Overtime.
  regularHours: number | null;
  overtimeHours: number | null;
  status: ApprovalStatus;
  // Declined (12/08): the reason and who declined it (kept after a restore).
  declineReason: string | null;
  declinedByName: string | null;
  eventId: string;
  clockInEvent: ClockEvent;
  clockOutEvent: ClockEvent;
  sessionEventIds: string[];
  isClockedInNow: boolean;
  flags: Flag[];
  jobId: string | null;
  // The employee's currently assigned job, used as the Job dropdown's
  // "(Default)" label - not necessarily what jobId above was saved with,
  // since the employee's assignment can change after a day was approved.
  defaultJobId: string | null;
  // The employee's own hourly rate when they have no job: the Job
  // dropdown then reads Customized, else Not specified (lib/jobLabels.ts).
  defaultCustomRate: number | null;
  // Every Settings > Alerts warning type that fired on this session,
  // already carrying its evidence (see lib/sessionWarnings.ts) - replaces
  // the old hasGeofenceWarning/hasSiteMismatchWarning/hasNoSiteDetectedWarning
  // booleans, which only covered 3 of the ~13 warning types this now does.
  warnings: SessionWarning[];
  // Phase 9 (H6 a): the employee's comments on this shift (a comment icon
  // on the row + a card in the warnings window - not a warning) and every
  // job site stretch, gray ones too (red ones are also a leftSite warning).
  comments: ShiftNote[];
  siteExits: SiteExit[];
  // The employee's camera-screen comments on this session's clock-in and
  // clock-out (each one tied to its own event - see lib/clockEventComments.ts).
  // Shown with the shift comments above: same icon, same card.
  punchComments: EventComment[];
  // Session review: every event of this session (in, breaks, out) and the
  // employee's events across the fetched range (the "Adjust time" order
  // check needs the neighbours either side of the session).
  sessionEvents: ClockEvent[];
  employeeEvents: ClockEvent[];
  // Tips (Task 3): the shift's tip in whole cents (0 = none) and who last
  // changed it, from the approval doc (live). Shown only while Tips is ON.
  tipCents: number;
  tipUpdatedByName: string | null;
  // Approval trail fallback (Nov 29): the current approver, for sessions
  // approved before statusEdits existed.
  approvedByName: string | null;
  approvedAtMs: number | null;
  tipUpdatedAt: Date | null;
  // Punch capture fix (12/06): a break with no clock-in before it (e.g.
  // the clock-in is still on the phone, or was never recorded). Shown so
  // it isn't lost; it can't be approved (there is no clock-in to hold the
  // approval) - add the missing clock-in in Time Tracking. hours null.
  missingClockIn?: boolean;
};

type EventWithId = Omit<ClockEvent, "id"> & { id: string };

export type ManualTimestampParams = {
  employeeId: string;
  date: string;
  clockInTime: string;
  clockOutTime: string;
  breakStartTime?: string | null;
  breakEndTime?: string | null;
  siteId: string | null;
  // Omit entirely to use the employee's current company. null = force
  // main company. string = a specific subcontractor id.
  subcontractorId?: string | null;
  reason: string;
};

export function useTimesheetApprovals(startDate: string, endDate: string = startDate) {
  const { userData } = useAuth();
  const { employees } = useEmployees();
  const { settings, isPro } = useCompanySettings();
  const overtimeEnabled = settings.overtimeEnabled;
  const overtimeWeekStartsOn = settings.overtimeWeekStartsOn;
  const { sites } = useSites();
  const [events, setEvents] = useState<EventWithId[]>([]);
  const [approvals, setApprovals] = useState<Map<string, TimesheetApproval>>(new Map());
  // Task 4 (D2/D3): an Admin limited to some sites loads from the server
  // (their sites' shifts only) and gets each shift's OT + FULL day totals
  // from it; refreshes every 30 s and after each action instead of live.
  const { serverReads } = useAdminAccess();
  const [serverOvertime, setServerOvertime] = useState<Record<string, ServerShiftOvertime>>({});
  const [refreshTick, setRefreshTick] = useState(0);
  // The range whose events have loaded (or failed); loading = not this
  // range yet. Set only in the listener callbacks (no setState in the
  // effect body).
  const [loadedKey, setLoadedKey] = useState("");
  const rangeKey = `${userData?.companyId ?? ""}|${startDate}|${endDate}`;
  const loading = loadedKey !== rangeKey;
  const [error, setError] = useState("");
  // Phase 8: "left the job site" stretches of the loaded shifts (red
  // Timesheet Approvals warning).
  const shiftIds = useMemo(() => clockInIds(events), [events]);
  const { exitsByClockIn } = useSiteExitsByClockIn(userData?.companyId, shiftIds);
  const { commentsByClockIn } = useShiftCommentsByClockIn(userData?.companyId, shiftIds);

  useEffect(() => {
    if (!userData?.companyId) return;
    const key = `${userData.companyId}|${startDate}|${endDate}`;

    // Widened to the full calendar week(s) spanning startDate..endDate -
    // the overtime check below needs each employee's whole week of
    // sessions to know whether a given one pushed them over
    // weeklyOvertimeThreshold, even in Day mode where the display range is
    // a single day. visibleRows (below) still filters back down to
    // exactly startDate..endDate, same as before this widening.
    let fetchStartKey = dateKey(startOfWeek(new Date(`${startDate}T00:00:00`)));
    // Overtime (Task 1) ON: the week follows "Week starts on", which can
    // begin before the Monday above - load from there (one day of margin).
    if (overtimeEnabled) {
      const otStart = new Date(`${overtimeWeekKey(startDate, overtimeWeekStartsOn)}T00:00:00`);
      otStart.setDate(otStart.getDate() - 1);
      const otStartKey = dateKey(otStart);
      if (otStartKey < fetchStartKey) fetchStartKey = otStartKey;
    }
    const fetchEndWeekStart = startOfWeek(new Date(`${endDate}T00:00:00`));
    const fetchEndDate = new Date(fetchEndWeekStart);
    fetchEndDate.setDate(fetchEndDate.getDate() + 6);
    const fetchEndKey = dateKey(fetchEndDate);

    const start = new Date(`${fetchStartKey}T00:00:00`);
    // A session that clocks in on the last fetched day can clock out
    // after midnight, into the next calendar day. The query has to
    // range-filter on the raw `timestamp` field (never adjustedTimestamp -
    // an admin correction must never move a session in or out of the
    // fetched window), so it fetches one extra day past fetchEndKey to
    // make sure that clock-out event is pulled in too. Sessions are
    // bucketed by their clock-in day below, so this buffer day's own
    // sessions get filtered back out of the final rows - it only exists to
    // complete sessions that started inside the fetched window.
    const end = new Date(`${fetchEndKey}T23:59:59`);
    end.setDate(end.getDate() + 1);

    const approvalsStartKey = overtimeEnabled && fetchStartKey < startDate ? fetchStartKey : startDate;
    if (serverReads) {
      let cancelled = false;
      const load = () =>
        fetchShiftData({
          purpose: "shifts",
          startMs: start.getTime(),
          endMs: end.getTime(),
          startDate: approvalsStartKey,
          endDate,
          weekFromMs: start.getTime(),
          want: { clockEvents: true, approvals: true, overtime: true },
        })
          .then((res) => {
            if (cancelled) return;
            setEvents(res.clockEvents.map((d) => ({ id: d.id, ...(d.data() as Omit<ClockEvent, "id">) })));
            setApprovals(new Map(res.approvals.map((d) => [d.id, { id: d.id, ...(d.data() as Omit<TimesheetApproval, "id">) }])));
            setServerOvertime(res.overtime);
            setError("");
            setLoadedKey(key);
          })
          .catch((err) => {
            if (cancelled) return;
            console.error("Timesheet approvals server load error:", err);
            setError("Couldn't load clock events for this range.");
            setLoadedKey(key);
          });
      const stopPolling = pollWhileVisible(load, SERVER_REFRESH_MS);
      return () => {
        cancelled = true;
        stopPolling();
      };
    }

    const eventsRef = collection(db, "companies", userData.companyId, "clockEvents");
    const eventsQuery = query(
      eventsRef,
      where("timestamp", ">=", Timestamp.fromDate(start)),
      where("timestamp", "<=", Timestamp.fromDate(end))
    );

    const unsubEvents = onSnapshot(
      eventsQuery,
      (snapshot) => {
        setEvents(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ClockEvent, "id">),
          }))
        );
        setLoadedKey(key);
      },
      (err) => {
        console.error("Timesheet approvals events listener error:", err);
        setError("Couldn't load clock events for this range.");
        setLoadedKey(key);
      }
    );

    const approvalsRef = collection(db, "companies", userData.companyId, "timesheetApprovals");
    // Overtime ON also needs the approvals of the week's earlier days
    // (their frozen Automatic Break / OT). OFF: exactly the range, as before.
    const approvalsQuery = query(
      approvalsRef,
      where("date", ">=", approvalsStartKey),
      where("date", "<=", endDate)
    );

    const unsubApprovals = onSnapshot(
      approvalsQuery,
      (snapshot) => {
        const map = new Map<string, TimesheetApproval>();
        snapshot.docs.forEach((d) => {
          map.set(d.id, { id: d.id, ...(d.data() as Omit<TimesheetApproval, "id">) });
        });
        setApprovals(map);
      },
      (err) => {
        console.error("Timesheet approvals listener error:", err);
      }
    );

    return () => {
      unsubEvents();
      unsubApprovals();
    };
  }, [userData?.companyId, startDate, endDate, overtimeEnabled, overtimeWeekStartsOn, serverReads, refreshTick]);

  const rows = useMemo<ApprovalRow[]>(() => {
    const mainCompanyName = settings?.name || "Main company";
    const activeEmployeesById = new Map(employees.filter((e) => e.active).map((e) => [e.id, e]));
    const siteNameById = new Map(sites.map((s) => [s.id, s.name]));

    const byEmployee = new Map<string, EventWithId[]>();
    for (const ev of events) {
      const list = byEmployee.get(ev.employeeId) ?? [];
      list.push(ev);
      byEmployee.set(ev.employeeId, list);
    }
    byEmployee.forEach((list) =>
      list.sort((a, b) => {
        const at = (a.adjustedTimestamp ?? a.timestamp)?.toMillis() ?? 0;
        const bt = (b.adjustedTimestamp ?? b.timestamp)?.toMillis() ?? 0;
        return at - bt;
      })
    );

    // Overtime (Task 1) step 8: per-shift OT info, only with Overtime ON.
    const otSettings = settings.overtimeEnabled ? overtimeSettingsFrom(settings) : null;
    const otInfoById = new Map<string, ApprovalOvertimeInfo>();
    if (otSettings) {
      byEmployee.forEach((list) => {
        const evs = list
          .map((e) => ({ id: e.id, employeeId: e.employeeId, type: e.type, ms: (e.adjustedTimestamp ?? e.timestamp)?.toMillis() ?? 0 }))
          .filter((e) => e.ms > 0);
        computeApprovalsOvertime(evs, approvals, otSettings).forEach((info, id) => otInfoById.set(id, info));
      });
      // Task 4 rule 2: a restricted admin only has their sites' shifts, so
      // each shift's OT, its day's worked total and the re-approve "OT
      // changed" check come from the server (computed from every site).
      if (serverReads) {
        otInfoById.forEach((info, id) => {
          const server = serverOvertime[id];
          if (!server) return;
          if (typeof server.overtimeMinutes === "number") info.overtimeMs = server.overtimeMinutes * 60 * 1000;
          if (typeof server.dayWorkedMinutes === "number") info.dayWorkedMs = server.dayWorkedMinutes * 60 * 1000;
          info.overtimeChanged = server.overtimeChanged;
        });
      }
    }

    const allRows: ApprovalRow[] = [];
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const rangeIncludesToday = startDate <= todayKey && todayKey <= endDate;

    byEmployee.forEach((empEvents, employeeId) => {
      const employee = activeEmployeesById.get(employeeId);
      if (!employee) return;

      const isClockedInNow =
        rangeIncludesToday &&
        empEvents.length > 0 &&
        empEvents[empEvents.length - 1].type !== "out";
      const companyName = employee.subcontractorId
        ? employee.subcontractorName || "Subcontractor"
        : mainCompanyName;
      const isSubcontractor = !!employee.subcontractorId;
      const assignedSiteNames = (employee.assignedSiteIds ?? [])
        .map((id) => siteNameById.get(id))
        .filter((name): name is string => !!name);

      let pendingIn: EventWithId | null = null;
      let breakMs = 0;
      let openBreakStart: EventWithId | null = null;
      let sessionIds: string[] = [];
      // Cumulative NET worked hours (breaks excluded) for this employee
      // across the fetched week, through and including each session in
      // turn - feeds the overtime check the same way
      // functions/src/alerts.ts's weekly sweep does (accumulateWorkedMs).
      // The widened fetch query above guarantees `empEvents` always spans
      // one full calendar week, in both Day and Week mode.
      let cumulativeWeekHours = 0;
      // Punch capture fix: breaks with no clock-in before them get their
      // own (not approvable) row instead of being dropped.
      let orphanStart: EventWithId | null = null;
      const pushOrphanBreak = (start: EventWithId | null, end: EventWithId | null) => {
        const first = (start ?? end)!;
        const firstTs = (first.adjustedTimestamp ?? first.timestamp)!.toDate();
        const clockInEvent: ClockEvent = { ...first };
        const clockOutEvent: ClockEvent = { ...(end ?? first) };
        const sessionEvents: ClockEvent[] = [start, end].filter((e): e is EventWithId => !!e);
        allRows.push({
          key: `orphanBreak-${first.id}`,
          employeeId: employee.id,
          employeeName: employee.name,
          companyName,
          isSubcontractor,
          date: localDateKey(firstTs),
          siteName: first.siteName || "Not specified",
          siteId: first.siteId ?? null,
          hours: null,
          breakHours: null,
          regularHours: null,
          overtimeHours: null,
          status: "pending",
          declineReason: null,
          declinedByName: null,
          eventId: first.id,
          clockInEvent,
          clockOutEvent,
          sessionEventIds: sessionEvents.map((e) => e.id),
          isClockedInNow: false,
          flags: [],
          warnings: breakNoClockInWarnings(sessionEvents),
          sessionEvents,
          employeeEvents: empEvents,
          comments: [],
          siteExits: [],
          punchComments: [],
          jobId: null,
          defaultJobId: employee.jobId ?? null,
          defaultCustomRate: employee.jobId ? null : employee.hourlyRate ?? null,
          tipCents: 0,
          tipUpdatedByName: null,
          approvedByName: null,
          approvedAtMs: null,
          tipUpdatedAt: null,
          missingClockIn: true,
        });
      };

      for (const ev of empEvents) {
        const ts = (ev.adjustedTimestamp ?? ev.timestamp)?.toDate();
        if (!ts) continue;

        if (!pendingIn && (ev.type === "breakStart" || ev.type === "breakEnd")) {
          if (ev.type === "breakStart") {
            if (orphanStart) pushOrphanBreak(orphanStart, null);
            orphanStart = ev;
          } else {
            pushOrphanBreak(orphanStart, ev);
            orphanStart = null;
          }
          continue;
        }
        if (orphanStart) {
          pushOrphanBreak(orphanStart, null);
          orphanStart = null;
        }

        if (ev.type === "in") {
          pendingIn = ev;
          breakMs = 0;
          openBreakStart = null;
          sessionIds = [ev.id];
        } else if (ev.type === "breakStart") {
          if (pendingIn && !openBreakStart) {
            openBreakStart = ev;
            sessionIds.push(ev.id);
          }
        } else if (ev.type === "breakEnd") {
          if (openBreakStart) {
            const openTs = (openBreakStart.adjustedTimestamp ?? openBreakStart.timestamp)!.toDate();
            const ms = ts.getTime() - openTs.getTime();
            if (ms > 0) breakMs += ms;
            openBreakStart = null;
            sessionIds.push(ev.id);
          }
        } else if (ev.type === "out" && pendingIn) {
          const inTs = (pendingIn.adjustedTimestamp ?? pendingIn.timestamp)!.toDate();
          const durationMs = ts.getTime() - inTs.getTime();
          sessionIds.push(ev.id);

          if (durationMs > 0) {
            const approval = approvals.get(pendingIn.id);
            // Already-approved sessions use the Auto Break settings
            // snapshotted on the approval doc at the moment they were
            // approved, so a later change to Export Settings can never
            // move an already-approved session's hours. Pending sessions
            // preview against the company's current live settings.
            const autoBreakMinutes =
              approval?.status === "approved"
                ? approval.autoBreakMinutesApplied ?? 0
                : settings.exportSettings.automaticBreakMinutes;
            const minShiftHours =
              approval?.status === "approved"
                ? approval.autoBreakMinShiftHoursApplied ?? 0
                : settings.exportSettings.minimumShiftHours;
            const { breakMs: effectiveBreakMs } = applyAutoBreak(
              durationMs,
              breakMs,
              true,
              autoBreakMinutes,
              minShiftHours
            );
            // Warnings/overtime below are computed against the same
            // effective (post-Auto-Break) hours as the row itself and
            // Reports/Excel - never the raw pre-deduction duration, or a
            // session that trips maxHours/overtime here could disagree
            // with what actually got approved/exported.
            const hours = durationMs / (1000 * 60 * 60);
            // Overtime ON: Automatic Break once per day (decision 4).
            const otInfo = otInfoById.get(pendingIn.id);
            const breakHours = (otInfo ? otInfo.breakMs : effectiveBreakMs) / (1000 * 60 * 60);
            // Declined (12/08): out of the week's running total.
            if (approval?.status !== "declined") cumulativeWeekHours += hours - breakHours;
            const overtimeHours = otInfo ? otInfo.overtimeMs / (1000 * 60 * 60) : null;
            const regularHours = overtimeHours === null ? null : Math.max(0, hours - breakHours - overtimeHours);
            const overrideEventId = approval?.flags?.find(
              (f) => f.type === "SUPERVISOR_OVERRIDE"
            )?.overrideEventId;

            const clockInEvent: ClockEvent = { ...pendingIn };
            const clockOutEvent: ClockEvent = { ...ev };
            const sessionEvents = empEvents.filter((e) => sessionIds.includes(e.id));

            allRows.push({
              key: pendingIn.id,
              employeeId: employee.id,
              employeeName: employee.name,
              companyName,
              isSubcontractor,
              date: approval?.date ?? localDateKey(inTs),
              siteName: pendingIn.siteName || "Not specified",
              siteId: pendingIn.siteId ?? null,
              hours,
              breakHours,
              regularHours,
              overtimeHours,
              status: approval?.status ?? "pending",
              declineReason: approval?.declineReason ?? null,
              declinedByName: approval?.declinedByName ?? null,
              eventId: pendingIn.id,
              clockInEvent,
              clockOutEvent,
              sessionEventIds: sessionIds,
              isClockedInNow,
              flags: approval?.flags ?? [],
              warnings: evaluateSessionWarnings({
                clockInEvent,
                clockOutEvent,
                hours,
                breakHours,
                realBreakHours: breakMs / (1000 * 60 * 60),
                // Task 4: a restricted admin's weekly hours come from the
                // server (all sites), not just the shifts they can see.
                weekHoursThroughSession:
                  serverReads && serverOvertime[pendingIn.id]
                    ? serverOvertime[pendingIn.id].weekWorkedMinutesThrough / 60
                    : cumulativeWeekHours,
                assignedSiteNames,
                overrideEventId,
                alerts: settings.alerts,
                businessHours: settings.businessHours,
                gracePeriodMinutes: settings.attendanceRules.gracePeriodMinutes,
                weeklyOvertimeThreshold: settings.weeklyOvertimeThreshold,
                faceVerification: settings.faceVerification,
                isPro,
                siteExits: exitsByClockIn.get(pendingIn.id) ?? [],
                sessionEvents,
                siteNameOf: (id) => siteNameById.get(id),
                earlyClockOutAfterMin: settings.schedulingSettings.earlyClockOutAfterMin,
                earlyClockInAfterMin: settings.schedulingSettings.earlyClockInAfterMin,
                leftLateAfterMin: settings.schedulingSettings.leftLateAfterMin,
                ...(otInfo
                  ? {
                      overtimeOn: {
                        dayWorkedHours: otInfo.dayWorkedMs / (1000 * 60 * 60),
                        shiftOvertimeHours: otInfo.overtimeMs / (1000 * 60 * 60),
                        changed: otInfo.overtimeChanged
                          ? {
                              frozenHours: otInfo.overtimeChanged.frozenMinutes / 60,
                              liveHours: otInfo.overtimeChanged.liveMinutes / 60,
                            }
                          : null,
                      },
                    }
                  : {}),
              }),
              sessionEvents,
              employeeEvents: empEvents,
              comments: commentsByClockIn.get(pendingIn.id) ?? [],
              siteExits: exitsByClockIn.get(pendingIn.id) ?? [],
              punchComments: sessionComments(clockInEvent, clockOutEvent),
              // Step 6: approved / kept job -> the matched shift's job; null
              // = the blank (main job) option. Approving sends it as picked.
              jobId: pickedSessionJobId(approval, pendingIn.scheduledJobId),
              defaultJobId: employee.jobId ?? null,
              defaultCustomRate: employee.jobId ? null : employee.hourlyRate ?? null,
              tipCents: typeof approval?.tipCents === "number" ? approval.tipCents : 0,
              tipUpdatedByName: approval?.tipUpdatedByName ?? null,
              approvedByName: approval?.approvedByName ?? null,
              approvedAtMs: approval?.approvedAt?.toMillis?.() ?? null,
              tipUpdatedAt: approval?.tipUpdatedAt?.toDate?.() ?? null,
            });
          }
          pendingIn = null;
          breakMs = 0;
          openBreakStart = null;
          sessionIds = [];
        }
      }
      if (orphanStart) pushOrphanBreak(orphanStart, null);
    });

    // The events query above fetches one buffer day past endDate so an
    // overnight session's clock-out is available for pairing. A session
    // belongs to the day it clocked in, not out, so drop any session
    // paired from that buffer day here - this is the single place both
    // Day and Week mode go through, so they can never disagree on which
    // day a session belongs to.
    const visibleRows = allRows.filter((r) => r.date >= startDate && r.date <= endDate);

    visibleRows.sort((a, b) =>
      a.date === b.date ? a.employeeName.localeCompare(b.employeeName) : a.date.localeCompare(b.date)
    );
    return visibleRows;
  }, [
    employees,
    events,
    approvals,
    sites,
    startDate,
    endDate,
    // settings as a whole (Overtime, Task 1: the OT branch reads several
    // of its fields, on top of the alerts/break/business-hours ones).
    settings,
    isPro,
    exitsByClockIn,
    commentsByClockIn,
    serverReads,
    serverOvertime,
  ]);

  const pendingCount = useMemo(
    () => rows.filter((r) => r.status === "pending").length,
    [rows]
  );

  // Server-loaded (restricted admin): reload right after our own writes.
  const afterWrite = () => {
    if (serverReads) setRefreshTick((t) => t + 1);
  };

  const addManualTimestamp = async (params: ManualTimestampParams) => {
    const fn = httpsCallable(functions, "addManualTimestamp");
    await fn(params);
    afterWrite();
  };

  // Declined (12/08): extra.reason to decline, extra.note on a restore.
  const setApprovalStatus = async (
    eventId: string,
    status: ApprovalStatus,
    jobId?: string | null,
    extra?: { reason?: string; note?: string }
  ) => {
    const fn = httpsCallable(functions, "setApprovalStatus");
    await fn({ eventId, status, jobId, ...extra });
    afterWrite();
  };

  const setApprovalStatusBulk = async (
    eventIds: string[],
    status: "pending" | "approved",
    jobIdByEventId?: Record<string, string | null>
  ) => {
    const fn = httpsCallable(functions, "setApprovalStatusBulk");
    // Audit 12/02: the server takes 250 rows per call; bigger selections go
    // in parts, one after another. Rows that failed are reported together.
    const failed: BulkFailure[] = [];
    try {
      for (const part of chunkIds(eventIds, APPROVALS_PER_CALL)) {
        const partJobs = jobIdByEventId ? Object.fromEntries(part.filter((id) => id in jobIdByEventId).map((id) => [id, jobIdByEventId[id]])) : undefined;
        const res = await fn({ eventIds: part, status, jobIdByEventId: partJobs });
        failed.push(...realFailures(res.data));
      }
    } finally {
      afterWrite();
    }
    if (failed.length > 0) throw new BulkPartialError(failed);
  };

  const deleteTimesheetSession = async (approvalId: string, eventIds: string[]) => {
    const fn = httpsCallable(functions, "deleteTimesheetSession");
    await fn({ approvalId, eventIds });
    afterWrite();
  };

  // Tips (Task 3): saves one shift's tip (whole cents) + a history entry.
  // Never changes the approval (functions/src/shiftTips.ts).
  const setShiftTip = async (eventId: string, amountCents: number) => {
    const parsed = setShiftTipSchema.parse({ eventId, amountCents });
    const fn = httpsCallable(functions, "setShiftTip");
    await fn(parsed);
    afterWrite();
  };

  const assignSessionSite = async (approvalId: string, eventIds: string[], siteId: string) => {
    const fn = httpsCallable(functions, "assignSessionSite");
    await fn({ approvalId, eventIds, siteId });
    afterWrite();
  };

  return {
    rows,
    pendingCount,
    loading,
    error,
    addManualTimestamp,
    setApprovalStatus,
    setApprovalStatusBulk,
    deleteTimesheetSession,
    assignSessionSite,
    setShiftTip,
  };
}