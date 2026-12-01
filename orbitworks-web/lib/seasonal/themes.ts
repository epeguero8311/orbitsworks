import type { SeasonalTheme } from "@/lib/types";

// Holiday UI theme registry (docs/holiday-ui-plan.md): every theme we
// support. Pure (no React, no Firebase), so tests run it under plain Node.
export const SEASONAL_THEMES: readonly SeasonalTheme[] = [
  {
    id: "christmas",
    label: "Christmas",
    windowFor: (year) => ({ start: `${year}-12-01`, end: `${year}-12-26` }),
  },
];
