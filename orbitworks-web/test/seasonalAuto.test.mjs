// Holiday UI: Remote Config seasonal_theme = "auto" (today's holiday) and how
// it sits with seasonal_enabled, a forced holiday id and the preview.
// Plain Node. Run via: node --test test/seasonalAuto.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const R = await import("../lib/seasonal/resolveTheme.ts");
const P = await import("../lib/seasonal/preview.ts");
const { SEASONAL_THEMES } = await import("../lib/seasonal/themes.ts");

const day = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};
const show = (theme, key, over = {}) =>
  R.resolveSeasonalTheme({ companyEnabled: true, remote: { enabled: true, theme }, now: day(key), ...over });

test("auto picks the holiday whose window has today", () => {
  const cases = {
    "2027-01-01": "new-year",
    "2027-02-07": "lunar-new-year",
    "2027-02-14": "valentines",
    "2027-03-17": "st-patricks",
    "2027-03-26": "easter",
    "2027-05-05": "cinco-de-mayo",
    "2027-07-04": "independence-day",
    "2027-10-31": "halloween",
    "2027-11-01": "dia-de-los-muertos",
    "2027-11-26": "thanksgiving",
    "2026-12-01": "christmas",
    "2026-12-26": "christmas",
    "2026-12-31": "new-year",
  };
  for (const [key, id] of Object.entries(cases)) assert.equal(show("auto", key), id, key);
});

test("auto: no holiday today = nothing", () => {
  for (const key of ["2026-12-27", "2026-12-30", "2027-01-03", "2027-06-15", "2027-09-01", "2027-11-03"]) {
    assert.equal(show("auto", key), null, key);
  }
});

test("seasonal_enabled = false still turns everything off; the company toggle too", () => {
  assert.equal(R.resolveSeasonalTheme({ companyEnabled: true, remote: { enabled: false, theme: "auto" }, now: day("2026-12-10") }), null);
  assert.equal(show("auto", "2026-12-10", { companyEnabled: false }), null);
  assert.equal(R.resolveSeasonalTheme({ companyEnabled: true, remote: { enabled: false, theme: "christmas" }, now: day("2026-12-10") }), null);
});

test("a holiday id still forces that holiday, only inside its window", () => {
  assert.equal(show("halloween", "2027-10-30"), "halloween");
  assert.equal(show("halloween", "2027-11-01"), null); // Dia de los Muertos day: forced Halloween shows nothing
  assert.equal(show("christmas", "2027-07-04"), null);
  for (const bad of ["Auto", "AUTO", " auto", "automatic", ""]) assert.equal(show(bad, "2026-12-10"), null, bad);
});

test("Lunar New Year / Valentine's overlap (2029, 2032): Valentine's wins shared days", () => {
  assert.equal(show("auto", "2029-02-13"), "valentines");
  assert.equal(show("auto", "2029-02-15"), "valentines");
  assert.equal(show("auto", "2032-02-11"), "lunar-new-year");
  assert.equal(show("auto", "2032-02-12"), "lunar-new-year");
  assert.equal(show("auto", "2032-02-13"), "valentines");
  // Forcing Lunar New Year still works on a shared day.
  assert.equal(show("lunar-new-year", "2029-02-14"), "lunar-new-year");
});

test("every day 2026-2035: at most one holiday, except the known Lunar/Valentine's days", () => {
  const known = new Set(["2029-02-13", "2029-02-14", "2029-02-15", "2032-02-13"]);
  for (let t = new Date(2026, 0, 1, 12); t.getFullYear() <= 2035; t.setDate(t.getDate() + 1)) {
    const key = R.localDateKey(t);
    const hits = SEASONAL_THEMES.filter((th) => R.isInWindow(th, t)).map((th) => th.id);
    if (known.has(key)) assert.deepEqual(hits.sort(), ["lunar-new-year", "valentines"], key);
    else assert.ok(hits.length <= 1, `${key}: ${hits}`);
  }
});

test("preview: ?holiday=auto shows today's holiday, or says why not", () => {
  const p = (q) => P.parseSeasonalPreview(q, "development", new Date(2026, 11, 2));
  const hall = p("?holiday=auto&date=2027-10-31");
  assert.equal(P.seasonalPreviewStatus(hall, true), "shown");
  assert.equal(P.seasonalPreviewLabel(hall, true), "Preview: auto (Halloween) on 2027-10-31");
  const none = p("?holiday=auto&date=2027-06-15");
  assert.equal(P.seasonalPreviewStatus(none, true), "no-holiday");
  assert.equal(P.seasonalPreviewLabel(none, true), "Preview: auto on 2027-06-15 - not shown (no holiday that day)");
  assert.equal(P.seasonalPreviewStatus(hall, false), "toggle-off");
});
