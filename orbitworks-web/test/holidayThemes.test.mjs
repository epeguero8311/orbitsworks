// Holiday UI - every BUILT theme (lib/seasonal/themes.ts) follows the rules:
// planned window, decoration wired, shared off/on strip, strip art = inline
// SVG + CSS, no timers of its own (the one frame loop is the shared effects
// engine - test/holidayEffects.test.mjs), respectful imagery. Plain Node.
// Run via: node --test test/holidayThemes.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
const { SEASONAL_THEMES } = await import("../lib/seasonal/themes.ts");
const { PLANNED_WINDOWS } = await import("../lib/seasonal/plannedWindows.ts");

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const decorations = read("components/seasonal/SeasonalDecoration.tsx");
const css = read("app/globals.css") + read("app/seasonal.css");
const quoted = (id) => (/^[a-z]+$/.test(id) ? id : `"${id}"`);

test("each built theme: planned window, label, strip wired in SeasonalDecoration", () => {
  const labels = new Set();
  for (const t of SEASONAL_THEMES) {
    assert.ok(t.id in PLANNED_WINDOWS, t.id);
    assert.ok(t.label && !labels.has(t.label), t.id);
    labels.add(t.label);
    assert.match(decorations, new RegExp(`^\\s+${quoted(t.id)}: \\{ belowTopBar: \\w+`, "m"), t.id);
  }
});

test("each theme folder: strip uses the shared HolidayStrip; inline SVG + CSS; no timers or images of its own", () => {
  for (const t of SEASONAL_THEMES) {
    const dir = new URL(`../components/seasonal/${t.id}/`, import.meta.url);
    assert.ok(existsSync(dir), t.id);
    const files = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), "utf8"));
    const all = files.join("\n");
    assert.match(all, /<HolidayStrip label="holiday (lights|decorations)"( theme="[a-z-]+")?>/, t.id);
    assert.doesNotMatch(all, /setInterval|setTimeout|requestAnimationFrame|<img|<image|url\(|framer-motion/, t.id);
    for (const f of files) assert.match(f, /aria-hidden="true"|HolidayStrip/, t.id);
  }
});

test("every animation class used by a theme has its keyframes in the CSS", () => {
  for (const t of SEASONAL_THEMES) {
    const dir = new URL(`../components/seasonal/${t.id}/`, import.meta.url);
    const all = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
    // Class names only (not CSS variables like --hol-dx).
    for (const [, cls] of all.matchAll(/(?<![-\w])(hol-[a-z0-9-]+)\b/g)) {
      assert.match(css, new RegExp(`\\.${cls}\\b[^{]*\\{[^}]*animation`), `${t.id}: .${cls}`);
    }
  }
});

test("accents (Orbit icon) never take clicks or print", () => {
  for (const t of SEASONAL_THEMES) {
    const dir = new URL(`../components/seasonal/${t.id}/`, import.meta.url);
    for (const f of readdirSync(dir).filter((f) => /Accent|Hat|Ears/.test(f))) {
      const src = readFileSync(new URL(f, dir), "utf8");
      assert.match(src, /pointer-events-none/, `${t.id}/${f}`);
      assert.match(src, /print:hidden/, `${t.id}/${f}`);
      assert.match(src, /aria-hidden="true"/, `${t.id}/${f}`);
    }
  }
});

test("respectful imagery: no sombreros, sugar skulls or religious symbols", () => {
  const all = readdirSync(new URL("../components/seasonal/", import.meta.url), { recursive: true })
    .filter((f) => /\.tsx$/.test(f))
    .map((f) => readFileSync(new URL(`../components/seasonal/${f}`, import.meta.url), "utf8"))
    .join("\n")
    .toLowerCase();
  for (const word of ["sombrero", "skull", "calavera", "cross", "crucifix", "church", "angel", "star of david", "menorah"]) {
    assert.equal(new RegExp(`\\b${word}`).test(all), false, word);
  }
});
