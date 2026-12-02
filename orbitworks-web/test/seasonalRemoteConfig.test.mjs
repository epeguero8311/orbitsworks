// Holiday UI step 4 - Remote Config values: defaults, parsing, intervals.
// Plain Node. Run via: node --test test/seasonalRemoteConfig.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const V = await import("../lib/seasonal/remoteConfigValues.ts");
const R = await import("../lib/seasonal/resolveTheme.ts");

const OFF = { enabled: false, theme: "" };

test("defaults are off, with the two agreed keys", () => {
  assert.deepEqual(V.SEASONAL_RC_DEFAULTS, { seasonal_enabled: false, seasonal_theme: "" });
  assert.deepEqual(V.SEASONAL_REMOTE_OFF, OFF);
  // Defaults never show anything, on any date.
  for (const m of [1, 6, 12]) {
    assert.equal(R.resolveSeasonalTheme({ companyEnabled: true, remote: V.SEASONAL_REMOTE_OFF, now: new Date(2026, m - 1, 10) }), null);
  }
});

test("only the exact string true turns it on", () => {
  assert.deepEqual(V.parseSeasonalRemote({ enabled: "true", theme: "christmas" }), { enabled: true, theme: "christmas" });
  for (const enabled of ["false", "TRUE", "1", "yes", "on", "", true, undefined, null]) {
    assert.equal(V.parseSeasonalRemote({ enabled, theme: "christmas" }).enabled, false, String(enabled));
  }
});

test("a bad theme value = off", () => {
  for (const theme of [undefined, null, 5, {}, "x".repeat(41)]) {
    assert.deepEqual(V.parseSeasonalRemote({ enabled: "true", theme }), OFF);
  }
  assert.deepEqual(V.parseSeasonalRemote({ enabled: "true", theme: "" }), { enabled: true, theme: "" });
});

test("timing: 0 on localhost, 1 hour elsewhere, 5 s timeout, hourly recheck", () => {
  assert.equal(V.seasonalFetchIntervalMs("development"), 0);
  assert.equal(V.seasonalFetchIntervalMs("production"), 3_600_000);
  assert.equal(V.seasonalFetchIntervalMs(undefined), 3_600_000);
  assert.equal(V.SEASONAL_FETCH_TIMEOUT_MS, 5_000);
  assert.equal(V.SEASONAL_RECHECK_MS, 3_600_000);
});

test("the Remote Config SDK is only loaded on first use (never a static import)", () => {
  const src = readFileSync(new URL("../lib/firebase/remoteConfig.ts", import.meta.url), "utf8");
  assert.match(src, /await import\("firebase\/remote-config"\)/);
  assert.doesNotMatch(src, /^import (?!type)[^;]*"firebase\/remote-config"/m);
});
