// The ONE place for Schedule status colors. The Colors legend
// (ScheduleColorsInfo) is the source of truth: the legend, week chips, Day
// view blocks, the dashed "worked, no shift" chip and the Edit shift modal's
// clock-in pill all read these classes. Don't write status colors anywhere
// else (test/scheduling.test.mjs checks it).
import type { ShiftStatusKind } from "@/lib/scheduleStatus";

export const STATUS_CHIP: Record<ShiftStatusKind, string> = {
  scheduled: "border-green-200 bg-green-50",
  working: "border-blue-200 bg-blue-50",
  late: "border-orange-200 bg-orange-50",
  noClockIn: "border-red-200 bg-red-50",
  done: "border-gray-200 bg-gray-50",
  // Not in the legend: a site-limited admin's other-site shift (neutral).
  hidden: "border-gray-200 bg-gray-100",
};

export const WORKED_CHIP = "border-dashed border-gray-300 bg-white";

// Not a status: the clock data hasn't loaded yet.
export const PLAIN_CHIP = "border-gray-200 bg-white";

// Not a status: at another site than the Job site filter = the chip's own
// status color, faded.
export const FADED_CHIP = "opacity-50";

// The pulsing dot of a late shift that is still being worked.
export const LATE_DOT = { ping: "bg-orange-400", dot: "bg-orange-500" };

export function statusChip(kind: ShiftStatusKind | null | undefined): string {
  return kind ? STATUS_CHIP[kind] : PLAIN_CHIP;
}
