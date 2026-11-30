"use client";

import { BREAK_LABELS } from "@/lib/scheduling";
import { formatCompactRange } from "@/lib/scheduleWeek";
import type { Shift } from "@/lib/types";

// One shift in a week cell or a Day view block. Plain "scheduled" style
// until Step 5 adds the status colors. Faded = at another site than the Job
// site filter. `fill` = fills a positioned Day view block (text clipped).
// `timeSuffix` replaces the week view's " (+1)" (Day view: "(cont.)" /
// "(ends next day)").
export function ShiftChip({
  shift,
  nameLabel,
  siteLabel,
  jobLabel,
  faded,
  onClick,
  fill = false,
  timeSuffix,
}: {
  shift: Shift;
  nameLabel: string | null; // short name when the employee column is hidden
  siteLabel: string | null; // site name when "All job sites" (or faded)
  jobLabel: string | null; // "as {Job}" when not their main job
  faded: boolean;
  onClick: (() => void) | null; // null = read-only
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
  const title = [nameLabel, `${time}${suffix}`, ...sub].filter(Boolean).join(" · ");
  const body = (
    <>
      <span className="block truncate font-medium text-gray-950">
        {nameLabel ? `${nameLabel} · ` : ""}
        {time}
        {suffix}
      </span>
      {sub.map((line) => (
        <span key={line} className="block truncate text-gray-600">
          {line}
        </span>
      ))}
    </>
  );
  const cls = `${fill ? "flex h-full flex-col justify-start overflow-hidden" : "block"} w-full rounded-md border border-gray-200 bg-white px-2 py-1 text-left text-xs leading-snug ${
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
      className={`${cls} hover:border-gray-300 hover:shadow-sm`}
    >
      {body}
    </button>
  );
}
