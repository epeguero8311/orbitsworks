import type { SeasonalWindow } from "@/lib/types";
import { LUNAR_NEW_YEAR, addDays, dateKey, easterSunday, thanksgiving } from "@/lib/seasonal/holidayDates";

// Holiday UI: the date window for every holiday on the calendar
// (docs/holiday-ui-plan.md "Holiday date windows"). NOT the registry: a
// holiday shows nothing until it gets a lib/seasonal/themes.ts entry, which
// then uses its window from here (test/holidayWindows.test.mjs checks they
// match). Each returns the window that STARTS in that year, or null when
// the year isn't covered (the Lunar New Year table).

const fixed = (startMonth: number, startDay: number, endMonth: number, endDay: number, endsNextYear = false) =>
  (year: number): SeasonalWindow => ({
    start: dateKey(year, startMonth, startDay),
    end: dateKey(endsNextYear ? year + 1 : year, endMonth, endDay),
  });

const fromTable = (table: Readonly<Record<number, string>>, before: number, after: number) =>
  (year: number): SeasonalWindow | null => {
    const day = table[year];
    return day ? { start: addDays(day, -before), end: addDays(day, after) } : null;
  };

export const PLANNED_WINDOWS: Readonly<Record<string, (year: number) => SeasonalWindow | null>> = {
  "new-year": fixed(12, 31, 1, 2, true), // Dec 31 - Jan 2
  "lunar-new-year": fromTable(LUNAR_NEW_YEAR, 0, 2), // day 1 - day 3
  valentines: fixed(2, 13, 2, 15),
  "st-patricks": fixed(3, 16, 3, 18),
  easter: (year) => ({ start: addDays(easterSunday(year), -2), end: easterSunday(year) }), // Good Friday - Easter Sunday
  "cinco-de-mayo": fixed(5, 5, 5, 5),
  "independence-day": fixed(7, 3, 7, 5),
  halloween: fixed(10, 29, 10, 31),
  "dia-de-los-muertos": fixed(11, 1, 11, 2),
  thanksgiving: (year) => ({ start: thanksgiving(year), end: addDays(thanksgiving(year), 2) }), // Thu - Sat
  christmas: fixed(12, 1, 12, 26),
};
