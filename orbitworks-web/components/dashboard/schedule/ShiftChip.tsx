"use client";

import { BREAK_LABELS } from "@/lib/scheduling";
import { formatCompactRange } from "@/lib/scheduleWeek";
import { statusLabel, type ShiftStatus, type ShiftStatusKind } from "@/lib/scheduleStatus";
import type { Shift } from "@/lib/types";

// Status colors (the only new colors of Scheduling V1). Also used by the
// "Colors" legend. Before the clock data has loaded a chip has no status
// and keeps the plain white look.
export const STATUS_CHIP: Record<ShiftStatusKind, string> = {
  scheduled: "border-green-200 bg-green-50",
  working: "border-blue-200 bg-blue-50",
  late: "border-orange-200 bg-orange-50",
  noClockIn: "border-red-200 bg-red-50",
  done: "border-gray-200 bg-gray-50",
  hidden: "border-gray-200 bg-gray-100",
};
export const WORKED_CHIP = "border-dashed border-gray-300 bg-white";

const STATUS_HOVER: Record<ShiftStatusKind, string> = {
  scheduled: "hover:border-green-300",
  working: "hover:border-blue-300",
  late: "hover:border-orange-300",
  noClockIn: "hover:border-red-300",
  done: "hover:border-gray-300",
  hidden: "hover:border-gray-300",
};

// The small pulsing dot of a late shift that is still being worked.
function PulseDot() {
  return (
    <span className="relative ml-1 inline-flex h-1.5 w-1.5 align-middle">
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400 opacity-75" />
      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-orange-500" />
    </span>
  );
}

// One shift in a week cell or a Day view block. Faded = at another site
// than the Job site filter. `fill` = fills a positioned Day view block
// (text clipped). `timeSuffix` replaces the week view's " (+1)" (Day view:
// "(cont.)" / "(ends next day)").
export function ShiftChip({
  shift,
  nameLabel,
  siteLabel,
  jobLabel,
  faded,
  onClick,
  status,
  fill = false,
  timeSuffix,
}: {
  shift: Shift;
  nameLabel: string | null; // short name when the employee column is hidden
  siteLabel: string | null; // site name when "All job sites" (or faded)
  jobLabel: string | null; // "as {Job}" when not their main job
  faded: boolean;
  onClick: (() => void) | null; // null = read-only
  status?: ShiftStatus;
  fill?: boolean;
  timeSuffix?: string;
}) {
  const time = formatCompactRange(shift);
  const sub = [
    shift.breakMin ? `${BREAK_LABELS[shift.breakMin]} break` : "",
    jobLabel ? `as ${jobLabel}` : "",
    siteLabel ?? "",
  ].filter(Boolean);
  const suffix = timeSuffix !== undefined ? (timeSuffix ? ` ${timeSuffix}` : "") : shift.end > 1440 ? " (+1)" : "";
  const title = [nameLabel, `${time}${suffix}`, ...sub, status ? statusLabel(status) : ""].filter(Boolean).join(" · ");
  const body = (
    <>
      <span className="block truncate font-medium text-gray-950">
        {nameLabel ? `${nameLabel} · ` : ""}
        {time}
        {suffix}
        {status?.kind === "late" && status.working && <PulseDot />}
      </span>
      {sub.map((line) => (
        <span key={line} className="block truncate text-gray-600">
          {line}
        </span>
      ))}
    </>
  );
  const color = status ? STATUS_CHIP[status.kind] : "border-gray-200 bg-white";
  const cls = `${fill ? "flex h-full flex-col justify-start overflow-hidden" : "block"} w-full rounded-md border ${color} px-2 py-1 text-left text-xs leading-snug ${
    faded ? "opacity-50" : ""
  }`;
  if (!onClick) {
    return (
      <div className={cls} title={title}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`${cls} ${status ? STATUS_HOVER[status.kind] : "hover:border-gray-300"} hover:shadow-sm`}
    >
      {body}
    </button>
  );
}

// A session that matched no shift: dashed gray, clock-in -> out (or now).
// Not editable here (Approve Hours owns punches); clicking it does nothing.
export function WorkedChip({
  range,
  siteLabel,
  nameLabel,
  open,
  faded,
  fill = false,
  timeSuffix,
}: {
  range: string;
  siteLabel: string | null;
  nameLabel: string | null;
  open: boolean; // still clocked in
  faded: boolean;
  fill?: boolean;
  timeSuffix?: string;
}) {
  const head = `${nameLabel ? `${nameLabel} · ` : ""}${range}${timeSuffix ? ` ${timeSuffix}` : ""}`;
  const sub = [open ? "Working now, no shift" : "Worked, no shift", siteLabel ?? ""].filter(Boolean);
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      title={[head, ...sub].join(" · ")}
      className={`${fill ? "flex h-full flex-col justify-start overflow-hidden" : "block"} w-full cursor-default rounded-md border ${WORKED_CHIP} px-2 py-1 text-left text-xs leading-snug ${
        faded ? "opacity-50" : ""
      }`}
    >
      <span className="block truncate font-medium text-gray-600">{head}</span>
      {sub.map((line) => (
        <span key={line} className="block truncate text-gray-500">
          {line}
        </span>
      ))}
    </div>
  );
}
