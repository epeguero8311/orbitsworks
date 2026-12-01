"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShifts, ShiftBatchError, type ShiftsApi } from "@/lib/hooks/useShifts";
import { useFitBelow } from "@/lib/hooks/useFitBelow";
import { useScheduleClockData } from "@/lib/hooks/useScheduleClockData";
import {
  addDays,
  formatMinutes,
  formatShiftTime,
  nowInZone,
  scheduledMinutes,
  weekDays,
  weekStartOf,
} from "@/lib/scheduling";
import {
  actionableCount,
  buildWorkSessions,
  hasWarningTag,
  scheduleStatuses,
  shiftSpans,
  visibleIssues,
  weekIssues,
  workedByDay,
  workedItems,
  workedMinutesIn,
  zonedMs,
  type AutoBreakSettings,
  type Issue,
  type WorkedItem,
} from "@/lib/scheduleStatus";
import {
  EMPTY_ROW_FILTERS,
  NOTHING_TO_COPY,
  activeFilterCount,
  clearPanelFilters,
  compareGroups,
  copyConfirmText,
  copyResultText,
  dayShiftCounts,
  groupOf,
  groupRows,
  mainTitle,
  mostCommonTimes,
  otherJobLabel,
  planCopyLastWeek,
  shortName,
  siteFilterOptions,
  visibleEmployees,
  weekRangeLabel,
  type CopyPlan,
  type RowFilters,
} from "@/lib/scheduleWeek";
import { dayColumns, dayForWeek, dayLabel, headerAddDay, mostCommonLength } from "@/lib/scheduleDay";
import { noJobLabel } from "@/lib/jobLabels";
import type { Employee, Job, JobSite, Shift } from "@/lib/types";
import type { ShiftInput } from "@/lib/validators/shift";
import { ConfirmDialog } from "@/components/dashboard/sites/ConfirmDialog";
import { ShiftModal, type ShiftModalSettings } from "./ShiftModal";
import { ScheduleHeader } from "./ScheduleHeader";
import { ScheduleToolbar, type ScheduleViewMode } from "./ScheduleToolbar";
import { ScheduleFiltersPanel } from "./ScheduleFiltersPanel";
import { ScheduleFilterChips, type FilterChip } from "./ScheduleFilterChips";
import { ScheduleNotice } from "./ScheduleNotice";
import { ScheduleSettingsModal } from "./ScheduleSettingsModal";
import { SchedulePdfModal } from "./SchedulePdfModal";
import { IssuesPanel } from "./IssuesPanel";
import { WeekGrid, type ChipInfo, type StatusOf, type WeekGroup, type WorkedInfo } from "./WeekGrid";
import { DayTimeline, type DayCol } from "./DayTimeline";

export type ScheduleViewSettings = ShiftModalSettings & {
  companyName: string | null; // PDF header
  fallbackTimes: { start: number; end: number }; // empty-cell prefill when no history
  graceMin: number; // "Late after" = attendanceRules.gracePeriodMinutes
  noClockInAfterMin: number;
  dayViewOpensAtMin: number;
  autoBreak: AutoBreakSettings; // Export Settings (live) for pending sessions
};

type ModalState = {
  shift: Shift | null;
  prefill?: {
    employeeId?: string;
    siteId?: string;
    day?: string;
    start?: number;
    end?: number;
  };
};

