// Holiday UI step 1 - theme registry, date windows, show/hide decision.
// Plain Node. Run via: node --test test/seasonalTheme.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { SEASONAL_THEMES } = await import("../lib/seasonal/themes.ts");
const R = await import("../lib/seasonal/resolveTheme.ts");

// Local time, like the browser.
const at = (y, m, d, h = 12, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s);
const ON = { enabled: true, theme: "christmas" };
const show = (over = {}) =>
  R.resolveSeasonalTheme({ companyEnabled: true, remote: ON, now: at(2026, 12, 10), ...over });

test("registry: unique ids, valid windows, Christmas in it", () => {
  const ids = SEASONAL_THEMES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const t of SEASONAL_THEMES) {
    for (let y = 2024; y <= 2040; y++) {
      const w = t.windowFor(y);
      if (w === null) continue; // a lunar table year it can't tell
      assert.match(w.start, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(w.end, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(w.start <= w.end);
      assert.equal(w.start.slice(0, 4), String(y));
    }
  }
  assert.ok(ids.includes("christmas"));
});

test("localDateKey uses the local date", () => {
  assert.equal(R.localDateKey(at(2026, 1, 5, 0, 0)), "2026-01-05");
  assert.equal(R.localDateKey(at(2026, 12, 31, 23, 59, 59)), "2026-12-31");
});

test("Christmas = Dec 1 00:00 to Dec 26 23:59:59", () => {
  assert.equal(show({ now: at(2026, 11, 30, 23, 59, 59) }), null);
  assert.equal(show({ now: at(2026, 12, 1, 0, 0) }), "christmas");
  assert.equal(show({ now: at(2026, 12, 26, 23, 59, 59) }), "christmas");
  assert.equal(show({ now: at(2026, 12, 27, 0, 0) }), null);
  assert.equal(show({ now: at(2027, 12, 1) }), "christmas");
});

test("a window that runs into the new year (made-up theme)", () => {
  const theme = { id: "x", label: "X", windowFor: (y) => ({ start: `${y}-12-30`, end: `${y + 1}-01-01` }) };
  assert.equal(R.isInWindow(theme, at(2026, 12, 29, 23, 59, 59)), false);
  assert.equal(R.isInWindow(theme, at(2026, 12, 30, 0, 0)), true);
  assert.equal(R.isInWindow(theme, at(2027, 1, 1, 23, 59, 59)), true);
  assert.equal(R.isInWindow(theme, at(2027, 1, 2, 0, 0)), false);
});

test("shows only with toggle ON + enabled + matching theme + in window", () => {
  assert.equal(show(), "christmas");
  assert.equal(show({ companyEnabled: false }), null);
  assert.equal(show({ remote: { ...ON, enabled: false } }), null);
  assert.equal(show({ now: at(2026, 11, 30) }), null);
  assert.equal(show({ now: at(2026, 12, 27) }), null);
  assert.equal(show({ now: at(2026, 7, 4) }), null);
});

test("unknown or empty theme = nothing", () => {
  for (const theme of ["", "halloween", "Christmas", " christmas", "toString"]) {
    assert.equal(show({ remote: { enabled: true, theme } }), null, theme);
  }
});

test("non-boolean flags never count as on", () => {
  assert.equal(show({ companyEnabled: "true" }), null);
  assert.equal(show({ companyEnabled: undefined }), null);
  assert.equal(show({ remote: { enabled: "true", theme: "christmas" } }), null);
});
