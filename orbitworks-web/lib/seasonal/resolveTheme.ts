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

// Remote Config seasonal_theme = "auto": the holiday whose window has today.
export const AUTO_THEME = "auto";

// The holiday on the calendar today: first match in registry order (see
// lib/seasonal/themes.ts), or null.
export function themeOnDate(now: Date): SeasonalTheme | null {
  return SEASONAL_THEMES.find((t) => isInWindow(t, now)) ?? null;
}

// The one show/hide decision. Anything missing or unknown = no decorations.
// theme "auto" = today's holiday; a holiday id = that holiday, still only
// inside its window.
export function resolveSeasonalTheme(input: {
  companyEnabled: boolean;
  remote: SeasonalRemoteConfig;
  now: Date;
}): SeasonalThemeId | null {
  const { companyEnabled, remote, now } = input;
  if (companyEnabled !== true || remote.enabled !== true) return null;
  if (remote.theme === AUTO_THEME) return themeOnDate(now)?.id ?? null;
  const theme = SEASONAL_THEMES.find((t) => t.id === remote.theme);
  return theme && isInWindow(theme, now) ? theme.id : null;
}
