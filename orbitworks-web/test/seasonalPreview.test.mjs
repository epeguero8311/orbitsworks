// Holiday UI PREVIEW (localhost only): parsing, status, label, and that every
// use is behind the build-time NODE_ENV check.
// Plain Node. Run via: node --test test/seasonalPreview.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const P = await import("../lib/seasonal/preview.ts");

const TODAY = new Date(2026, 11, 2, 9, 30);
const parse = (search, ...env) => P.parseSeasonalPreview(search, env.length ? env[0] : "development", TODAY);

test("dead outside next dev: any other NODE_ENV = no preview", () => {
  for (const env of ["production", "test", "", undefined]) {
    assert.equal(parse("?holiday=christmas&date=2026-12-10", env), null, String(env));
  }
});

test("parses holiday + date; no date = today", () => {
  const p = parse("?holiday=christmas&date=2026-12-10");
  assert.equal(p.theme, "christmas");
  assert.equal(p.dateKey, "2026-12-10");
  assert.equal(p.date.getHours(), 12);
  assert.equal(parse("?holiday=christmas").dateKey, "2026-12-02");
  assert.equal(parse("?date=2026-12-10&holiday=christmas&tab=general").theme, "christmas");
});

test("bad values = no preview", () => {
  for (const s of [
    "", "?date=2026-12-10", "?holiday=", "?holiday=Christmas", "?holiday=<b>", `?holiday=${"x".repeat(41)}`,
    "?holiday=christmas&date=", "?holiday=christmas&date=2026-2-1", "?holiday=christmas&date=2026-02-30",
    "?holiday=christmas&date=2026-13-01", "?holiday=christmas&date=12/10/2026",
  ]) {
    assert.equal(parse(s), null, s);
  }
});

test("status: shown in the window, else why not", () => {
  const at = (d) => parse(`?holiday=christmas&date=${d}`);
  assert.equal(P.seasonalPreviewStatus(at("2026-12-01"), true), "shown");
  assert.equal(P.seasonalPreviewStatus(at("2026-12-26"), true), "shown");
  assert.equal(P.seasonalPreviewStatus(at("2026-11-30"), true), "outside-window");
  assert.equal(P.seasonalPreviewStatus(at("2026-12-27"), true), "outside-window");
  assert.equal(P.seasonalPreviewStatus(at("2026-12-10"), false), "toggle-off");
  assert.equal(P.seasonalPreviewStatus(parse("?holiday=groundhog-day&date=2027-02-02"), true), "unknown-holiday");
});

test("tag text", () => {
  const p = parse("?holiday=christmas&date=2026-12-10");
  assert.equal(P.seasonalPreviewLabel(p, true), "Preview: Christmas on 2026-12-10");
  assert.equal(P.seasonalPreviewLabel(p, false), "Preview: Christmas on 2026-12-10 - not shown (Holiday UI is off)");
  assert.equal(
    P.seasonalPreviewLabel(parse("?holiday=christmas&date=2026-11-30"), true),
    "Preview: Christmas on 2026-11-30 - not shown (outside its dates)"
  );
});

test("every use is behind the build-time development check", () => {
  const hook = readFileSync(new URL("../lib/hooks/useSeasonalTheme.ts", import.meta.url), "utf8");
  assert.match(hook, /process\.env\.NODE_ENV === "development" && typeof window !== "undefined"\s*\?\s*parseSeasonalPreview/);
  assert.match(hook, /if \(process\.env\.NODE_ENV === "development" && preview\)/);
  const layout = readFileSync(new URL("../app/dashboard/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /process\.env\.NODE_ENV === "development" && seasonalPreview && \(\s*<SeasonalPreviewTag/);
  assert.equal(layout.match(/<SeasonalPreviewTag/g).length, 1);
});
