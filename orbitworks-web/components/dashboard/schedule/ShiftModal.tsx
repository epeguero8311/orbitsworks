"use client";

import { useEffect, useMemo, useState } from "react";
import { toastIfPermissionDenied } from "@/lib/permissionErrors";
import { SHIFT_BREAK_MINUTES, endMinutesFromClock, shiftInputSchema } from "@/lib/validators/shift";
import {
  BREAK_LABELS,
  QUARTER_HOURS,
  WEEKDAY_SHORT,
  followingInGroup,
  formatHours,
  formatMinutes,
  nowInZone,
  repeatDays,
  repeatWeekdays,
  shiftMinutes,
  shiftWarnings,
  ticksForNewDate,
  warningReadRange,
  weekdayOrder,
  type ShiftLike,
} from "@/lib/scheduling";
import type { ShiftsApi } from "@/lib/hooks/useShifts";
import { OTHER_SITE, OTHER_SITE_NAME } from "@/lib/hooks/useScheduleBusy";
import type { ShiftStatusKind } from "@/lib/scheduleStatus";
import type { Employee, Job, JobSite, Shift, ShiftBreakMinutes } from "@/lib/types";
import { statusChip } from "./shiftColors";
import { ShiftWarningsList } from "./ShiftWarningsList";
import { RepeatScopeChoice } from "./RepeatScopeChoice";

// Scheduling V1 Step 2: Add / Edit shift. Every rule is a warning, saving
// is always allowed ("Save anyway"). Markup follows EditJobModal.
const CUSTOM = "__custom";

export type ShiftModalSettings = {
  timeZone: string;
  weekStartsOn: number;
  weeklyOvertimeHours: number;
  minRestHours: number;
  maxDayHours: number;
};

