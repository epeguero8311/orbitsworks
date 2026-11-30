"use client";

import { EmployeeAvatar } from "@/components/dashboard/employees/EmployeeAvatar";
import type { Employee } from "@/lib/types";

// Sticky top of a Day view column: avatar, name, role, worked/scheduled
// hours that day (start-day rule; worked "-" for site-limited admins),
// "from last night", Inactive tag. Click = show only them (same as the
// week row header).
export function DayColumnHeader({
  employee,
  role,
  minutes,
  workedMinutes,
  fromLastNight,
  selected,
  onClick,
}: {
  employee: Employee;
  role: string;
  minutes: number;
  workedMinutes: number | null;
  fromLastNight: boolean;
  selected: boolean;
  onClick: () => void;
}) {
  const hours = Math.round((minutes / 60) * 10) / 10;
  const worked = workedMinutes === null ? "-" : Math.round((workedMinutes / 60) * 10) / 10;
  return (
    <button
      type="button"
      onClick={onClick}
      title={selected ? "Showing only this person" : `Show only ${employee.name}`}
      className={`flex h-full w-full items-center gap-2 px-2.5 py-2 text-left hover:bg-gray-50 ${selected ? "bg-gray-50" : ""}`}
    >
      <EmployeeAvatar photoUrl={employee.photoUrl} name={employee.name} />
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-medium ${employee.active ? "text-gray-950" : "text-gray-500"}`}>
          {employee.name}
        </span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-gray-600">
          <span className="truncate">{role}</span>
          <span className="shrink-0 tabular-nums" title="Worked / scheduled hours this day">
            · {worked}/{hours}h
          </span>
          {!employee.active && (
            <span className="shrink-0 rounded-full bg-gray-100 px-1.5 text-[10px] font-medium text-gray-600">Inactive</span>
          )}
        </span>
        {fromLastNight && <span className="block text-xs text-gray-500">from last night</span>}
      </span>
    </button>
  );
}
