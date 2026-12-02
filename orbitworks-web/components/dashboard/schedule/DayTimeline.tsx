"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { formatMinutes } from "@/lib/scheduling";
import { assignLanes, minutesAtOffset, openScrollTop, type DayColumn } from "@/lib/scheduleDay";
import { formatCompactRange } from "@/lib/scheduleWeek";
import type { WorkedItem } from "@/lib/scheduleStatus";
import type { Employee, Shift } from "@/lib/types";
import { ShiftChip, WorkedChip } from "./ShiftChip";
import { DayColumnHeader } from "./DayColumnHeader";
import type { ChipInfo, StatusOf, WorkedInfo } from "./WeekGrid";

const HOUR_PX = 48;
const DAY_PX = 24 * HOUR_PX;
const HOURS = Array.from({ length: 23 }, (_, i) => i + 1); // 1 AM ... 11 PM
const MIN_BLOCK_PX = 22;

// A column's blocks: shifts, plus sessions that matched no shift (dashed).
export type DayItem = Shift | WorkedItem;
export type DayCol = DayColumn<Employee, DayItem> & { role: string; workedMinutes: number | null };

const isWorked = (s: DayItem): s is WorkedItem => "worked" in s;

// Day view: 24h timeline, sticky hour gutter + sticky column headers, one
// column per person scheduled that day. Only the timeline scrolls (fits the
// window via useFitBelow). Opens scrolled to the "Day view opens
// at" setting.
export function DayTimeline({
  maxHeight,
  day,
  dayText,
  now,
  openAtMin,
  columns,
  emptyText,
  selectedEmployeeIds,
  onColumnClick,
  chipInfo,
  statusOf,
  workedInfo,
  onBlockClick,
  onSpotClick,
}: {
  maxHeight: number | undefined;
  day: string;
  dayText: string;
  now: { day: string; minutes: number }; // company time zone, ticks every minute
  openAtMin: number; // "Day view opens at"
  columns: DayCol[];
  emptyText: string;
  selectedEmployeeIds: string[];
  onColumnClick: (employeeId: string) => void;
  chipInfo: (shift: Shift, employee: Employee) => ChipInfo;
  statusOf: StatusOf;
  workedInfo: WorkedInfo;
  onBlockClick: ((shift: Shift) => void) | null; // null = read-only
  onSpotClick: ((employee: Employee, minutes: number) => void) | null;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ employeeId: string; min: number } | null>(null);
  const nowMin = now.day === day ? now.minutes : null;

  // Open (and every new day, or when the first column appears or the setting
  // changes) at "Day view opens at".
  const hasColumns = columns.length > 0;
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = openScrollTop(openAtMin, HOUR_PX);
  }, [day, hasColumns, openAtMin]);

  const box = "max-h-[calc(100vh-15rem)] min-h-[16rem] overflow-auto rounded-xl border border-gray-200 bg-white";

  if (columns.length === 0) {
    return (
      <div className={`${box} flex items-center justify-center px-6 py-12 text-center text-sm text-gray-600`}>
        {emptyText || `No one scheduled on ${dayText}.`}
      </div>
    );
  }

  return (
    <div ref={scrollRef} className={box} style={maxHeight ? { maxHeight } : undefined}>
      <div
        className="grid min-w-max"
        style={{ gridTemplateColumns: `4rem repeat(${columns.length}, minmax(11rem, 1fr))` }}
      >
        {/* corner */}
        <div className="sticky left-0 top-0 z-30 h-16 border-b border-r border-gray-200 bg-white" />

        {/* column headers */}
        {columns.map((c) => (
          <div key={c.employee.id} className="sticky top-0 z-20 h-16 border-b border-l border-gray-200 bg-white">
            <DayColumnHeader
              employee={c.employee}
              role={c.role}
              minutes={c.minutes}
              workedMinutes={c.workedMinutes}
              fromLastNight={c.fromLastNight}
              selected={selectedEmployeeIds.includes(c.employee.id)}
              onClick={() => onColumnClick(c.employee.id)}
            />
          </div>
        ))}

        {/* hour gutter */}
        <div className="sticky left-0 z-10 border-r border-gray-200 bg-white" style={{ height: DAY_PX }}>
          <div className="relative h-full">
            {HOURS.map((h) => (
              <span
                key={h}
                className="absolute right-2 -translate-y-1/2 whitespace-nowrap text-[11px] text-gray-500"
                style={{ top: h * HOUR_PX }}
              >
                {formatMinutes(h * 60).replace(":00", "")}
              </span>
            ))}
            {nowMin !== null && (
              <span
                className="absolute right-0 h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full bg-red-500"
                style={{ top: (nowMin / 60) * HOUR_PX }}
              />
            )}
          </div>
        </div>

        {/* columns */}
        {columns.map((c) => {
          const lanes = assignLanes(c.segments);
          const clickable = !!onSpotClick;
          const ghost = hover && hover.employeeId === c.employee.id ? hover.min : null;
          return (
            <div
              key={c.employee.id}
              className={`relative border-l border-gray-100 ${clickable ? "cursor-pointer" : ""}`}
              style={{ height: DAY_PX }}
              onClick={
                clickable
                  ? (e) => {
                      const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                      onSpotClick!(c.employee, minutesAtOffset(y, HOUR_PX));
                    }
                  : undefined
              }
              onMouseMove={
                clickable
                  ? (e) => {
                      const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                      const min = minutesAtOffset(y, HOUR_PX);
                      if (!hover || hover.employeeId !== c.employee.id || hover.min !== min)
                        setHover({ employeeId: c.employee.id, min });
                    }
                  : undefined
              }
              onMouseLeave={clickable ? () => setHover(null) : undefined}
            >
              {HOURS.map((h) => (
                <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-gray-100" style={{ top: h * HOUR_PX }} />
              ))}

              {ghost !== null && (
                <span
                  className="pointer-events-none absolute inset-x-1 flex items-start gap-1 rounded-md border border-dashed border-gray-300 px-1.5 py-0.5 text-xs text-gray-400"
                  style={{ top: (ghost / 60) * HOUR_PX, height: HOUR_PX }}
                >
                  <Plus className="mt-0.5 h-3 w-3" />
                  {formatMinutes(ghost)}
                </span>
              )}

              {c.segments.map((g, i) => {
                const { lane, lanes: n } = lanes[i];
                const height = Math.max(MIN_BLOCK_PX, ((g.bottom - g.top) / 60) * HOUR_PX);
                return (
                  <div
                    key={`${g.shift.id}-${g.cont ? "c" : "s"}`}
                    className="absolute z-[1] p-0.5"
                    style={{
                      top: (g.top / 60) * HOUR_PX,
                      height,
                      left: `${(lane / n) * 100}%`,
                      width: `${100 / n}%`,
                    }}
                    onMouseMove={(e) => e.stopPropagation()}
                    onMouseEnter={() => setHover(null)}
                  >
                    {isWorked(g.shift) ? (
                      <WorkedBlock item={g.shift} employee={c.employee} cont={g.cont} workedInfo={workedInfo} />
                    ) : (
                      <ShiftBlock
                        shift={g.shift}
                        employee={c.employee}
                        cont={g.cont}
                        endsNextDay={g.endsNextDay}
                        chipInfo={chipInfo}
                        statusOf={statusOf}
                        onBlockClick={onBlockClick}
                      />
                    )}
                  </div>
                );
              })}

              {nowMin !== null && (
                <div
                  className="pointer-events-none absolute inset-x-0 z-[2] h-px bg-red-500"
                  style={{ top: (nowMin / 60) * HOUR_PX }}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ShiftBlock({
  shift,
  employee,
  cont,
  endsNextDay,
  chipInfo,
  statusOf,
  onBlockClick,
}: {
  shift: Shift;
  employee: Employee;
  cont: boolean;
  endsNextDay: boolean;
  chipInfo: (shift: Shift, employee: Employee) => ChipInfo;
  statusOf: StatusOf;
  onBlockClick: ((shift: Shift) => void) | null;
}) {
  const info = chipInfo(shift, employee);
  return (
    <ShiftChip
      shift={shift}
      nameLabel={null}
      siteLabel={info.siteLabel}
      jobLabel={info.jobLabel}
      faded={info.faded}
      status={statusOf(shift)}
      deletedLabel={info.deletedLabel}
      fill
      timeSuffix={cont ? "(cont.)" : endsNextDay ? "(ends next day)" : ""}
      onClick={onBlockClick ? () => onBlockClick(shift) : null}
    />
  );
}

function WorkedBlock({
  item,
  employee,
  cont,
  workedInfo,
}: {
  item: WorkedItem;
  employee: Employee;
  cont: boolean;
  workedInfo: WorkedInfo;
}) {
  const info = workedInfo(item, employee);
  return (
    <WorkedChip
      range={formatCompactRange(item)}
      siteLabel={info.siteLabel}
      nameLabel={null}
      open={item.session.outMs === null}
      faded={info.faded}
      fill
      timeSuffix={cont ? "(cont.)" : item.end > 1440 ? "(ends next day)" : undefined}
    />
  );
}