export function ShiftModal({
  shift,
  prefill,
  employees,
  sites,
  jobs,
  settings,
  api,
  clockInText = null,
  clockInStatus = null,
  onClose,
}: {
  shift: Shift | null; // null = add
  prefill?: { employeeId?: string; siteId?: string; day?: string; start?: number; end?: number };
  employees: Employee[];
  sites: JobSite[];
  jobs: Job[];
  settings: ShiftModalSettings;
  api: ShiftsApi;
  // Edit only (Step 5): the matched punch, e.g. "Clocked in 9:05 AM at Site
  // · working now" / "No clock-in" / "Not started yet".
  clockInText?: string | null;
  clockInStatus?: ShiftStatusKind | null; // the pill's color; null = not loaded
  onClose: () => void;
}) {
  const isEdit = !!shift;
  // "Now" in the company time zone, taken once when the modal opens.
  const [now] = useState(() => nowInZone(Date.now(), settings.timeZone));
  const today = now.day;
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const siteById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const jobById = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);

  const initialEmployee = shift?.employeeId ?? prefill?.employeeId ?? "";
  const defaultSiteFor = (empId: string) => {
    const e = empById.get(empId);
    return e?.assignedSiteIds?.find((id) => siteById.get(id)?.active) ?? "";
  };
  const defaultJobFor = (empId: string) => empById.get(empId)?.jobId || CUSTOM;

  const [employeeId, setEmployeeId] = useState(initialEmployee);
  const [siteId, setSiteId] = useState(shift?.siteId ?? prefill?.siteId ?? defaultSiteFor(initialEmployee));
  const [jobChoice, setJobChoice] = useState(shift ? shift.jobId ?? CUSTOM : defaultJobFor(initialEmployee));
  const [day, setDay] = useState(shift?.day ?? prefill?.day ?? today);
  const [start, setStart] = useState(shift?.start ?? prefill?.start ?? 540);
  const [endClock, setEndClock] = useState(((shift?.end ?? prefill?.end ?? 1020) % 1440 + 1440) % 1440);
  const [breakMin, setBreakMin] = useState<ShiftBreakMinutes>(shift?.breakMin ?? 0);
  const [repeatOn, setRepeatOn] = useState(false);
  // Weekdays ticked/unticked by hand; the date's own weekday is on by default.
  const [weekdayTicks, setWeekdayTicks] = useState<Record<number, boolean>>({});
  const weekdays = useMemo(() => repeatWeekdays(day, weekdayTicks), [day, weekdayTicks]);
  const [weeks, setWeeks] = useState(1);

  // Result of the one-off read, tagged with the request it answers.
  const [loaded, setLoaded] = useState<{ key: string; list: ShiftLike[] }>({ key: "", list: [] });
  const [scope, setScope] = useState<null | "save" | "delete">(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const employee = empById.get(employeeId) ?? null;
  const end = endMinutesFromClock(start, endClock);
  const jobId = jobChoice === CUSTOM ? null : jobChoice;

  // Pickers (answers 2-4): active ones, plus the shift's current one if inactive.
  const employeeOptions = useMemo(
    () => employees.filter((e) => e.active || e.id === shift?.employeeId).sort((a, b) => a.name.localeCompare(b.name)),
    [employees, shift?.employeeId]
  );
  const siteOptions = useMemo(
    () => sites.filter((s) => s.active || s.id === shift?.siteId).sort((a, b) => a.name.localeCompare(b.name)),
    [sites, shift?.siteId]
  );
  const jobOptions = useMemo(
    () => jobs.filter((j) => j.active || j.id === shift?.jobId).sort((a, b) => a.name.localeCompare(b.name)),
    [jobs, shift?.jobId]
  );
  const noTitle = !!employee && !employee.jobId;

  const days = useMemo(
    () => (!isEdit && repeatOn ? repeatDays(day, weekdays, weeks, settings.weekStartsOn) : [day]),
    [isEdit, repeatOn, day, weekdays, weeks, settings.weekStartsOn]
  );
  const candidates: ShiftLike[] = useMemo(
    () => days.map((d) => ({ employeeId, siteId, day: d, start, end, breakMin })),
    [days, employeeId, siteId, start, end, breakMin]
  );

  // One-off read of this employee's shifts around every candidate day, so
  // warnings see shifts outside the week the page shows.
  const range = days.length ? warningReadRange(days, settings.weekStartsOn) : null;
  const requestKey = employeeId && range ? `${employeeId}|${range.from}|${range.to}` : "";
  const { loadEmployeeShifts } = api; // stable (useCallback); `api` itself is a new object each render
  useEffect(() => {
    if (!requestKey) return;
    const [empId, from, to] = requestKey.split("|");
    let alive = true;
    loadEmployeeShifts(empId, from, to)
      .then((list) => alive && setLoaded({ key: requestKey, list: list.filter((s) => s.id !== shift?.id) }))
      .catch((err) => {
        console.error("Couldn't load shifts for warnings:", err);
        if (alive) setLoaded({ key: requestKey, list: [] });
      });
    return () => {
      alive = false;
    };
  }, [loadEmployeeShifts, requestKey, shift?.id]);
  const checking = !!requestKey && loaded.key !== requestKey;
  const others = useMemo(() => (loaded.key === requestKey ? loaded.list : []), [loaded, requestKey]);

  const valid = shiftInputSchema.safeParse({ employeeId, siteId, jobId, day, start, end, breakMin });
  const warnings = useMemo(
    () =>
      valid.success
        ? shiftWarnings({
            candidates,
            others,
            employee,
            siteName: (id) => (id === OTHER_SITE ? OTHER_SITE_NAME : siteById.get(id)?.name ?? "this job site"),
            weeklyOvertimeHours: settings.weeklyOvertimeHours,
            weekStartsOn: settings.weekStartsOn,
            minRestHours: settings.minRestHours,
            maxDayHours: settings.maxDayHours,
            now,
            checkPast: !isEdit || day !== shift?.day || start !== shift?.start,
          })
        : [],
    [valid.success, candidates, others, employee, siteById, settings, isEdit, day, start, shift?.day, shift?.start, now]
  );

  const payJob = jobId ? jobById.get(jobId) : undefined;
  const showPayNotice = !!employee && !!payJob && payJob.id !== employee.jobId;
  const customRate = employee?.hourlyRate;

  function pickEmployee(id: string) {
    setEmployeeId(id);
    setScope(null);
    if (!isEdit) {
      setSiteId(defaultSiteFor(id));
      setJobChoice(defaultJobFor(id));
    }
  }

  function toggleWeekday(wd: number) {
    setWeekdayTicks((prev) => ({ ...prev, [wd]: !weekdays.includes(wd) }));
  }

  async function run(action: () => Promise<void>, failText: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      onClose();
    } catch (err) {
      console.error(failText, err);
      if (toastIfPermissionDenied(err, { action: "add or edit shifts", permission: "scheduling" })) return;
      setError(failText);
    } finally {
      setBusy(false);
    }
  }

  const input = { employeeId, siteId, jobId, day, start, end, breakMin };
  const patch = { employeeId, siteId, jobId, start, end, breakMin };

  function save() {
    if (!valid.success) {
      setError(valid.error.issues[0]?.message ?? "Check the shift and try again.");
      return;
    }
    if (!shift) {
      if (days.length === 0) {
        setError("Pick at least one weekday on or after the date.");
        return;
      }
      run(() => api.addShifts(patch, days), "Couldn't save the shift. Try again.");
      return;
    }
    if (shift.repeatGroupId && scope !== "save") {
      setScope("save");
      return;
    }
    run(() => api.updateShift(shift, input), "Couldn't save the shift. Try again.");
  }

  async function saveFollowing() {
    if (!shift) return;
    run(async () => {
      const group = await api.loadRepeatGroup(shift.repeatGroupId!);
      await api.updateShifts(followingInGroup(group, shift), patch);
    }, "Couldn't save the shifts. Try again.");
  }

  function startDelete() {
    if (shift?.repeatGroupId) setScope("delete");
    else setConfirmingDelete(true);
  }

  async function deleteFollowing() {
    if (!shift) return;
    run(async () => {
      const group = await api.loadRepeatGroup(shift.repeatGroupId!);
      await api.deleteShifts(followingInGroup(group, shift).map((s) => s.id));
    }, "Couldn't delete the shifts. Try again.");
  }

  const field = "w-full rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent";
  const label = "mb-1.5 block text-sm font-medium text-gray-950";
  const btn = "rounded-lg px-5 py-2.5 text-sm font-medium disabled:opacity-60";
  const oneShift = valid.success ? shiftMinutes(candidates[0]) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shift-modal-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-gray-200 bg-white p-6 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start justify-between">
          <h2 id="shift-modal-title" className="text-xl font-semibold text-gray-950">{isEdit ? "Edit shift" : "Add shift"}</h2>
          <button onClick={onClose} disabled={busy} className="text-sm text-gray-600 hover:text-gray-950" aria-label="Close">
            Close
          </button>
        </div>

        <div className="flex flex-col gap-4">
          <div>
            <label htmlFor="shiftEmployee" className={label}>Employee</label>
            <select id="shiftEmployee" value={employeeId} onChange={(e) => pickEmployee(e.target.value)} className={field}>
              <option value="">Pick an employee</option>
              {employeeOptions.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                  {e.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="shiftSite" className={label}>Job site</label>
            <select id="shiftSite" value={siteId} onChange={(e) => setSiteId(e.target.value)} className={field}>
              <option value="">Pick a job site</option>
              {siteOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="shiftJob" className={label}>Job</label>
            <select id="shiftJob" value={jobChoice} onChange={(e) => setJobChoice(e.target.value)} className={field}>
              {(noTitle || jobChoice === CUSTOM) && (
                <option value={CUSTOM}>Custom rate{customRate != null ? ` ($${customRate.toFixed(2)}/h)` : ""}</option>
              )}
              {jobOptions.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.name}
                  {j.id === employee?.jobId ? " (main job)" : ""}
                  {j.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
            {showPayNotice && (
              <p className="mt-1 text-xs text-amber-700">
                This changes their pay to the {payJob!.name} rate (${payJob!.hourlyRate.toFixed(2)}/h) for this shift.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="shiftDay" className={label}>Date</label>
            <input
              id="shiftDay"
              type="date"
              value={day}
              onChange={(e) => {
                setDay(e.target.value);
                if (e.target.value) setWeekdayTicks(ticksForNewDate);
              }}
              className={`${field} w-48`}
            />
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <label htmlFor="shiftStart" className={label}>Start</label>
              <select id="shiftStart" value={start} onChange={(e) => setStart(Number(e.target.value))} className={field}>
                {QUARTER_HOURS.map((m) => (
                  <option key={m} value={m}>{formatMinutes(m)}</option>
                ))}
              </select>
            </div>
            <div className="flex-1">
              <label htmlFor="shiftEnd" className={label}>End</label>
              <select id="shiftEnd" value={endClock} onChange={(e) => setEndClock(Number(e.target.value))} className={field}>
                {QUARTER_HOURS.map((m) => (
                  <option key={m} value={m}>
                    {formatMinutes(m)}
                    {m < start ? " (next day)" : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="shiftBreak" className={label}>Scheduled break</label>
            <select
              id="shiftBreak"
              value={breakMin}
              onChange={(e) => setBreakMin(Number(e.target.value) as ShiftBreakMinutes)}
              className={`${field} w-40`}
            >
              {SHIFT_BREAK_MINUTES.map((m) => (
                <option key={m} value={m}>{BREAK_LABELS[m]}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-gray-600">Expected only, they can go longer, nothing is blocked.</p>
          </div>

          {!isEdit && (
            <div>
              <label className="flex items-center gap-2 text-sm font-medium text-gray-950">
                <input type="checkbox" checked={repeatOn} onChange={(e) => setRepeatOn(e.target.checked)} className="h-4 w-4 accent-accent" />
                Repeat
              </label>
              {repeatOn && (
                <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {weekdayOrder(settings.weekStartsOn).map((wd) => (
                      <button
                        key={wd}
                        type="button"
                        onClick={() => toggleWeekday(wd)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                          weekdays.includes(wd) ? "border-accent bg-accent text-white" : "border-gray-200 text-gray-600 hover:border-gray-300"
                        }`}
                      >
                        {WEEKDAY_SHORT[wd]}
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-sm text-gray-950">
                    For
                    <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className="rounded-md border border-gray-200 px-2 py-1 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent">
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                        <option key={n} value={n}>{n} {n === 1 ? "week" : "weeks"}</option>
                      ))}
                    </select>
                  </label>
                  <p className="text-xs text-gray-600">{days.length} {days.length === 1 ? "shift" : "shifts"} will be added.</p>
                </div>
              )}
            </div>
          )}

          {valid.success && (
            <p className="text-sm text-gray-950">
              {formatHours(oneShift)} scheduled after break{days.length > 1 ? ` (each shift)` : ""}
            </p>
          )}

          {isEdit && clockInText && (
            <p className={`w-fit rounded-md border px-2 py-1 text-xs ${statusChip(clockInStatus)}`}>{clockInText}</p>
          )}

          <ShiftWarningsList warnings={warnings} checking={checking} />

          {scope && (
            <RepeatScopeChoice
              action={scope}
              dateChanged={scope === "save" && day !== shift?.day}
              busy={busy}
              onJustThis={() =>
                scope === "save"
                  ? run(() => api.updateShift(shift!, input), "Couldn't save the shift. Try again.")
                  : run(() => api.deleteShifts([shift!.id]), "Couldn't delete the shift. Try again.")
              }
              onFollowing={scope === "save" ? saveFollowing : deleteFollowing}
              onCancel={() => setScope(null)}
            />
          )}

          {isEdit && !scope && (
            <div className="border-t border-gray-200 pt-4">
              {confirmingDelete ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-red-700">Delete this shift?</span>
                  <button
                    onClick={() => run(() => api.deleteShifts([shift!.id]), "Couldn't delete the shift. Try again.")}
                    disabled={busy}
                    className="rounded-md bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    {busy ? "Deleting..." : "Yes, delete"}
                  </button>
                  <button
                    onClick={() => setConfirmingDelete(false)}
                    disabled={busy}
                    className="rounded-md border border-gray-200 px-3 py-1 text-xs font-medium text-gray-950 hover:border-gray-300"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button onClick={startDelete} className="text-sm font-medium text-red-600 hover:underline">
                  Delete shift
                </button>
              )}
            </div>
          )}

          {error && <p className="text-xs text-red-600">{error}</p>}

          {!scope && (
            <div className="flex gap-3">
              <button onClick={onClose} disabled={busy} className={`${btn} border border-gray-200 text-gray-950 hover:border-gray-300`}>
                Cancel
              </button>
              <button onClick={save} disabled={busy} className={`${btn} bg-accent text-white transition-colors hover:bg-accent-hover`}>
                {busy ? "Saving..." : warnings.length > 0 ? "Save anyway" : "Save"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
