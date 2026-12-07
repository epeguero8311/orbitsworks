"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShifts, ShiftBatchError, type ShiftsApi } from "@/lib/hooks/useShifts";
import { useFitBelow } from "@/lib/hooks/useFitBelow";
import { useScheduleClockData } from "@/lib/hooks/useScheduleClockData";
import {
  addDays,
  formatMinutes,
  weekdayOf,
  nowInZone,
  scheduledMinutes,
  weekDays,
  weekStartOf,
  type ShiftLike,
} from "@/lib/scheduling";
import {
  actionableCount,
  DELETED_STATUS,
  buildWorkSessions,
  deletedText,
  hasWarningTag,
  isDeletedShift,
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
  clearAllFilters,
  clearPanelFilters,
  filtersForView,
  compareGroups,
  copyConfirmText,
  copyResultText,
  dayShiftCounts,
  groupOf,
  groupRows,
  hasItemFilter,
  itemMatches,
  mainTitle,
  mostCommonTimes,
  otherJobLabel,
  planCopyLastWeek,
  shortName,
  siteFilterOptions,
  toggleValue,
  visibleEmployees,
  weekdayLabel,
  weekRangeLabel,
  type CopyPlan,
  type RowFilters,
  type StatusFilterKey,
} from "@/lib/scheduleWeek";
import { dayColumns, dayForWeek, dayLabel, headerAddDay, mostCommonLength } from "@/lib/scheduleDay";
import { noJobLabel } from "@/lib/jobLabels";
import { shiftLastOut } from "@/lib/shiftMatch";
import { formatDurationMin } from "@/lib/durationText";
import type { Employee, Job, JobSite, Shift } from "@/lib/types";
import type { ShiftInput } from "@/lib/validators/shift";
import { ConfirmDialog } from "@/components/dashboard/sites/ConfirmDialog";
import { ShiftModal, type ShiftModalSettings } from "./ShiftModal";
import { useScheduleBusy } from "@/lib/hooks/useScheduleBusy";
import { ScheduleHeader } from "./ScheduleHeader";
import { ScheduleToolbar, type ScheduleViewMode } from "./ScheduleToolbar";
import { ScheduleFiltersPanel } from "./ScheduleFiltersPanel";
import { ScheduleFilterChips, type FilterChip } from "./ScheduleFilterChips";
import { ScheduleNotice } from "./ScheduleNotice";
import { ScheduleSettingsModal } from "./ScheduleSettingsModal";
import { SchedulePdfModal } from "./SchedulePdfModal";
import { IssuesPanel } from "./IssuesPanel";
import { STATUS_FILTER_BY_KEY } from "./statusFilterOptions";
import { WeekGrid, type ChipInfo, type StatusOf, type WeekGroup, type WorkedInfo } from "./WeekGrid";
import { DayTimeline, type DayCol } from "./DayTimeline";

