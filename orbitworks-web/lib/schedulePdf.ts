// Scheduling V1 Step 8 (docs/scheduling-v1-plan.md): what goes in the two
// schedule PDFs. Pure - no React, no jsPDF, no Firebase - so plain Node tests
// cover it; lib/schedulePdfDraw.ts only draws the result. Planned schedule
// only: no pay rates, no clock-ins, no status colors.
import { BREAK_LABELS, formatDay, formatHours, formatMinutes, nowInZone, scheduledMinutes, shiftMinutes, weekDays } from "@/lib/scheduling";
import { formatCompactRange, groupRows, mainTitle, otherJobLabel, weekRangeLabel, type WeekEmployee, type WeekShift } from "@/lib/scheduleWeek";
import { dayLabel } from "@/lib/scheduleDay";
import type { ShiftBreakMinutes } from "@/lib/types";

const DAY_MIN = 1440;

export type PdfShift = Omit<WeekShift, "breakMin"> & { breakMin: ShiftBreakMinutes };
export type PdfSite = { id: string; name: string; active: boolean };
export type PdfOption = { id: string; name: string };

// Cells: "\n" = a new line inside the cell.
export type PdfRow = { kind: "group"; text: string } | { kind: "row" | "total"; cells: string[] };

export type SchedulePdf = {
  orientation: "landscape" | "portrait";
  fileName: string;
  left: string[]; // name, (main job title), week
  right: string[]; // company, printed date
  columns: string[];
  rows: PdfRow[];
  note: string | null;
};

export type SchedulePdfInput = {
  weekStart: string;
  shifts: PdfShift[]; // anything loaded; filtered to the week here
  employees: WeekEmployee[];
  sites: PdfSite[];
  jobName: (id: string) => string | undefined;
  companyName: string | null;
  timeZone: string;
  nowMs: number;
};

// ---- ASCII ----

const SPECIAL: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "‛": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "‟": '"',
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "–": "-",
  "—": "-",
  "―": "-",
  "−": "-",
  "…": "...",
  "ø": "o",
  "Ø": "O",
  "ł": "l",
  "Ł": "L",
  "ß": "ss",
  "ẞ": "SS",
  "æ": "ae",
  "Æ": "AE",
  "œ": "oe",
  "Œ": "OE",
  "đ": "d",
  "Đ": "D",
  "ð": "d",
  "Ð": "D",
  "þ": "th",
  "Þ": "Th",
  "ı": "i",
};

// The default jsPDF fonts only draw plain text: accents become plain
// letters, typographic signs their plain form, anything else "?". Every
// string in a PDF goes through here.
export function toAscii(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .normalize("NFC") // other scripts: back to one "?" per letter
    .replace(/[­​-‍⁠﻿]/g, "") // invisible
    .replace(/[^\x20-\x7E]/gu, (c) => SPECIAL[c] ?? (/[\s\p{Cc}]/u.test(c) ? " " : "?"))
    .replace(/ +/g, " ")
    .trim();
}

const NAME_MAX = 60;

