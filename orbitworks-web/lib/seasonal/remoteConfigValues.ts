import type { SeasonalRemoteConfig } from "@/lib/types";
import { seasonalRemoteConfigSchema } from "@/lib/validators/seasonal";

// Holiday UI: the two Remote Config values and how often they are checked
// (docs/holiday-ui-plan.md decision 4). Pure, so tests run it under Node;
// the Firebase part is lib/firebase/remoteConfig.ts.

export const SEASONAL_RC_KEYS = {
  enabled: "seasonal_enabled",
  theme: "seasonal_theme",
} as const;

// In-code defaults: used until a fetch works, and when none ever has.
export const SEASONAL_RC_DEFAULTS = {
  [SEASONAL_RC_KEYS.enabled]: false,
  [SEASONAL_RC_KEYS.theme]: "",
};

export const SEASONAL_REMOTE_OFF: SeasonalRemoteConfig = { enabled: false, theme: "" };

export const SEASONAL_FETCH_TIMEOUT_MS = 5_000;
// How often an open dashboard checks again.
export const SEASONAL_RECHECK_MS = 60 * 60 * 1000;

// How old a cached value may be before a real fetch: 0 on localhost
// (`next dev`), 1 hour everywhere else.
export function seasonalFetchIntervalMs(nodeEnv: string | undefined): number {
  return nodeEnv === "development" ? 0 : 60 * 60 * 1000;
}

// Raw Remote Config strings -> values. Only the exact string "true" turns it
// on; anything bad = off.
export function parseSeasonalRemote(raw: { enabled: unknown; theme: unknown }): SeasonalRemoteConfig {
  const parsed = seasonalRemoteConfigSchema.safeParse({ enabled: raw.enabled === "true", theme: raw.theme });
  return parsed.success ? parsed.data : SEASONAL_REMOTE_OFF;
}
