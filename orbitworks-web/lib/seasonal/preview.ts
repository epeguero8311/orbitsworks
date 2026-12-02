import type { SeasonalTheme } from "@/lib/types";
import { SEASONAL_THEMES } from "@/lib/seasonal/themes";
import { AUTO_THEME, isInWindow, localDateKey, themeOnDate } from "@/lib/seasonal/resolveTheme";

// Holiday UI PREVIEW - localhost (`next dev`) only. A dashboard URL with
// ?holiday=<id>&date=YYYY-MM-DD fakes the theme and today's date, in place
// of Remote Config (holiday=auto works too: today's holiday). The Holiday UI toggle still applies. Every caller guards
// with process.env.NODE_ENV === "development", so production builds drop it
// (test/seasonalPreview.test.mjs + the build output check in the plan doc).

export interface SeasonalPreview {
  theme: string; // as typed; may be a holiday we don't have
  date: Date; // local noon of the faked day
  dateKey: string; // "YYYY-MM-DD"
}

export type SeasonalPreviewStatus = "shown" | "toggle-off" | "unknown-holiday" | "outside-window" | "no-holiday";

const THEME_ID = /^[a-z0-9-]{1,40}$/;
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

// null = no preview (or a bad holiday/date value). No date = today.
export function parseSeasonalPreview(search: string, nodeEnv: string | undefined, today: Date): SeasonalPreview | null {
  if (nodeEnv !== "development") return null;
  const params = new URLSearchParams(search);
  const theme = params.get("holiday");
  if (!theme || !THEME_ID.test(theme)) return null;
  const rawDate = params.get("date");
  if (rawDate === null) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
    return { theme, date, dateKey: localDateKey(date) };
  }
  const m = DATE_KEY.exec(rawDate);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  // Round trip rejects 2026-02-30 and friends.
  if (localDateKey(date) !== rawDate) return null;
  return { theme, date, dateKey: rawDate };
}

function themeById(id: string): SeasonalTheme | undefined {
  return SEASONAL_THEMES.find((t) => t.id === id);
}

export function seasonalPreviewStatus(preview: SeasonalPreview, companyEnabled: boolean): SeasonalPreviewStatus {
  if (companyEnabled !== true) return "toggle-off";
  if (preview.theme === AUTO_THEME) return themeOnDate(preview.date) ? "shown" : "no-holiday";
  const theme = themeById(preview.theme);
  if (!theme) return "unknown-holiday";
  return isInWindow(theme, preview.date) ? "shown" : "outside-window";
}

const NOT_SHOWN: Record<Exclude<SeasonalPreviewStatus, "shown">, string> = {
  "toggle-off": "Holiday UI is off",
  "unknown-holiday": "no such holiday",
  "no-holiday": "no holiday that day",
  "outside-window": "outside its dates",
};

export function seasonalPreviewLabel(preview: SeasonalPreview, companyEnabled: boolean): string {
  const name =
    preview.theme === AUTO_THEME
      ? `auto${themeOnDate(preview.date) ? ` (${themeOnDate(preview.date)!.label})` : ""}`
      : (themeById(preview.theme)?.label ?? preview.theme);
  const status = seasonalPreviewStatus(preview, companyEnabled);
  const base = `Preview: ${name} on ${preview.dateKey}`;
  return status === "shown" ? base : `${base} - not shown (${NOT_SHOWN[status]})`;
}

// Localhost preview only: &fx=now starts a special effect right away, then
// every special in turn with a short gap (lib/seasonal/effects/scheduler.ts),
// so nobody waits 20-40 s. Needs ?holiday=... too.
export function previewForcesFx(search: string, nodeEnv: string | undefined): boolean {
  if (nodeEnv !== "development") return false;
  const params = new URLSearchParams(search);
  return params.has("holiday") && params.get("fx") === "now";
}
