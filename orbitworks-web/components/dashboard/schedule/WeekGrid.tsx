"use client";

import { PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import { WEEKDAY_SHORT, formatDay, weekdayOf } from "@/lib/scheduling";
import type { Employee, Shift } from "@/lib/types";
import type { ShiftStatus, WorkedItem } from "@/lib/scheduleStatus";
import { formatCompactRange } from "@/lib/scheduleWeek";
import { ShiftChip, WorkedChip } from "./ShiftChip";
import { WeekRowHeader } from "./WeekRowHeader";

export type WeekRow = {
  employee: Employee;
  role: string;
  scheduledHours: number;
  workedHours: number | null; // null = "-" (site-limited admin, or clock data not loaded)
  overtime: boolean;
  warning: boolean;
  cells: Record<string, Shift[]>; // day -> shifts, sorted by start
  worked: Record<string, WorkedItem[]>; // day -> sessions with no shift
};

export type WeekGroup = { name: string; rows: WeekRow[] };

export type ChipInfo = {
  nameLabel: string | null;
  siteLabel: string | null;
  jobLabel: string | null;
  faded: boolean;
  deletedLabel?: string; // soft-deleted shift: "Deleted by Sam · Dec 2, 3:15 PM"
};

// Per-shift status (undefined = clock data not loaded yet: plain chip) and
// the label of a worked-with-no-shift chip.
export type StatusOf = (shift: Shift) => ShiftStatus | undefined;
export type WorkedInfo = (item: WorkedItem, employee: Employee) => { siteLabel: string | null; nameLabel: string | null; faded: boolean };

// Week grid: sticky day headers + sticky employee column, rows grouped by
// main job title. The employee column can be hidden (icon at its top).
// Clicking a day header opens the Day view on that day.
export function WeekGrid({
  maxHeight,
  days,
  today,
  dayCounts,
  groups,
  rowCount,
  hideNames,
  onToggleNames,
  selectedEmployeeIds,
  onRowClick,
  chipInfo,
  statusOf,
  workedInfo,
  onChipClick,
  onCellClick,
  onDayClick,
}: {
  maxHeight: number | undefined; // fits the window (useFitBelow); only the grid scrolls
  days: string[];
  today: string;
  dayCounts: Record<string, number>;
  groups: WeekGroup[];
  rowCount: number;
  hideNames: boolean;
  onToggleNames: () => void;
  selectedEmployeeIds: string[];
  onRowClick: (employeeId: string) => void;
  chipInfo: (shift: Shift, employee: Employee) => ChipInfo;
  statusOf: StatusOf;
  workedInfo: WorkedInfo;
  onChipClick: ((shift: Shift) => void) | null; // null = read-only
  onCellClick: ((employee: Employee, day: string) => void) | null;
  onDayClick: (day: string) => void;
}) {
  const cols = `${hideNames ? "2.75rem" : "15rem"} repeat(7, minmax(8rem, 1fr))`;
  const toggleLabel = hideNames ? "Show employee list" : "Hide employee list";

  return (
    <div
      className="max-h-[calc(100vh-15rem)] min-h-[16rem] overflow-auto rounded-xl border border-gray-200 bg-white"
      style={maxHeight ? { maxHeight } : undefined}
    >
      <div className="grid min-w-max" style={{ gridTemplateColumns: cols }}>
        {/* corner */}
        <div className="sticky left-0 top-0 z-30 flex h-14 items-center gap-2 border-b border-r border-gray-200 bg-white px-2">
          <button
            type="button"
            onClick={onToggleNames}
            title={toggleLabel}
            aria-label={toggleLabel}
            className="rounded-md p-1.5 text-gray-600 hover:bg-gray-100 hover:text-gray-950"
          >
            {hideNames ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
          {!hideNames && (
            <span className="text-sm font-medium text-gray-950">
              Employees <span className="font-normal text-gray-500">{rowCount}</span>
            </span>
          )}
        </div>

        {/* day headers */}
        {days.map((d) => {
          const isToday = d === today;
          const n = dayCounts[d] ?? 0;
          return (
            <button
              type="button"
              key={d}
              onClick={() => onDayClick(d)}
              title="Open this day"
              className={`sticky top-0 z-20 flex h-14 flex-col justify-center border-b border-l border-gray-200 px-3 text-left hover:bg-gray-50 ${
                isToday ? "bg-gray-50" : "bg-white"
              }`}
            >
              <span className={`text-sm font-medium ${isToday ? "text-accent" : "text-gray-950"}`}>
                {WEEKDAY_SHORT[weekdayOf(d)]} {Number(d.slice(8))}
                {isToday && <span className="ml-1.5 text-xs font-normal">Today</span>}
              </span>
              <span className="text-xs text-gray-500">
                {n} shift{n === 1 ? "" : "s"}
              </span>
            </button>
          );
        })}

        {rowCount === 0 && (
          <div className="col-span-full px-6 py-12 text-center text-sm text-gray-600">
            No one matches these filters.
          </div>
        )}

        {groups.map((g) => (
          <GroupRows
            key={g.name}
            group={g}
            days={days}
            today={today}
            hideNames={hideNames}
            selectedEmployeeIds={selectedEmployeeIds}
            onRowClick={onRowClick}
            chipInfo={chipInfo}
            statusOf={statusOf}
            workedInfo={workedInfo}
            onChipClick={onChipClick}
            onCellClick={onCellClick}
          />
        ))}
      </div>
    </div>
  );
}

function GroupRows({
  group,
  days,
  today,
  hideNames,
  selectedEmployeeIds,
  onRowClick,
  chipInfo,
  statusOf,
  workedInfo,
  onChipClick,
  onCellClick,
}: {
  group: WeekGroup;
  days: string[];
  today: string;
  hideNames: boolean;
  selectedEmployeeIds: string[];
  onRowClick: (employeeId: string) => void;
  chipInfo: (shift: Shift, employee: Employee) => ChipInfo;
  statusOf: StatusOf;
  workedInfo: WorkedInfo;
  onChipClick: ((shift: Shift) => void) | null;
  onCellClick: ((employee: Employee, day: string) => void) | null;
}) {
  return (
    <>
      <div className="col-span-full flex h-8 items-center border-b border-gray-200 bg-gray-50">
        <span className="sticky left-0 px-3 text-xs font-semibold uppercase tracking-wide text-gray-600">
          {group.name} · {group.rows.length}
        </span>
      </div>
      {group.rows.map((row) => (
        <div key={row.employee.id} className="contents">
          <div className="sticky left-0 z-10 border-b border-r border-gray-200 bg-white">
            {hideNames ? (
              <div className="h-full" />
            ) : (
              <WeekRowHeader
                employee={row.employee}
                role={row.role}
                scheduledHours={row.scheduledHours}
                workedHours={row.workedHours}
                overtime={row.overtime}
                warning={row.warning}
                selected={selectedEmployeeIds.includes(row.employee.id)}
                onClick={() => onRowClick(row.employee.id)}
              />
            )}
          </div>
          {days.map((d) => {
            const list = row.cells[d] ?? [];
            const worked = row.worked[d] ?? [];
            const clickable = !!onCellClick;
            return (
              <div
                key={d}
                onClick={clickable ? () => onCellClick!(row.employee, d) : undefined}
                className={`group relative flex min-h-[3.5rem] flex-col gap-1 border-b border-l border-gray-100 p-1 ${
                  d === today ? "bg-gray-50" : ""
                } ${clickable ? "cursor-pointer" : ""}`}
              >
                {list.map((s) => {
                  const info = chipInfo(s, row.employee);
                  return (
                    <ShiftChip
                      key={s.id}
                      shift={s}
                      nameLabel={info.nameLabel}
                      siteLabel={info.siteLabel}
                      jobLabel={info.jobLabel}
                      faded={info.faded}
                      status={statusOf(s)}
                      deletedLabel={info.deletedLabel}
                      onClick={onChipClick ? () => onChipClick(s) : null}
                    />
                  );
                })}
                {worked.map((w) => {
                  const info = workedInfo(w, row.employee);
                  return (
                    <WorkedChip
                      key={w.id}
                      range={formatCompactRange(w)}
                      siteLabel={info.siteLabel}
                      nameLabel={info.nameLabel}
                      open={w.session.outMs === null}
                      faded={info.faded}
                      timeSuffix={w.end > 1440 ? "(+1)" : undefined}
                    />
                  );
                })}
                {clickable && (list.length > 0 || worked.length > 0) && (
                  <button
                    type="button"
                    title="Add shift"
                    aria-label={`Add shift for ${row.employee.name}, ${formatDay(d)}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCellClick!(row.employee, d);
                    }}
                    className="flex h-4 w-full shrink-0 items-center justify-center rounded-md border border-dashed border-gray-300 text-gray-400 opacity-0 hover:text-gray-600 focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                )}
                {clickable && list.length === 0 && worked.length === 0 && (
                  <span className="pointer-events-none absolute inset-1 hidden items-center justify-center rounded-md border border-dashed border-gray-300 text-gray-400 group-hover:flex">
                    <Plus className="h-4 w-4" />
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}
