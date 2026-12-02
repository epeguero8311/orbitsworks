// Holiday UI step 3 - Settings > General > Extras: unsaved dot, search entry,
// validator. Plain Node. Run via: node --test test/holidayUiSettings.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { computeDirtyTabs } = await import("../lib/settingsDirtyTabs.ts");
const { searchSettings, SETTINGS_SEARCH_INDEX } = await import("../lib/settingsSearchIndex.ts");
const { holidayUiEnabledSchema } = await import("../lib/validators/seasonal.ts");

const snapshot = (over = {}) => ({
  companyName: "Co",
  businessOpen: "08:00",
  businessClose: "17:00",
  otThreshold: "40",
  otMultiplier: "1.5",
  overtime: {},
  tipsEnabled: false,
  attendanceRules: { gracePeriodMinutes: 0, requireOverrideReason: true },
  alerts: {},
  appSettings: {},
  exportSettings: {},
  faceVerification: { alertsEnabled: true },
  autoClockOut: { enabled: false, maxWorkedHours: 12 },
  schedulingSettings: { noClockInAfterMin: 15, dayViewOpensAtMin: 480, minRestHours: 8, maxDayHours: 12 },
  holidayUiEnabled: false,
  ...over,
});

test("toggling Holiday UI dots General only; toggling back clears it", () => {
  const original = snapshot();
  assert.deepEqual([...computeDirtyTabs(snapshot({ holidayUiEnabled: true }), original, false)], ["general"]);
  assert.deepEqual([...computeDirtyTabs(snapshot(), original, false)], []);
});

test("search finds Holiday UI on General, and the row carries its anchor id", () => {
  for (const q of ["holiday", "christmas", "extras", "decorations"]) {
    assert.ok(searchSettings(q).some((e) => e.id === "holiday-ui" && e.tab === "general"), q);
  }
  assert.equal(SETTINGS_SEARCH_INDEX.filter((e) => e.id === "holiday-ui").length, 1);
  const card = readFileSync(new URL("../components/dashboard/settings/ExtrasCard.tsx", import.meta.url), "utf8");
  assert.match(card, /id="holiday-ui"/);
});

test("validator: bool only", () => {
  assert.equal(holidayUiEnabledSchema.safeParse(true).success, true);
  assert.equal(holidayUiEnabledSchema.safeParse(false).success, true);
  for (const bad of ["true", 1, null, undefined]) assert.equal(holidayUiEnabledSchema.safeParse(bad).success, false);
});

test("Settings save writes holidayUiEnabled only when it changed", () => {
  const src = readFileSync(new URL("../lib/hooks/useSettingsPage.ts", import.meta.url), "utf8");
  assert.match(src, /holidayUiParsed\.data !== originalSnapshot\.holidayUiEnabled/);
  assert.doesNotMatch(src, /^\s*holidayUiEnabled: holidayUiEnabled,?$/m);
});