// "Gilded Oyster" -> "Gilded-Oyster_week-of_Nov-30.pdf".
export function pdfFileName(name: string, weekStart: string, fallback: string): string {
  const trimEnds = (s: string) => s.replace(/^[-. ]+|[-. ]+$/g, "");
  const part = trimEnds(
    toAscii(name)
      .replace(/[<>:"/\\|?*]/g, "") // Windows refuses these
      .replace(/[ -]+/g, "-")
  ).slice(0, NAME_MAX);
  const day = formatDay(weekStart).split(", ")[1].replace(" ", "-");
  return `${trimEnds(part) || fallback}_week-of_${day}.pdf`;
}

// ---- the week's shifts ----

type WeekInput = Pick<SchedulePdfInput, "weekStart" | "shifts" | "employees">;

// A shift belongs to the day it starts. Shifts of an employee no longer in
// the list are left out, like on the grid.
function weekOnly(input: WeekInput): PdfShift[] {
  const days = new Set(weekDays(input.weekStart));
  const known = new Set(input.employees.map((e) => e.id));
  return input.shifts.filter((s) => days.has(s.day) && known.has(s.employeeId)).sort((a, b) => a.start - b.start || a.end - b.end);
}

const byName = (a: PdfOption, b: PdfOption) => a.name.localeCompare(b.name);
const option = ({ id, name }: PdfOption): PdfOption => ({ id, name });

// Location picker: active sites + any site with shifts that week; `keep` =
// the preselected / chosen one, listed even with no shifts.
export function locationOptions(input: WeekInput & Pick<SchedulePdfInput, "sites">, keep: string[] = []): PdfOption[] {
  const used = new Set([...weekOnly(input).map((s) => s.siteId), ...keep]);
  return input.sites
    .filter((s) => s.active || used.has(s.id))
    .map(option)
    .sort(byName);
}

// Employee picker: people with at least one shift that week + `keep`.
export function employeeOptions(input: WeekInput, keep: string[] = []): PdfOption[] {
  const used = new Set([...weekOnly(input).map((s) => s.employeeId), ...keep]);
  return input.employees
    .filter((e) => used.has(e.id))
    .map(option)
    .sort(byName);
}

export type PdfKind = "location" | "employee";

// Why Download is disabled for this choice; "" = it isn't (or nothing is
// picked yet and there is something to pick).
export function emptyText(input: WeekInput & Pick<SchedulePdfInput, "sites">, kind: PdfKind, id: string): string {
  const shifts = weekOnly(input);
  if (kind === "location") {
    const site = input.sites.find((s) => s.id === id);
    return site && !shifts.some((s) => s.siteId === id) ? `No one is scheduled at ${site.name} this week` : "";
  }
  const employee = input.employees.find((e) => e.id === id);
  if (employee) return shifts.some((s) => s.employeeId === id) ? "" : `${employee.name} has no shifts this week`;
  return shifts.length === 0 ? "No one is scheduled this week" : "";
}

// ---- the PDFs ----

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

function rightLines(input: SchedulePdfInput): string[] {
  const printed = dayLabel(nowInZone(input.nowMs, input.timeZone).day).slice(5); // no weekday
  return [input.companyName ?? "", `Printed: ${printed}`].map(toAscii).filter(Boolean);
}

const weekLine = (days: string[]) => toAscii(`Week of ${weekRangeLabel(days[0], days[6])}`);

// One location, only the people scheduled there that week, only that
// location's shifts. Landscape.
export function buildLocationPdf(input: SchedulePdfInput, siteId: string): SchedulePdf {
  const days = weekDays(input.weekStart);
  const site = input.sites.find((s) => s.id === siteId)?.name ?? "Unknown site";
  const byEmployee = new Map<string, PdfShift[]>();
  for (const s of weekOnly(input)) {
    if (s.siteId !== siteId) continue;
    if (!byEmployee.has(s.employeeId)) byEmployee.set(s.employeeId, []);
    byEmployee.get(s.employeeId)!.push(s);
  }
  const cell = (s: PdfShift, e: WeekEmployee) => {
    const job = otherJobLabel(s, e, input.jobName);
    return [
      formatCompactRange(s),
      s.end > DAY_MIN ? "(next day)" : "",
      s.breakMin ? `${BREAK_LABELS[s.breakMin]} break` : "",
      job ? `as ${job}` : "",
    ]
      .filter(Boolean)
      .map(toAscii)
      .join("\n");
  };

  const rows: PdfRow[] = [];
  // Hours are per person: scheduledMinutes would merge different people.
  const dayTotals = days.map(() => 0);
  let weekTotal = 0;
  const people = input.employees.filter((e) => byEmployee.has(e.id));
  for (const g of groupRows(people, (e) => mainTitle(e, input.jobName))) {
    rows.push({ kind: "group", text: toAscii(g.name) });
    for (const e of g.employees) {
      const mine = byEmployee.get(e.id)!;
      const perDay = days.map((d) => mine.filter((s) => s.day === d));
      perDay.forEach((list, i) => {
        dayTotals[i] += scheduledMinutes(list);
      });
      const minutes = scheduledMinutes(mine);
      weekTotal += minutes;
      rows.push({
        kind: "row",
        cells: [toAscii(e.name), ...perDay.map((list) => list.map((s) => cell(s, e)).join("\n")), formatHours(minutes)],
      });
    }
  }
  rows.push({ kind: "total", cells: ["Total", ...dayTotals.map(formatHours), formatHours(weekTotal)] });

  return {
    orientation: "landscape",
    fileName: pdfFileName(site, input.weekStart, "location"),
    left: [toAscii(site), weekLine(days)],
    right: rightLines(input),
    columns: ["Employee", ...days.map((d) => formatDay(d).replace(",", "")), "Hours"],
    rows,
    note: sum(dayTotals) > weekTotal ? "Overlapping time is counted once, so the day totals add up to more than the week total." : null,
  };
}

// One person's shifts at every location, day by day. Portrait.
export function buildEmployeePdf(input: SchedulePdfInput, employeeId: string): SchedulePdf {
  const days = weekDays(input.weekStart);
  const employee = input.employees.find((e) => e.id === employeeId);
  const title = employee ? mainTitle(employee, input.jobName) : null;
  const siteName = new Map(input.sites.map((s) => [s.id, s.name]));
  const mine = weekOnly(input).filter((s) => s.employeeId === employeeId);

  const rows: PdfRow[] = [];
  for (const d of days) {
    const list = mine.filter((s) => s.day === d);
    if (list.length === 0) rows.push({ kind: "row", cells: [formatDay(d), "Off", "", "", "", "", ""] });
    for (const s of list) {
      const job = employee ? otherJobLabel(s, employee, input.jobName) : null;
      rows.push({
        kind: "row",
        cells: [
          formatDay(d),
          siteName.get(s.siteId) ?? "Unknown site",
          job ? `as ${job}` : (title ?? "-"),
          formatMinutes(s.start),
          `${formatMinutes(s.end)}${s.end > DAY_MIN ? " (next day)" : ""}`,
          BREAK_LABELS[s.breakMin],
          formatHours(shiftMinutes(s)),
        ].map(toAscii),
      });
    }
  }
  const total = scheduledMinutes(mine);
  rows.push({ kind: "total", cells: ["Total", "", "", "", "", "", formatHours(total)] });

  const name = employee?.name ?? "Unknown employee";
  return {
    orientation: "portrait",
    fileName: pdfFileName(name, input.weekStart, "employee"),
    left: [toAscii(name), ...(title ? [toAscii(title)] : []), weekLine(days)],
    right: rightLines(input),
    columns: ["Day", "Location", "Job", "Start", "End", "Break", "Hours"],
    rows,
    note: sum(mine.map(shiftMinutes)) > total ? "Overlapping time is counted once, so the rows add up to more than the total." : null,
  };
}
