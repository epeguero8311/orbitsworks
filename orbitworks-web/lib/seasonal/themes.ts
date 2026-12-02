import type { SeasonalTheme } from "@/lib/types";
import { PLANNED_WINDOWS } from "@/lib/seasonal/plannedWindows";

// Holiday UI theme registry (docs/holiday-ui-plan.md): every theme we
// support. Pure (no React, no Firebase), so tests run it under plain Node.
//
// ORDER MATTERS for seasonal_theme = "auto": it shows the FIRST theme whose
// window has today. Only overlap 2026-2035: Lunar New Year and Valentine's Day
// (2029, 2032) - Valentine's is listed first on purpose, so it wins shared
// days (Emilio, 2026-12-02).
export const SEASONAL_THEMES: readonly SeasonalTheme[] = [
  {
    id: "christmas",
    label: "Christmas",
    windowFor: (year) => ({ start: `${year}-12-01`, end: `${year}-12-26` }),
  },
  { id: "new-year", label: "New Year's", windowFor: PLANNED_WINDOWS["new-year"] },
  { id: "valentines", label: "Valentine's Day", windowFor: PLANNED_WINDOWS["valentines"] },
  { id: "lunar-new-year", label: "Lunar New Year", windowFor: PLANNED_WINDOWS["lunar-new-year"] },
  { id: "st-patricks", label: "St. Patrick's Day", windowFor: PLANNED_WINDOWS["st-patricks"] },
  { id: "easter", label: "Easter", windowFor: PLANNED_WINDOWS["easter"] },
  { id: "cinco-de-mayo", label: "Cinco de Mayo", windowFor: PLANNED_WINDOWS["cinco-de-mayo"] },
  { id: "independence-day", label: "Independence Day", windowFor: PLANNED_WINDOWS["independence-day"] },
  { id: "halloween", label: "Halloween", windowFor: PLANNED_WINDOWS["halloween"] },
  { id: "dia-de-los-muertos", label: "Dia de los Muertos", windowFor: PLANNED_WINDOWS["dia-de-los-muertos"] },
  { id: "thanksgiving", label: "Thanksgiving", windowFor: PLANNED_WINDOWS["thanksgiving"] },
];
