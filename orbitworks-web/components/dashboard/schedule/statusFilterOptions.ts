import type { StatusFilterKey } from "@/lib/scheduleWeek";
import { STATUS_CHIP, WORKED_CHIP } from "./shiftColors";

// Schedule -> Filters -> Status (12/02): the legend's statuses, in the
// legend's order, with the legend's own colors as swatches.
export const STATUS_FILTER_OPTIONS: { key: StatusFilterKey; label: string; swatch: string }[] = [
  { key: "scheduled", label: "Scheduled", swatch: STATUS_CHIP.scheduled },
  { key: "working", label: "Working now", swatch: STATUS_CHIP.working },
  { key: "done", label: "Done", swatch: STATUS_CHIP.done },
  { key: "earlyIn", label: "Early clock-in", swatch: STATUS_CHIP.earlyIn },
  { key: "late", label: "Late", swatch: STATUS_CHIP.late },
  { key: "leftLate", label: "Left late", swatch: STATUS_CHIP.leftLate },
  { key: "noClockIn", label: "No clock-in", swatch: STATUS_CHIP.noClockIn },
  { key: "notCompleted", label: "Not completed", swatch: STATUS_CHIP.notCompleted },
  { key: "worked", label: "Worked, no shift", swatch: WORKED_CHIP },
  { key: "deleted", label: "Deleted", swatch: STATUS_CHIP.deleted },
];

export const STATUS_FILTER_BY_KEY = new Map(STATUS_FILTER_OPTIONS.map((o) => [o.key, o]));