// Scheduling V1 Step 3 + 4: the week view and the Day view. Every
// admin/owner can view; `canEdit` (Scheduling permission) adds Add shift,
// editing and Copy last week (firestore.rules enforce it too). Both views
// share the filters, the one shifts listener, the chips and the modals.
export function ScheduleView({
  employees,
  sites,
  jobs,
  settings,
  canEdit,
  canEditShared,
  siteVisible,
}: {
  employees: Employee[];
  sites: JobSite[];
  jobs: Job[];
  settings: ScheduleViewSettings;
  canEdit: boolean;
  // Settings permission: Late after + Overtime after in the gear.
  canEditShared: boolean;
  // Site-limited admins: status colors only for their sites' shifts.
  siteVisible: (siteId: string | null) => boolean;
}) {
  // Step 5: one shared "now", ticking every minute, so green -> red and
  // "working now" change without a reload (and the Day view's now line).
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const now = useMemo(() => nowInZone(nowMs, settings.timeZone), [nowMs, settings.timeZone]);
  const today = now.day;
  const [view, setView] = useState<ScheduleViewMode>("week");
  const [weekStart, setWeekStart] = useState(() =>
    weekStartOf(nowInZone(Date.now(), settings.timeZone).day, settings.weekStartsOn),
  );
  const [day, setDay] = useState(() => nowInZone(Date.now(), settings.timeZone).day); // Day view's day; its week = weekStart
  const days = useMemo(() => weekDays(weekStart), [weekStart]);
  const weekEnd = days[6];
  // One listener: previous week + shown week (Copy last week counts and
  // most common times come from it, no extra read). In Day view the week
  // follows the shown day, so the day before (overnight "(cont.)") is
  // always loaded too.
  const api = useShifts({ from: addDays(weekStart, -7), to: weekEnd });

  // Clock events + approvals for the same range, one day of margin each
  // side (early clock-ins, overnight shifts, next-day clock-outs).
  const clockRange = useMemo(() => {
    const from = addDays(weekStart, -8);
    const to = addDays(weekEnd, 2);
    return {
      startMs: zonedMs(from, 0, settings.timeZone),
      endMs: zonedMs(to, 0, settings.timeZone),
      startDate: from,
      endDate: addDays(weekEnd, 1),
    };
  }, [weekStart, weekEnd, settings.timeZone]);
  const clock = useScheduleClockData(clockRange);
  const clockReady = !clock.loading;
  // Site-limited admins only get their sites' punches: worked hours = "-".
  const showWorked = clockReady && !clock.limited;

  const goDay = useCallback(
    (d: string) => {
      setDay(d);
      setWeekStart(weekStartOf(d, settings.weekStartsOn));
    },
    [settings.weekStartsOn],
  );
  function changeView(v: ScheduleViewMode) {
    if (v === view) return;
    // Week -> Day: today if it is in the shown week, else its first day.
    // Day -> Week: the week of the shown day (weekStart already is).
    if (v === "day") goDay(dayForWeek(weekStart, today));
    setView(v);
  }
  function openDay(d: string) {
    goDay(d);
    setView("day");
  }

  const [filters, setFilters] = useState<RowFilters>(EMPTY_ROW_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [hideNames, setHideNames] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [kept, setKept] = useState<{ day: string; ids: ReadonlySet<string> }>({ day: "", ids: new Set() });
  const [copyPlan, setCopyPlan] = useState<CopyPlan | null>(null);
  const aboveRef = useRef<HTMLDivElement>(null);
  const gridMaxHeight = useFitBelow(aboveRef, 16); // 16 = space-y-4
  const [notice, setNotice] = useState<{
    text: string;
    tone: "info" | "error";
  } | null>(null);

  const jobById = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);
  const siteById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const jobName = useCallback((id: string) => jobById.get(id)?.name, [jobById]);
  const titleOf = useCallback((e: Employee) => mainTitle(e, jobName), [jobName]);

  const weekShifts = useMemo(
    () => api.shifts.filter((s) => s.day >= weekStart && s.day <= weekEnd),
    [api.shifts, weekStart, weekEnd],
  );

  // ---- Step 5: sessions, statuses, worked hours ----
  const abMinutes = settings.autoBreak.minutes;
  const abMinShift = settings.autoBreak.minShiftHours;
  const sessions = useMemo(
    () =>
      buildWorkSessions(clock.events, clock.approvals, { minutes: abMinutes, minShiftHours: abMinShift }, settings.timeZone, nowMs),
    [clock.events, clock.approvals, abMinutes, abMinShift, settings.timeZone, nowMs],
  );
  const spans = useMemo(() => shiftSpans(api.shifts, settings.timeZone), [api.shifts, settings.timeZone]);
  const status = useMemo(
    () =>
      scheduleStatuses({
        spans,
        sessions,
        nowMs,
        graceMin: settings.graceMin,
        noClockInMin: settings.noClockInAfterMin,
        siteVisible,
      }),
    [spans, sessions, nowMs, settings.graceMin, settings.noClockInAfterMin, siteVisible],
  );
  const statusOf: StatusOf = useCallback(
    (s: Shift) => (clockReady ? status.byShift.get(s.id) : undefined),
    [clockReady, status],
  );
  const worked: WorkedItem[] = useMemo(
    () => (clockReady ? workedItems(status.unmatched, settings.timeZone, nowMs) : []),
    [clockReady, status, settings.timeZone, nowMs],
  );
  const weekWorked = useMemo(() => worked.filter((w) => w.day >= weekStart && w.day <= weekEnd), [worked, weekStart, weekEnd]);
  const workedDay = useMemo(() => workedByDay(sessions), [sessions]);

  // Rows: shifts, plus anyone who worked with no shift this week (answer 4).
  const rows = useMemo(
    () => visibleEmployees(employees, [...weekShifts, ...weekWorked], filters, titleOf),
    [employees, weekShifts, weekWorked, filters, titleOf],
  );
  const rowIds = useMemo(() => new Set(rows.map((e) => e.id)), [rows]);
  const dayCounts = useMemo(
    () => dayShiftCounts(days, weekShifts, rowIds, filters.siteId),
    [days, weekShifts, rowIds, filters.siteId],
  );

  // Day view: whoever just lost a shift on this day keeps their column, so a
  // new one can be added right away.
  const keepIds = useMemo(() => (kept.day === day ? kept.ids : undefined), [kept, day]);

  // Day view columns (from the same loaded shifts).
  const dayCols: DayCol[] = useMemo(
    () =>
      view !== "day"
        ? []
        : dayColumns<Employee, Shift | WorkedItem>(employees, [...api.shifts, ...worked], day, filters, titleOf, keepIds).map((c) => ({
            ...c,
            role: titleOf(c.employee) ?? noJobLabel(c.employee.hourlyRate),
            workedMinutes: showWorked ? workedMinutesIn(workedDay, c.employee.id, [day]) : null,
          })),
    [view, employees, api.shifts, worked, day, filters, titleOf, keepIds, showWorked, workedDay],
  );
  // Everyone scheduled that day at the filtered site, before role/search -
  // tells "no one scheduled" apart from "no one matches these filters".
  const dayBase = useMemo(
    () =>
      view !== "day"
        ? []
        : dayColumns<Employee, Shift | WorkedItem>(
            employees,
            [...api.shifts, ...worked],
            day,
            { ...EMPTY_ROW_FILTERS, siteId: filters.siteId },
            titleOf,
          ).map((c) => c.employee),
    [view, employees, api.shifts, worked, day, filters.siteId, titleOf],
  );

  // Role filter options: groups of everyone who could get a row this week
  // (Day view: a column that day).
  const groupOptions = useMemo(() => {
    const base =
      view === "day"
        ? dayBase
        : visibleEmployees(employees, [...weekShifts, ...weekWorked], { ...EMPTY_ROW_FILTERS, siteId: filters.siteId }, titleOf);
    return [...new Set(base.map((e) => groupOf(titleOf(e))))].sort(compareGroups);
  }, [view, dayBase, employees, weekShifts, weekWorked, filters.siteId, titleOf]);

  // Issues of the shown week for the shown rows (role / search / show only
  // respected); the panel + badge also follow the Job site filter. The
  // warning tag looks at every site.
  const allIssues: Issue[] = useMemo(
    () =>
      weekIssues({
        weekStart,
        employeeIds: rows.map((e) => e.id),
        employee: (id) => empById.get(id) ?? null,
        shifts: api.shifts,
        statuses: clockReady ? status.byShift : new Map(),
        unmatched: clockReady ? status.unmatched : [],
        siteName: (id) => siteById.get(id)?.name ?? "Unknown site",
        weeklyOvertimeHours: settings.weeklyOvertimeHours,
        weekStartsOn: settings.weekStartsOn,
        minRestHours: settings.minRestHours,
        maxDayHours: settings.maxDayHours,
        timeLabel: (ms) => formatMinutes(nowInZone(ms, settings.timeZone).minutes),
        rangeLabel: formatShiftTime,
      }),
    [
      weekStart,
      rows,
      empById,
      api.shifts,
      clockReady,
      status,
      siteById,
      settings.weeklyOvertimeHours,
      settings.weekStartsOn,
      settings.minRestHours,
      settings.maxDayHours,
      settings.timeZone,
    ],
  );
  const issues = useMemo(() => visibleIssues(allIssues, filters.siteId), [allIssues, filters.siteId]);

  function jumpTo(i: Issue) {
    // Answer 4: a day -> Day view on that day; no day (overtime, inactive)
    // -> Week view. Either way only that person.
    setIssuesOpen(false);
    setFilters((f) => ({ ...f, onlyEmployeeId: i.employeeId }));
    if (i.day) openDay(i.day);
    else setView("week");
  }

  const groups: WeekGroup[] = useMemo(() => {
    const byEmp = new Map<string, Shift[]>();
    for (const s of weekShifts) {
      if (!byEmp.has(s.employeeId)) byEmp.set(s.employeeId, []);
      byEmp.get(s.employeeId)!.push(s);
    }
    const workedByEmp = new Map<string, WorkedItem[]>();
    for (const w of weekWorked) {
      if (!workedByEmp.has(w.employeeId)) workedByEmp.set(w.employeeId, []);
      workedByEmp.get(w.employeeId)!.push(w);
    }
    return groupRows(rows, titleOf).map((g) => ({
      name: g.name,
      rows: g.employees.map((e) => {
        const mine = byEmp.get(e.id) ?? [];
        const cells: Record<string, Shift[]> = {};
        for (const s of [...mine].sort((a, b) => a.start - b.start)) (cells[s.day] ??= []).push(s);
        const workedCells: Record<string, WorkedItem[]> = {};
        for (const w of workedByEmp.get(e.id) ?? []) (workedCells[w.day] ??= []).push(w);
        // Answer 4: hours + OT count ALL their shifts, whatever the site filter.
        const minutes = scheduledMinutes(mine);
        return {
          employee: e,
          role: titleOf(e) ?? noJobLabel(e.hourlyRate),
          scheduledHours: minutes / 60,
          workedHours: showWorked ? workedMinutesIn(workedDay, e.id, days) / 60 : null,
          overtime: minutes > settings.weeklyOvertimeHours * 60,
          warning: hasWarningTag(allIssues, e.id),
          cells,
          worked: workedCells,
        };
      }),
    }));
  }, [rows, weekShifts, weekWorked, titleOf, settings.weeklyOvertimeHours, showWorked, workedDay, days, allIssues]);

  const chipInfo = useCallback(
    (s: Shift, e: Employee): ChipInfo => {
      const faded = !!filters.siteId && s.siteId !== filters.siteId;
      return {
        nameLabel: hideNames && view === "week" ? shortName(e.name) : null,
        siteLabel: !filters.siteId || faded ? (siteById.get(s.siteId)?.name ?? "Unknown site") : null,
        jobLabel: otherJobLabel(s, e, jobName),
        faded,
      };
    },
    [filters.siteId, hideNames, view, siteById, jobName],
  );

  const workedInfo: WorkedInfo = useCallback(
    (w: WorkedItem, e: Employee) => {
      const faded = !!filters.siteId && w.siteId !== filters.siteId;
      return {
        nameLabel: hideNames && view === "week" ? shortName(e.name) : null,
        siteLabel: !filters.siteId || faded ? w.session.siteName || siteById.get(w.siteId)?.name || "No job site" : null,
        faded,
      };
    },
    [filters.siteId, hideNames, view, siteById],
  );

  // Edit shift modal line: the matched punch, or why there is none.
  function clockInText(shift: Shift): string {
    if (!clockReady) return "Checking clock-ins...";
    const st = status.byShift.get(shift.id);
    if (!st) return "";
    if (st.kind === "hidden") return "Status not shown (other site).";
    const fmt = (ms: number) => formatMinutes(nowInZone(ms, settings.timeZone).minutes);
    if (st.session) {
      const s = st.session;
      const site = s.siteName || (s.siteId ? siteById.get(s.siteId)?.name : "") || "";
      const late = st.kind === "late" ? ` (${st.lateMin} min late)` : "";
      const tail = s.outMs === null ? " · working now" : ` · clocked out ${fmt(s.outMs)}`;
      return `Clocked in ${fmt(s.inMs)}${site ? ` at ${site}` : ""}${late}${tail}`;
    }
    if (st.kind === "noClockIn") return "No clock-in";
    const span = spans.find((x) => x.id === shift.id);
    return span && nowMs < span.startMs ? "Not started yet" : "No clock-in yet";
  }

  // `at` = a clicked Day view spot (minutes): start there, end = start +
  // their most common shift length (8h if none). Otherwise their most
  // common start/end (week cell) or the fallback times (header button).
  const openAdd = useCallback(
    (employee: Employee | null, onDay?: string, at?: number) => {
      const prefill: NonNullable<ModalState["prefill"]> = {};
      if (filters.siteId) prefill.siteId = filters.siteId;
      if (onDay) prefill.day = onDay;
      if (employee) {
        prefill.employeeId = employee.id;
        const mine = api.shifts.filter((s) => s.employeeId === employee.id);
        if (at !== undefined) {
          prefill.start = at;
          prefill.end = at + mostCommonLength(mine);
        } else {
          const t = mostCommonTimes(mine, settings.fallbackTimes);
          prefill.start = t.start;
          prefill.end = t.end;
        }
      } else {
        prefill.start = settings.fallbackTimes.start;
        prefill.end = settings.fallbackTimes.end;
      }
      setModal({ shift: null, prefill });
    },
    [filters.siteId, api.shifts, settings.fallbackTimes],
  );

  // The modal's writes; a delete in the Day view keeps that person's column.
  const modalApi: ShiftsApi = {
    ...api,
    deleteShifts: async (ids) => {
      const gone = api.shifts.filter((s) => ids.includes(s.id)).map((s) => s.employeeId);
      if (view === "day") setKept((k) => ({ day, ids: new Set([...(k.day === day ? k.ids : []), ...gone]) }));
      await api.deleteShifts(ids);
    },
  };

  function startCopy() {
    const plan = planCopyLastWeek({
      weekStart,
      shifts: api.shifts,
      siteId: filters.siteId,
      today,
      isActiveEmployee: (id) => !!empById.get(id)?.active,
      isActiveSite: (id) => !!siteById.get(id)?.active,
    });
    if (plan.toCopy.length === 0) {
      setNotice({ text: NOTHING_TO_COPY, tone: "info" });
      return;
    }
    setNotice(null);
    setCopyPlan(plan);
  }

  async function runCopy(plan: CopyPlan) {
    try {
      // Copies get no repeatGroupId; shiftInputSchema re-checks every field.
      await api.addShiftInputs(
        plan.toCopy.map((c) => ({
          ...c,
          breakMin: c.breakMin as ShiftInput["breakMin"],
          repeatGroupId: null,
        })),
      );
      setNotice({
        text: copyResultText(plan.toCopy.length, plan.skipped),
        tone: "info",
      });
    } catch (err) {
      // Answer 1: say how many made it before the failing batch. The
      // dialog closes; running Copy again skips what's already there.
      const written = err instanceof ShiftBatchError ? err.written : 0;
      console.error("Copy last week failed:", err);
      setNotice({
        text: `Copied ${written} of ${plan.toCopy.length} shifts, then the copy failed. Run Copy last week again to copy the rest.`,
        tone: "error",
      });
    }
  }

  const selectedName = filters.onlyEmployeeId ? (empById.get(filters.onlyEmployeeId)?.name ?? "this person") : null;
  const chips: FilterChip[] = [
    ...(filters.siteId
      ? [
          {
            key: "site",
            label: `Job site: ${siteById.get(filters.siteId)?.name ?? "Unknown site"}`,
            onRemove: () => setFilters((f) => ({ ...f, siteId: null })),
          },
        ]
      : []),
    ...(filters.group
      ? [
          {
            key: "group",
            label: `Role: ${filters.group}`,
            onRemove: () => setFilters((f) => ({ ...f, group: null })),
          },
        ]
      : []),
    ...(filters.onlyWithShifts && view === "week"
      ? [
          {
            key: "only",
            label: "Only people with shifts",
            onRemove: () => setFilters((f) => ({ ...f, onlyWithShifts: false })),
          },
        ]
      : []),
    ...(selectedName
      ? [
          {
            key: "emp",
            label: `Show only ${selectedName}`,
            onRemove: () => setFilters((f) => ({ ...f, onlyEmployeeId: null })),
          },
        ]
      : []),
  ];
  // "Only people with shifts" has no effect in Day view: its checkbox, chip
  // and count are hidden there, but the setting is kept for Week.
  const filterCount = activeFilterCount(filters, view);
  const shownDay = dayLabel(day);

  return (
    <div className="space-y-4">
      {/* Everything above the grid; the grid gets the rest of the window. */}
      <div ref={aboveRef} className="space-y-4">
        <ScheduleHeader
          issueCount={actionableCount(issues)}
          canEdit={canEdit}
          onIssues={() => setIssuesOpen(true)}
          onAdd={() => openAdd(null, headerAddDay(view, day, weekStart, today))}
        />

        <ScheduleToolbar
          view={view}
          onViewChange={changeView}
          rangeLabel={view === "day" ? shownDay : weekRangeLabel(weekStart, weekEnd)}
          onPrev={() => (view === "day" ? goDay(addDays(day, -1)) : setWeekStart(addDays(weekStart, -7)))}
          onToday={() => (view === "day" ? goDay(today) : setWeekStart(weekStartOf(today, settings.weekStartsOn)))}
          onNext={() => (view === "day" ? goDay(addDays(day, 1)) : setWeekStart(addDays(weekStart, 7)))}
          search={filters.search}
          onSearchChange={(search) => setFilters((f) => ({ ...f, search }))}
          filterCount={filterCount}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((o) => !o)}
          canEdit={canEdit}
          onCopyLastWeek={startCopy}
          onDownloadPdf={() => setPdfOpen(true)}
          onSettings={() => setSettingsOpen(true)}
          graceMin={settings.graceMin}
          noClockInMin={settings.noClockInAfterMin}
        />

        {filtersOpen && (
          <ScheduleFiltersPanel
            sites={siteFilterOptions(sites, filters.siteId)}
            siteId={filters.siteId}
            onSiteChange={(siteId) => setFilters((f) => ({ ...f, siteId }))}
            groups={groupOptions}
            group={filters.group}
            onGroupChange={(group) => setFilters((f) => ({ ...f, group }))}
            onlyWithShifts={filters.onlyWithShifts}
            onOnlyWithShiftsChange={(onlyWithShifts) => setFilters((f) => ({ ...f, onlyWithShifts }))}
            showOnlyWithShifts={view === "week"}
            onClear={() => setFilters((f) => clearPanelFilters(f, view))}
          />
        )}

        <ScheduleFilterChips chips={chips} />

        {notice && <ScheduleNotice text={notice.text} tone={notice.tone} onClose={() => setNotice(null)} />}
        {clock.error && <ScheduleNotice text={`${clock.error} Colors and worked hours may be missing.`} tone="error" onClose={() => {}} />}
      </div>

      {api.loading ? (
        <p className="text-sm text-gray-600">Loading...</p>
      ) : view === "day" ? (
        <DayTimeline
          maxHeight={gridMaxHeight}
          day={day}
          dayText={shownDay}
          now={now}
          openAtMin={settings.dayViewOpensAtMin}
          columns={dayCols}
          emptyText={dayBase.length > 0 ? "No one matches these filters." : ""}
          selectedEmployeeId={filters.onlyEmployeeId}
          onColumnClick={(id) =>
            setFilters((f) => ({
              ...f,
              onlyEmployeeId: f.onlyEmployeeId === id ? null : id,
            }))
          }
          chipInfo={chipInfo}
          statusOf={statusOf}
          workedInfo={workedInfo}
          onBlockClick={canEdit ? (shift) => setModal({ shift }) : null}
          onSpotClick={canEdit ? (employee, minutes) => openAdd(employee, day, minutes) : null}
        />
      ) : (
        <WeekGrid
          maxHeight={gridMaxHeight}
          days={days}
          today={today}
          dayCounts={dayCounts}
          groups={groups}
          rowCount={rows.length}
          hideNames={hideNames}
          onToggleNames={() => setHideNames((h) => !h)}
          selectedEmployeeId={filters.onlyEmployeeId}
          onRowClick={(id) =>
            setFilters((f) => ({
              ...f,
              onlyEmployeeId: f.onlyEmployeeId === id ? null : id,
            }))
          }
          chipInfo={chipInfo}
          statusOf={statusOf}
          workedInfo={workedInfo}
          onChipClick={canEdit ? (shift) => setModal({ shift }) : null}
          onCellClick={canEdit ? (employee, d) => openAdd(employee, d) : null}
          onDayClick={openDay}
        />
      )}

      {modal && (
        <ShiftModal
          shift={modal.shift}
          prefill={modal.prefill}
          employees={employees}
          sites={sites}
          jobs={jobs}
          settings={settings}
          api={modalApi}
          clockInText={modal.shift ? clockInText(modal.shift) : null}
          clockInStatus={modal.shift ? (statusOf(modal.shift)?.kind ?? null) : null}
          onClose={() => setModal(null)}
        />
      )}

      {copyPlan && (
        <ConfirmDialog
          title="Copy last week"
          message={copyConfirmText(copyPlan)}
          confirmLabel="Copy shifts"
          onConfirm={() => runCopy(copyPlan)}
          onClose={() => setCopyPlan(null)}
        />
      )}

      {canEdit && settingsOpen && (
        <ScheduleSettingsModal
          values={{
            lateAfterMin: settings.graceMin,
            overtimeAfterHours: settings.weeklyOvertimeHours,
            noClockInAfterMin: settings.noClockInAfterMin,
            dayViewOpensAtMin: settings.dayViewOpensAtMin,
            minRestHours: settings.minRestHours,
            maxDayHours: settings.maxDayHours,
          }}
          canEditShared={canEditShared}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {pdfOpen && (
        <SchedulePdfModal
          data={{
            weekStart,
            shifts: weekShifts,
            employees,
            sites,
            jobName,
            companyName: settings.companyName,
            timeZone: settings.timeZone,
          }}
          weekLabel={weekRangeLabel(weekStart, weekEnd)}
          loading={api.loading}
          defaultSiteId={filters.siteId}
          defaultEmployeeId={filters.onlyEmployeeId}
          onClose={() => setPdfOpen(false)}
        />
      )}

      {issuesOpen && (
        <IssuesPanel
          weekLabel={weekRangeLabel(weekStart, weekEnd)}
          issues={issues}
          nameOf={(id) => empById.get(id)?.name ?? "Unknown employee"}
          loading={!clockReady}
          onJump={jumpTo}
          onClose={() => setIssuesOpen(false)}
        />
      )}
    </div>
  );
}
