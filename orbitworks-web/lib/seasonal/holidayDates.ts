// Holiday UI: date helpers for moving holidays. Pure, plain Node testable.
// Dates are "YYYY-MM-DD" strings (calendar days, no time zone).

export function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Calendar math in UTC so DST never shifts a day.
export function addDays(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return dateKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// Western (Gregorian) Easter Sunday - the anonymous Gregorian algorithm.
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return dateKey(year, month, day);
}

// The nth weekday of a month (weekday 0 = Sunday ... 6 = Saturday).
export function nthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return dateKey(year, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
}

// US Thanksgiving: 4th Thursday of November.
export function thanksgiving(year: number): string {
  return nthWeekdayOfMonth(year, 11, 4, 4);
}

// Lunar New Year (day 1): fixed table (no formula), checked against multiple
// calendar sources on 2026-12-01. A year missing here = no window that year;
// extend the table before it runs out.
export const LUNAR_NEW_YEAR: Readonly<Record<number, string>> = {
  2027: "2027-02-06",
  2028: "2028-01-26",
  2029: "2029-02-13",
  2030: "2030-02-03",
  2031: "2031-01-23",
  2032: "2032-02-11",
  2033: "2033-01-31",
  2034: "2034-02-19",
  2035: "2035-02-08",
};
