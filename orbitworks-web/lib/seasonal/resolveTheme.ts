import type { SeasonalRemoteConfig, SeasonalTheme, SeasonalThemeId } from "@/lib/types";
import { SEASONAL_THEMES } from "@/lib/seasonal/themes";

// The browser's local date as "YYYY-MM-DD". Windows are compared as date
// strings, so time of day and DST never move a boundary.
export function localDateKey(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function isInWindow(theme: SeasonalTheme, now: Date): boolean {
  const today = localDateKey(now);
  const year = now.getFullYear();
  // Last year's window too: it may run into January.
  return [year - 1, year].some((y) => {
    const w = theme.windowFor(y);
    return w !== null && today >= w.start && today <= w.end;
  });
}

// The one show/hide decision. Anything missing or unknown = no decorations.
export function resolveSeasonalTheme(input: {
  companyEnabled: boolean;
  remote: SeasonalRemoteConfig;
  now: Date;
}): SeasonalThemeId | null {
  const { companyEnabled, remote, now } = input;
  if (companyEnabled !== true || remote.enabled !== true) return null;
  const theme = SEASONAL_THEMES.find((t) => t.id === remote.theme);
  return theme && isInWindow(theme, now) ? theme.id : null;
}
