import { z } from "zod";

// Holiday UI (docs/holiday-ui-plan.md): the Settings > General > Extras
// toggle (top-level company field holidayUiEnabled, default OFF).
// firestore.rules checks it again (validCompanyHolidayUi).
export const holidayUiEnabledSchema = z.boolean();

// Remote Config seasonal_enabled + seasonal_theme, after reading them
// (lib/seasonal/remoteConfigValues.ts parseSeasonalRemote).
export const seasonalRemoteConfigSchema = z.strictObject({
  enabled: z.boolean(),
  theme: z.string().max(40),
});
