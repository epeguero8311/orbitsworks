"use client";

import { useMemo, useState } from "react";
import { useTimesheetApprovals } from "@/lib/hooks/useTimesheetApprovals";
import { useJobs } from "@/lib/hooks/useJobs";
import { ApprovalsTable } from "@/components/dashboard/timesheetApprovals/ApprovalsTable";
import { ApprovalsHeader } from "@/components/dashboard/timesheetApprovals/ApprovalsHeader";
import AddTimestampModal from "@/components/dashboard/timesheetApprovals/AddTimestampModal";
import ColumnsModal from "@/components/dashboard/timesheetApprovals/ColumnsModal";
import { useApprovalsColumns } from "@/lib/hooks/useApprovalsColumns";
import { dateKey, startOfWeek, APPROVALS_CUTOVER_DATE } from "@/lib/reportUtils";
import {
  EMPTY_APPROVALS_FILTERS,
  activeApprovalsFilterCount,
  approvalsFilterOptions,
  filterApprovalRows,
  type ApprovalsFilters,
} from "@/lib/approvalsFilters";
import { ApprovalsFilterPanel } from "@/components/dashboard/timesheetApprovals/ApprovalsFilterPanel";
import type { ApprovalStatus } from "@/lib/types";

function clampToCutover(d: string) {
  return d < APPROVALS_CUTOVER_DATE ? APPROVALS_CUTOVER_DATE : d;
}

function shiftDateKey(key: string, days: number) {
  const d = new Date(`${key}T00:00:00`);
  d.setDate(d.getDate() + days);
  return dateKey(d);
}

const CUTOVER_WEEK_START = dateKey(startOfWeek(new Date(`${APPROVALS_CUTOVER_DATE}T00:00:00`)));

