// The ONE place for Schedule status colors. The Colors legend
// (ScheduleColorsInfo) is the source of truth: the legend, week chips, Day
// view blocks, the dashed "worked, no shift" chip and the Edit shift modal's
// clock-in pill all read these classes. Don't write status colors anywhere
// else (test/scheduleColors.test.mjs checks it).
//
// Each STATUS_CHIP entry = border + background + main text color, so text
// stays readable on every color (white on the solid blue and the dark gray
// stripes). STATUS_SUB = the smaller second-line text on that color.
import type { ShiftStatusKind } from "@/lib/scheduleStatus";

// Full class strings only (Tailwind finds classes by scanning the source;
// "a" + "b" of two literals is fine, a template string is not).
// Good = solid (Working now #3b6fe0 with white text = 4.6:1, Done green).
// Bad = its own color + STRIPES (12/02): one shared pattern, each status
// only sets the stripe color (--stripe, one step darker than its
// background). Text: gray-950 on the light ones, gray-100 on the dark gray
// Deleted stripes (>= 7:1).
export const STRIPES = "bg-[image:repeating-linear-gradient(135deg,var(--stripe)_0_6px,transparent_6px_12px)]";

// Early/late (12/06): every status its own strong color - Scheduled = sky
// outline, Early clock-in = orange (striped, the whole shift), Left late =
// pink (striped). Deleted stays dark gray, Hidden neutral (not a status).
export const STATUS_CHIP: Record<ShiftStatusKind, string> = {
  scheduled: "border-sky-500 bg-sky-50 text-gray-950",
  working: "border-[#3b6fe0] bg-[#3b6fe0] text-white",
  earlyIn: "border-orange-500 bg-orange-100 [--stripe:var(--color-orange-200)] text-gray-950 " + STRIPES,
  late: "border-yellow-400 bg-yellow-100 [--stripe:var(--color-yellow-200)] text-gray-950 " + STRIPES,
  leftLate: "border-pink-400 bg-pink-100 [--stripe:var(--color-pink-200)] text-gray-950 " + STRIPES,
  noClockIn: "border-red-300 bg-red-100 [--stripe:var(--color-red-200)] text-gray-950 " + STRIPES,
  notCompleted: "border-purple-300 bg-purple-100 [--stripe:var(--color-purple-200)] text-gray-950 " + STRIPES,
  done: "border-green-300 bg-green-100 text-gray-950",
  // Not in the legend: a site-limited admin's other-site shift (neutral).
  hidden: "border-gray-200 bg-gray-100 text-gray-950",
  deleted: "border-gray-700 bg-gray-700 [--stripe:var(--color-gray-600)] text-gray-100 " + STRIPES,
};

export const STATUS_SUB: Record<ShiftStatusKind, string> = {
  scheduled: "text-gray-600",
  working: "text-white",
  earlyIn: "text-gray-700",
  late: "text-gray-700",
  leftLate: "text-gray-700",
  noClockIn: "text-gray-700",
  notCompleted: "text-gray-700",
  done: "text-gray-700",
  hidden: "text-gray-600",
  deleted: "text-gray-200",
};

export const WORKED_CHIP = "border-dashed border-teal-500 bg-teal-50";

// Not a status: the clock data hasn't loaded yet.
export const PLAIN_CHIP = "border-gray-200 bg-white text-gray-950";
export const PLAIN_SUB = "text-gray-600";

// Not a status: at another site than the Job site filter = the chip's own
// status color, faded.
export const FADED_CHIP = "opacity-50";

// The pulsing dot of a late / early shift that is still being worked (dark
// enough to show on the yellow and orange chips).
export const LATE_DOT = { ping: "bg-amber-500", dot: "bg-amber-700" };

export function statusChip(kind: ShiftStatusKind | null | undefined): string {
  return kind ? STATUS_CHIP[kind] : PLAIN_CHIP;
}

export function statusSub(kind: ShiftStatusKind | null | undefined): string {
  return kind ? STATUS_SUB[kind] : PLAIN_SUB;
}