export type ScheduleViewSettings = ShiftModalSettings & {
  companyName: string | null; // PDF header
  fallbackTimes: { start: number; end: number }; // empty-cell prefill when no history
  graceMin: number; // "Late after" = attendanceRules.gracePeriodMinutes
  noClockInAfterMin: number;
  earlyClockOutAfterMin: number; // "Early clock-out after" (Not completed)
  earlyClockInAfterMin: number; // "Early after" (Early clock-in)
  leftLateAfterMin: number; // "Left late after" (Left late)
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
  // Hotfix 12/03 (1B): a site-limited admin's api.shifts = their sites only;
  // the other sites' shifts come as times only, for hours / OT / modal
  // warnings (never drawn, never in Issues / Copy / PDF). Empty otherwise.
  const busyRange = useMemo(() => ({ from: weekStart, to: weekEnd }), [weekStart, weekEnd]);
  const busyApi = useScheduleBusy(busyRange);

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
  // "Working on" counts in Week view only (Day view is one day already);
  // the picked weekdays are kept for when Week view comes back.
  const vf = useMemo(() => filtersForView(filters, view), [filters, view]);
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

  // api.shifts = live shifts only: everything that counts (hours, Issues,
  // statuses, copy, PDF, prefill). Soft-deleted ones are added for display
  // only (striped chips), following the filters like any other shift.
  const weekShifts = useMemo(
    () => api.shifts.filter((s) => s.day >= weekStart && s.day <= weekEnd),
    [api.shifts, weekStart, weekEnd],
  );
  const weekDeleted = useMemo(
    () => api.deletedShifts.filter((s) => s.day >= weekStart && s.day <= weekEnd),
    [api.deletedShifts, weekStart, weekEnd],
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
        earlyOutMin: settings.earlyClockOutAfterMin,
        earlyInMin: settings.earlyClockInAfterMin,
        leftLateMin: settings.leftLateAfterMin,
        siteVisible,
      }),
    [
      spans,
      sessions,
      nowMs,
      settings.graceMin,
      settings.noClockInAfterMin,
      settings.earlyClockOutAfterMin,
      settings.earlyClockInAfterMin,
      settings.leftLateAfterMin,
      siteVisible,
    ],
  );
  const statusOf: StatusOf = useCallback(
    (s: Shift) => (isDeletedShift(s) ? DELETED_STATUS : clockReady ? status.byShift.get(s.id) : undefined),
    [clockReady, status],
  );
  // Status filter key of a grid item (12/02): the shift's status, "worked"
  // for a dashed worked-no-shift item; null = not known / not shown.
  const statusKeyOf = useCallback(
    (item: Shift | WorkedItem): StatusFilterKey | null => {
      if ("worked" in item) return "worked";
      const k = statusOf(item)?.kind;
      return k && k !== "hidden" ? k : null;
    },
    [statusOf],
  );
  const worked: WorkedItem[] = useMemo(
    () => (clockReady ? workedItems(status.unmatched, settings.timeZone, nowMs) : []),
    [clockReady, status, settings.timeZone, nowMs],
  );
  const weekWorked = useMemo(() => worked.filter((w) => w.day >= weekStart && w.day <= weekEnd), [worked, weekStart, weekEnd]);
  const workedDay = useMemo(() => workedByDay(sessions), [sessions]);

  // Rows: shifts, plus anyone who worked with no shift this week (answer 4).
  const rows = useMemo(
    () => visibleEmployees<Employee, Shift | WorkedItem>(employees, [...weekShifts, ...weekDeleted, ...weekWorked], vf, titleOf, statusKeyOf),
    [employees, weekShifts, weekDeleted, weekWorked, vf, titleOf, statusKeyOf],
  );
  const rowIds = useMemo(() => new Set(rows.map((e) => e.id)), [rows]);
  const dayCounts = useMemo(
    () => dayShiftCounts(days, weekShifts, rowIds, vf, statusKeyOf),
    [days, weekShifts, rowIds, vf, statusKeyOf],
  );

  // Day view: whoever just lost a shift on this day keeps their column, so a
  // new one can be added right away.
  const keepIds = useMemo(() => (kept.day === day ? kept.ids : undefined), [kept, day]);

  // Day view columns (from the same loaded shifts).
  const dayCols: DayCol[] = useMemo(
    () =>
      view !== "day"
        ? []
        : dayColumns<Employee, Shift | WorkedItem>(employees, [...api.shifts, ...api.deletedShifts, ...worked], day, vf, titleOf, keepIds, statusKeyOf).map((c) => ({
            ...c,
            role: titleOf(c.employee) ?? noJobLabel(c.employee.hourlyRate),
            workedMinutes: showWorked ? workedMinutesIn(workedDay, c.employee.id, [day]) : null,
          })),
    [view, employees, api.shifts, api.deletedShifts, worked, day, vf, titleOf, keepIds, statusKeyOf, showWorked, workedDay],
  );
  // Everyone scheduled that day at the filtered site, before role/search -
  // tells "no one scheduled" apart from "no one matches these filters".
  const dayBase = useMemo(
    () =>
      view !== "day"
        ? []
        : dayColumns<Employee, Shift | WorkedItem>(
            employees,
            [...api.shifts, ...api.deletedShifts, ...worked],
            day,
            { ...EMPTY_ROW_FILTERS, siteIds: filters.siteIds },
            titleOf,
          ).map((c) => c.employee),
    [view, employees, api.shifts, api.deletedShifts, worked, day, filters.siteIds, titleOf],
  );

  // Role filter options: groups of everyone who could get a row this week
  // (Day view: a column that day).
  const groupOptions = useMemo(() => {
    const base =
      view === "day"
        ? dayBase
        : visibleEmployees(employees, [...weekShifts, ...weekDeleted, ...weekWorked], { ...EMPTY_ROW_FILTERS, siteIds: filters.siteIds }, titleOf);
    // Picked roles stay pickable (so their chip / checkbox never vanishes).
    return [...new Set([...base.map((e) => groupOf(titleOf(e))), ...filters.groups])].sort(compareGroups);
  }, [view, dayBase, employees, weekShifts, weekDeleted, weekWorked, filters.siteIds, filters.groups, titleOf]);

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
        siteName: (id) => siteById.get(id)?.name ?? "Unknown site",
        weeklyOvertimeHours: settings.weeklyOvertimeHours,
        weekStartsOn: settings.weekStartsOn,
        minRestHours: settings.minRestHours,
        maxDayHours: settings.maxDayHours,
      }),
    [
      weekStart,
      rows,
      empById,
      api.shifts,
      siteById,
      settings.weeklyOvertimeHours,
      settings.weekStartsOn,
      settings.minRestHours,
      settings.maxDayHours,
    ],
  );
  const issues = useMemo(() => visibleIssues(allIssues, filters.siteIds), [allIssues, filters.siteIds]);

  function jumpTo(i: Issue) {
    // Answer 4: a day -> Day view on that day; no day (overtime, inactive)
    // -> Week view. Either way only that person.
    setIssuesOpen(false);
    setFilters((f) => ({ ...f, onlyEmployeeIds: [i.employeeId] }));
    if (i.day) openDay(i.day);
    else setView("week");
  }

  const groups: WeekGroup[] = useMemo(() => {
    const byEmp = new Map<string, Shift[]>();
    for (const s of weekShifts) {
      if (!byEmp.has(s.employeeId)) byEmp.set(s.employeeId, []);
      byEmp.get(s.employeeId)!.push(s);
    }
    const deletedByEmp = new Map<string, Shift[]>();
    for (const s of weekDeleted) {
      if (!deletedByEmp.has(s.employeeId)) deletedByEmp.set(s.employeeId, []);
      deletedByEmp.get(s.employeeId)!.push(s);
    }
    const busyByEmp = new Map<string, ShiftLike[]>();
    for (const b of busyApi.busy) {
      if (b.day < weekStart || b.day > weekEnd) continue;
      if (!busyByEmp.has(b.employeeId)) busyByEmp.set(b.employeeId, []);
      busyByEmp.get(b.employeeId)!.push(b);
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
        // Cells show deleted shifts too; hours below count live ones only.
        for (const s of [...mine, ...(deletedByEmp.get(e.id) ?? [])].sort((a, b) => a.start - b.start)) (cells[s.day] ??= []).push(s);
        const workedCells: Record<string, WorkedItem[]> = {};
        for (const w of workedByEmp.get(e.id) ?? []) (workedCells[w.day] ??= []).push(w);
        // Answer 4: hours + OT count ALL their shifts, whatever the site filter
        // (hotfix 12/03: incl. other sites' times for a site-limited admin).
        const minutes = scheduledMinutes([...mine, ...(busyByEmp.get(e.id) ?? [])]);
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
  }, [rows, weekShifts, weekDeleted, weekWorked, titleOf, settings.weeklyOvertimeHours, showWorked, workedDay, days, allIssues, busyApi.busy, weekStart, weekEnd]);

  const chipInfo = useCallback(
    (s: Shift, e: Employee): ChipInfo => {
      // Not matching the Job site / Status filters = faded (still shown).
      const faded = hasItemFilter(vf) && !itemMatches(s, vf, vf.statuses.length ? statusKeyOf(s) : null);
      return {
        nameLabel: hideNames && view === "week" ? shortName(e.name) : null,
        siteLabel: vf.siteIds.length !== 1 || faded ? (siteById.get(s.siteId)?.name ?? "Unknown site") : null,
        jobLabel: otherJobLabel(s, e, jobName),
        faded,
        deletedLabel: isDeletedShift(s) ? deletedText(s, settings.timeZone) : undefined,
      };
    },
    [vf, statusKeyOf, hideNames, view, siteById, jobName, settings.timeZone],
  );

  const workedInfo: WorkedInfo = useCallback(
    (w: WorkedItem, e: Employee) => {
      const faded = hasItemFilter(vf) && !itemMatches(w, vf, "worked");
      return {
        nameLabel: hideNames && view === "week" ? shortName(e.name) : null,
        siteLabel: vf.siteIds.length !== 1 || faded ? w.session.siteName || siteById.get(w.siteId)?.name || "No job site" : null,
        faded,
      };
    },
    [vf, hideNames, view, siteById],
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
      // Early/late (12/06): the same minutes text as the card.
      const inMins = [
        st.earlyInMin !== null ? `Early by ${formatDurationMin(st.earlyInMin)}` : "",
        st.lateMin !== null ? `Late by ${formatDurationMin(st.lateMin)}` : "",
      ].filter(Boolean);
      const outMins = [
        st.earlyOutMin !== null ? `Left early by ${formatDurationMin(st.earlyOutMin)}` : "",
        st.leftLateMin !== null ? `Left late by ${formatDurationMin(st.leftLateMin)}` : "",
      ].filter(Boolean);
      const inPart = inMins.length ? ` (${inMins.join(", ")})` : "";
      const outPart = outMins.length ? ` (${outMins.join(", ")})` : "";
      // The shift's last clock-out (a lunch break is not the end).
      const span = spans.find((x) => x.id === shift.id);
      const last = span ? shiftLastOut(span, sessions) : null;
      const outMs = last && !last.open && last.outMs !== null ? last.outMs : s.outMs;
      const tail = st.working || outMs === null ? " - working now" : ` - clocked out ${fmt(outMs)}${outPart}`;
      return `Clocked in ${fmt(s.inMs)}${site ? ` at ${site}` : ""}${inPart}${tail}`;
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
      if (filters.siteIds.length === 1) prefill.siteId = filters.siteIds[0];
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
    [filters.siteIds, api.shifts, settings.fallbackTimes],
  );

  // Hotfix 12/03 (1B): the modal's warnings also see other sites' times
  // (site-limited admins; siteId OTHER_SITE = "another job site"). Never
  // edited or drawn. Stable (useCallback): the modal's read effect keys on it.
  const { loadEmployeeShifts: loadOwnShifts } = api;
  const { loadEmployeeBusy } = busyApi;
  const loadEmployeeShiftsWithBusy = useCallback(
    async (employeeId: string, fromDay: string, toDay: string): Promise<Shift[]> => {
      const [mine, other] = await Promise.all([loadOwnShifts(employeeId, fromDay, toDay), loadEmployeeBusy(employeeId, fromDay, toDay)]);
      return [...mine, ...(other as Shift[])];
    },
    [loadOwnShifts, loadEmployeeBusy],
  );

  // The modal's writes; a delete in the Day view keeps that person's column.
  const modalApi: ShiftsApi = {
    ...api,
    loadEmployeeShifts: loadEmployeeShiftsWithBusy,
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
      siteIds: filters.siteIds,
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

  // One chip per picked value (12/02 multi-select).
  const chips: FilterChip[] = [
    ...filters.siteIds.map((id) => ({
      key: `site:${id}`,
      label: `Job site: ${siteById.get(id)?.name ?? "Unknown site"}`,
      onRemove: () => setFilters((f) => ({ ...f, siteIds: f.siteIds.filter((x) => x !== id) })),
    })),
    ...filters.groups.map((g) => ({
      key: `group:${g}`,
      label: `Role: ${g}`,
      onRemove: () => setFilters((f) => ({ ...f, groups: f.groups.filter((x) => x !== g) })),
    })),
    ...filters.statuses.map((k) => ({
      key: `status:${k}`,
      label: STATUS_FILTER_BY_KEY.get(k)?.label ?? k,
      swatch: STATUS_FILTER_BY_KEY.get(k)?.swatch,
      onRemove: () => setFilters((f) => ({ ...f, statuses: f.statuses.filter((x) => x !== k) })),
    })),
    // Working on: week order, Week view only.
    ...(view === "week"
      ? days
          .map((d) => weekdayOf(d))
          .filter((w) => filters.weekdays.includes(w))
          .map((w) => ({
            key: `day:${w}`,
            label: weekdayLabel(w),
            onRemove: () => setFilters((f) => ({ ...f, weekdays: f.weekdays.filter((x) => x !== w) })),
          }))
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
    ...filters.onlyEmployeeIds.map((id) => ({
      key: `emp:${id}`,
      label: `Show only ${empById.get(id)?.name ?? "this person"}`,
      onRemove: () => setFilters((f) => ({ ...f, onlyEmployeeIds: f.onlyEmployeeIds.filter((x) => x !== id) })),
    })),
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
          earlyOutMin={settings.earlyClockOutAfterMin}
          earlyInMin={settings.earlyClockInAfterMin}
          leftLateMin={settings.leftLateAfterMin}
        />

        {filtersOpen && (
          <ScheduleFiltersPanel
            sites={siteFilterOptions(sites, filters.siteIds)}
            siteIds={filters.siteIds}
            onSitesChange={(siteIds) => setFilters((f) => ({ ...f, siteIds }))}
            groups={groupOptions}
            selectedGroups={filters.groups}
            onGroupsChange={(groups) => setFilters((f) => ({ ...f, groups }))}
            statuses={filters.statuses}
            onStatusesChange={(statuses) => setFilters((f) => ({ ...f, statuses }))}
            weekdayOptions={days.map((d) => ({ weekday: weekdayOf(d), label: weekdayLabel(weekdayOf(d)) }))}
            weekdays={filters.weekdays}
            onWeekdaysChange={(weekdays) => setFilters((f) => ({ ...f, weekdays }))}
            onlyWithShifts={filters.onlyWithShifts}
            onOnlyWithShiftsChange={(onlyWithShifts) => setFilters((f) => ({ ...f, onlyWithShifts }))}
            showOnlyWithShifts={view === "week"}
            onClear={() => setFilters((f) => clearPanelFilters(f, view))}
          />
        )}

        <ScheduleFilterChips chips={chips} onClearAll={() => setFilters((f) => clearAllFilters(f, view))} />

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
          selectedEmployeeIds={filters.onlyEmployeeIds}
          onColumnClick={(id) =>
            setFilters((f) => ({
              ...f,
              onlyEmployeeIds: toggleValue(f.onlyEmployeeIds, id),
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
          selectedEmployeeIds={filters.onlyEmployeeIds}
          onRowClick={(id) =>
            setFilters((f) => ({
              ...f,
              onlyEmployeeIds: toggleValue(f.onlyEmployeeIds, id),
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
            earlyClockOutAfterMin: settings.earlyClockOutAfterMin,
            earlyClockInAfterMin: settings.earlyClockInAfterMin,
            leftLateAfterMin: settings.leftLateAfterMin,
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
          defaultSiteId={filters.siteIds.length === 1 ? filters.siteIds[0] : null}
          defaultEmployeeId={filters.onlyEmployeeIds.length === 1 ? filters.onlyEmployeeIds[0] : null}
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
