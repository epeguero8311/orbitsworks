"use client";

import { useMemo, useState } from "react";
import { useShifts } from "@/lib/hooks/useShifts";
import { addDays, formatDay, formatHours, formatShiftTime, nowInZone, shiftMinutes, weekStartOf, BREAK_LABELS } from "@/lib/scheduling";
import type { Employee, Job, JobSite, Shift } from "@/lib/types";
import { ShiftModal, type ShiftModalSettings } from "./ShiftModal";

// Scheduling V1 Step 2 ONLY: a bare list of one week's shifts so the modal
// can be tested. Step 3 replaces this with the real week view.
export function ScheduleTempView({
  employees,
  sites,
  jobs,
  settings,
  canEdit,
}: {
  employees: Employee[];
  sites: JobSite[];
  jobs: Job[];
  settings: ShiftModalSettings;
  canEdit: boolean;
}) {
  const [today] = useState(() => nowInZone(Date.now(), settings.timeZone).day);
  const [weekStart, setWeekStart] = useState(() => weekStartOf(today, settings.weekStartsOn));
  const weekEnd = addDays(weekStart, 6);
  const api = useShifts({ from: weekStart, to: weekEnd });
  const [modal, setModal] = useState<{ shift: Shift | null } | null>(null);

  const name = useMemo(() => {
    const e = new Map(employees.map((x) => [x.id, x.name]));
    const s = new Map(sites.map((x) => [x.id, x.name]));
    const j = new Map(jobs.map((x) => [x.id, x.name]));
    return { emp: (id: string) => e.get(id) ?? "Unknown", site: (id: string) => s.get(id) ?? "Unknown", job: (id: string | null) => (id ? j.get(id) ?? "Unknown" : "Custom rate") };
  }, [employees, sites, jobs]);

  const rows = [...api.shifts].sort((a, b) => (a.day + String(a.start).padStart(4, "0") < b.day + String(b.start).padStart(4, "0") ? -1 : 1));
  const btn = "rounded-md border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-950 hover:border-gray-300";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-950">Schedule</h1>
          <p className="mt-1 text-sm text-gray-600">Temporary test page - the week view comes next.</p>
        </div>
        {canEdit && (
          <button
            onClick={() => setModal({ shift: null })}
            className="rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
          >
            Add shift
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button className={btn} onClick={() => setWeekStart(addDays(weekStart, -7))}>Prev</button>
        <button className={btn} onClick={() => setWeekStart(weekStartOf(today, settings.weekStartsOn))}>Today</button>
        <button className={btn} onClick={() => setWeekStart(addDays(weekStart, 7))}>Next</button>
        <span className="text-sm text-gray-600">
          {formatDay(weekStart)} - {formatDay(weekEnd)}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-600">
            <tr>
              <th className="px-4 py-2">Day</th>
              <th className="px-4 py-2">Employee</th>
              <th className="px-4 py-2">Time</th>
              <th className="px-4 py-2">Break</th>
              <th className="px-4 py-2">Hours</th>
              <th className="px-4 py-2">Job site</th>
              <th className="px-4 py-2">Job</th>
              <th className="px-4 py-2">Repeat</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-gray-600">
                  {api.loading ? "Loading..." : "No shifts this week."}
                </td>
              </tr>
            )}
            {rows.map((s) => (
              <tr
                key={s.id}
                onClick={canEdit ? () => setModal({ shift: s }) : undefined}
                className={`border-b border-gray-100 last:border-0 ${canEdit ? "cursor-pointer hover:bg-gray-50" : ""}`}
              >
                <td className="px-4 py-2 text-gray-950">{formatDay(s.day)}</td>
                <td className="px-4 py-2 text-gray-950">{name.emp(s.employeeId)}</td>
                <td className="px-4 py-2 text-gray-950">{formatShiftTime(s)}</td>
                <td className="px-4 py-2 text-gray-600">{BREAK_LABELS[s.breakMin]}</td>
                <td className="px-4 py-2 text-gray-950">{formatHours(shiftMinutes(s))}</td>
                <td className="px-4 py-2 text-gray-950">{name.site(s.siteId)}</td>
                <td className="px-4 py-2 text-gray-950">{name.job(s.jobId)}</td>
                <td className="px-4 py-2 text-gray-600">{s.repeatGroupId ? "Yes" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && (
        <ShiftModal
          shift={modal.shift}
          employees={employees}
          sites={sites}
          jobs={jobs}
          settings={settings}
          api={api}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
