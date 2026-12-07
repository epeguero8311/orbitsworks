"use client";

import { BREAK_LABELS } from "@/lib/scheduling";
import { formatCompactRange } from "@/lib/scheduleWeek";
import { statusLabel, statusMinutesText, type ShiftStatus } from "@/lib/scheduleStatus";
import type { Shift } from "@/lib/types";
import { FADED_CHIP, LATE_DOT, WORKED_CHIP, statusChip, statusSub } from "./shiftColors";

// The small pulsing dot of a late / early shift that is still being worked.
function PulseDot() {
  return (
    <span className="relative ml-1 inline-flex h-1.5 w-1.5 align-middle">
      <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${LATE_DOT.ping} opacity-75`} />
      <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${LATE_DOT.dot}`} />
    </span>
  );
}

// One shift in a week cell or a Day view block. Faded = at another site
// than the Job site filter. `fill` = fills a positioned Day view block
// (text clipped). `timeSuffix` replaces the week view's " (+1)" (Day view:
// "(cont.)" / "(ends next day)"). A deleted shift is always read-only;
// `deletedLabel` ("Deleted by Sam · Dec 2, 3:15 PM") goes in its tooltip.
export function ShiftChip({
  shift,
  nameLabel,
  siteLabel,
  jobLabel,
  faded,
  onClick: onClickProp,
  status,
  fill = false,
  timeSuffix,
  deletedLabel,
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
  deletedLabel?: string;
}) {
  const deleted = status?.kind === "deleted";
  const onClick = deleted ? null : onClickProp;
  const time = formatCompactRange(shift);
  const sub = [
    shift.breakMin ? `${BREAK_LABELS[shift.breakMin]} break` : "",
    jobLabel ? `as ${jobLabel}` : "",
    siteLabel ?? "",
  ].filter(Boolean);
  const suffix = timeSuffix !== undefined ? (timeSuffix ? ` ${timeSuffix}` : "") : shift.end > 1440 ? " (+1)" : "";
  const title = [nameLabel, `${time}${suffix}`, ...sub, deleted && deletedLabel ? deletedLabel : status ? statusLabel(status) : ""].filter(Boolean).join(" · ");
  const subCls = statusSub(status?.kind);
  // Early/late (12/06): the minutes ON the card ("Early by 10 min - Left
  // late by 20 min"); none without a clock-in.
  const minutes = deleted ? "" : statusMinutesText(status);
  const body = (
    <>
      <span className={`block truncate font-medium ${deleted ? "line-through" : ""}`}>
        {nameLabel ? `${nameLabel} · ` : ""}
        {time}
        {suffix}
        {(status?.kind === "late" || status?.kind === "earlyIn") && status.working && <PulseDot />}
      </span>
      {minutes && <span className={`block truncate font-medium ${subCls}`}>{minutes}</span>}
      {sub.map((line) => (
        <span key={line} className={`block truncate ${subCls}`}>
          {line}
        </span>
      ))}
    </>
  );
  const color = statusChip(status?.kind);
  const cls = `${fill ? "flex h-full flex-col justify-start overflow-hidden" : "block"} w-full rounded-md border ${color} px-2 py-1 text-left text-xs leading-snug ${
    faded ? FADED_CHIP : ""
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
      className={`${cls} hover:shadow-sm`}
    >
      {body}
    </button>
  );
}

// A session that matched no shift: dashed gray, clock-in -> out (or now).
// Not editable here (Approve Hours owns punches): a click goes through to
// the cell / column behind it, which adds a shift.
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
      title={[head, ...sub].join(" · ")}
      className={`${fill ? "flex h-full flex-col justify-start overflow-hidden" : "block"} w-full rounded-md border ${WORKED_CHIP} px-2 py-1 text-left text-xs leading-snug ${
        faded ? FADED_CHIP : ""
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
