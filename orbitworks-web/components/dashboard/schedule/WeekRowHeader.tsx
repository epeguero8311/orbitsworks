"use client";

import { TriangleAlert } from "lucide-react";
import { EmployeeAvatar } from "@/components/dashboard/employees/EmployeeAvatar";
import type { Employee } from "@/lib/types";

// Left column of a week row: avatar, name, role, worked/scheduled hours
// (worked = "-" for site-limited admins: they only get their sites'
// punches), OT, warning (!) and Inactive tags. Click = show only them.
export function WeekRowHeader({
  employee,
  role,
  scheduledHours,
  workedHours,
  overtime,
  warning,
  selected,
  onClick,
}: {
  employee: Employee;
  role: string;
  scheduledHours: number;
  workedHours: number | null; // null = not shown ("-")
  overtime: boolean;
  warning: boolean; // double-booked, short rest, over max hours in a day, or inactive
  selected: boolean;
  onClick: () => void;
}) {
  const hours = Math.round(scheduledHours * 10) / 10;
  const worked = workedHours === null ? "-" : Math.round(workedHours * 10) / 10;
  return (
    <button
      type="button"
      onClick={onClick}
      title={selected ? "Showing only this person" : `Show only ${employee.name}`}
      className={`flex h-full w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-gray-50 ${selected ? "bg-gray-50" : ""}`}
    >
      <EmployeeAvatar photoUrl={employee.photoUrl} name={employee.name} />
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-medium ${employee.active ? "text-gray-950" : "text-gray-500"}`}>
          {employee.name}
        </span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-gray-600">
          <span className="truncate">{role}</span>
          {overtime && <span className="shrink-0 rounded-full bg-red-50 px-1.5 text-[10px] font-medium text-red-700">OT</span>}
          {warning && (
            <span title="Has a warning this week (see Issues)" className="shrink-0 text-orange-600">
              <TriangleAlert className="h-3 w-3" />
            </span>
          )}
          {!employee.active && (
            <span className="shrink-0 rounded-full bg-gray-100 px-1.5 text-[10px] font-medium text-gray-600">Inactive</span>
          )}
        </span>
      </span>
      <span className="shrink-0 text-xs font-medium tabular-nums text-gray-950" title="Worked / scheduled hours">
        {worked}/{hours}
      </span>
    </button>
  );
}