export default function TimesheetApprovalsPage() {
  const [mode, setMode] = useState<"day" | "week">("day");
  const [date, setDate] = useState(() => clampToCutover(dateKey(new Date())));

  const weekStart = useMemo(() => dateKey(startOfWeek(new Date(`${date}T00:00:00`))), [date]);
  const weekEnd = useMemo(() => shiftDateKey(weekStart, 6), [weekStart]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => shiftDateKey(weekStart, i)),
    [weekStart]
  );

  const rangeStart = mode === "week" ? weekStart : date;
  const rangeEnd = mode === "week" ? weekEnd : date;

  const {
    rows: loadedRows,
    loading,
    addManualTimestamp,
    setApprovalStatus,
    setApprovalStatusBulk,
    deleteTimesheetSession,
    assignSessionSite,
    setShiftTip,
  } = useTimesheetApprovals(rangeStart, rangeEnd);
  const { jobs } = useJobs();
  const [addingOpen, setAddingOpen] = useState(false);
  // Task 2: the company's Approve Hours columns (Columns modal).
  const approvalsColumns = useApprovalsColumns();
  const [columnsOpen, setColumnsOpen] = useState(false);
  // Filter: kept while the day / week changes. Options come from the rows
  // in range, so a site-limited admin only sees their own sites.
  const [filters, setFilters] = useState<ApprovalsFilters>(EMPTY_APPROVALS_FILTERS);
  // Declined (12/08): decline / restore are instant - the new status is
  // applied here, before the filters, so the row leaves its view and the
  // counts move at once. Dropped once the real data matches (same
  // "adjust state when a prop changes" pattern as ApprovalsTable), or
  // removed by the table if the server call fails (row goes back).
  const [statusOverride, setStatusOverride] = useState<Map<string, ApprovalStatus>>(new Map());
  const [prevLoadedRows, setPrevLoadedRows] = useState(loadedRows);
  if (prevLoadedRows !== loadedRows) {
    setPrevLoadedRows(loadedRows);
    setStatusOverride((prev) => {
      if (prev.size === 0) return prev;
      const next = new Map(prev);
      for (const row of loadedRows) if (next.get(row.key) === row.status) next.delete(row.key);
      return next.size === prev.size ? prev : next;
    });
  }
  const rows = useMemo(
    () =>
      statusOverride.size === 0
        ? loadedRows
        : loadedRows.map((r) => {
            const s = statusOverride.get(r.key);
            return s && s !== r.status ? { ...r, status: s } : r;
          }),
    [loadedRows, statusOverride]
  );
  const pendingCount = useMemo(() => rows.filter((r) => r.status === "pending").length, [rows]);
  function overrideStatus(key: string, status: ApprovalStatus | null) {
    setStatusOverride((prev) => {
      const next = new Map(prev);
      if (status) next.set(key, status);
      else next.delete(key);
      return next;
    });
  }
  const [filterOpen, setFilterOpen] = useState(false);
  const visibleColumns = approvalsColumns.visible;
  const filteredRows = useMemo(
    () => filterApprovalRows(rows, filters, visibleColumns),
    [rows, filters, visibleColumns]
  );
  const filterOptions = useMemo(() => approvalsFilterOptions(rows), [rows]);
  // Declined (12/08): the archive = Status Declined; N follows the range and
  // the Site filter only.
  const declinedCount = useMemo(
    () => filterApprovalRows(rows, { ...EMPTY_APPROVALS_FILTERS, siteId: filters.siteId, status: "declined" }, visibleColumns).length,
    [rows, filters.siteId, visibleColumns]
  );
  const declinedActive = filters.status === "declined";
  const filterCount = activeApprovalsFilterCount(filters, visibleColumns);

  function applyDate(next: string) {
    setDate(clampToCutover(next));
  }

  function shiftRange(steps: number) {
    applyDate(shiftDateKey(date, mode === "week" ? steps * 7 : steps));
  }

  const atMin = mode === "week" ? weekStart <= CUTOVER_WEEK_START : date <= APPROVALS_CUTOVER_DATE;

  return (
    <div className="space-y-6">
      <ApprovalsHeader
        mode={mode}
        onModeChange={setMode}
        date={date}
        minDate={APPROVALS_CUTOVER_DATE}
        weekStart={weekStart}
        weekEnd={weekEnd}
        atMin={atMin}
        pendingCount={pendingCount}
        declinedCount={declinedCount}
        declinedActive={declinedActive}
        onToggleDeclined={() => setFilters((f) => ({ ...f, status: declinedActive ? "" : "declined" }))}
        onShiftRange={shiftRange}
        onSetDate={applyDate}
      />

      <ApprovalsTable
        key={`${mode}-${rangeStart}-${rangeEnd}`}
        rows={filteredRows}
        filter={{
          count: filterCount,
          open: filterOpen,
          onToggle: () => setFilterOpen((v) => !v),
          totalRows: rows.length,
          panel: (
            <ApprovalsFilterPanel
              filters={filters}
              onChange={setFilters}
              options={filterOptions}
              columns={visibleColumns}
              jobs={jobs}
            />
          ),
        }}
        // Also wait for the company's columns, so a custom set never
        // flashes the default columns first.
        loading={loading || approvalsColumns.loading}
        mode={mode}
        weekDays={mode === "week" ? weekDays : undefined}
        jobs={jobs}
        onSetStatus={setApprovalStatus}
        onStatusOverride={overrideStatus}
        onSetStatusBulk={setApprovalStatusBulk}
        onDeleteSession={deleteTimesheetSession}
        onAssignSite={assignSessionSite}
        onAddTimestamp={() => setAddingOpen(true)}
        columns={approvalsColumns.visible}
        onOpenColumns={() => setColumnsOpen(true)}
        tipsEnabled={approvalsColumns.tipsEnabled}
        onSetTip={setShiftTip}
      />

      {addingOpen && (
        <AddTimestampModal
          defaultDate={date}
          minDate={APPROVALS_CUTOVER_DATE}
          onClose={() => setAddingOpen(false)}
          onSubmit={addManualTimestamp}
        />
      )}

      {columnsOpen && (
        <ColumnsModal
          selected={approvalsColumns.selected}
          isPro={approvalsColumns.isPro}
          overtimeEnabled={approvalsColumns.overtimeEnabled}
          tipsEnabled={approvalsColumns.tipsEnabled}
          onClose={() => setColumnsOpen(false)}
          onSave={approvalsColumns.save}
        />
      )}
    </div>
  );
}
