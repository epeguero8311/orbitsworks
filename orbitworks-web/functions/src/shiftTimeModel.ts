// GENERATED COPY of lib/shiftTime.ts (website) - keep the two identical.
// test/shiftMatch.test.mjs checks they match. Edit both together.
// Scheduling V1 Step 6: shift times for the server's punch -> shift match.
// Scheduling V1 (docs/scheduling-v1-plan.md): shift wall-clock times in the
// company time zone -> epoch ms. NO imports on purpose: Step 6 copies this
// file unchanged into functions/src/shiftTimeModel.ts so the server matches
// punches to shifts with exactly the same math as the website
// (test/shiftMatch.test.mjs checks both copies). Same two-pass offset math
// as companyLocalToIso in lib/joinCodes/time.ts (DST-safe).

const DAY_MIN = 1440;
const DAY_MS = 86_400_000;

function tzOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

// "YYYY-MM-DD" + n days (calendar math, no time zone).
export function shiftAddDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

// A wall-clock time in the company time zone -> epoch ms. `minutes` may be
// >= 1440 (an overnight end = the next day). NaN for a bad day.
export function zonedMs(day: string, minutes: number, timeZone: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(minutes)) return NaN;
  const d = shiftAddDays(day, Math.floor(minutes / DAY_MIN));
  const mins = ((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const [y, mo, da] = d.split("-").map(Number);
  const wall = Date.UTC(y, mo - 1, da, Math.floor(mins / 60), mins % 60);
  let utc = wall - tzOffsetMs(wall, timeZone);
  // Second pass settles the DST-boundary case.
  utc = wall - tzOffsetMs(utc, timeZone);
  return utc;
}

// yyyy-mm-dd of `ms` in `timeZone`.
export function zonedDayKey(ms: number, timeZone: string): string {
  return new Date(ms + tzOffsetMs(ms, timeZone)).toISOString().slice(0, 10);
}
