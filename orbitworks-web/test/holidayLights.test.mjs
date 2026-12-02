// Holiday UI - Christmas string lights: layout, twinkle timing, light switch.
// Plain Node. Run via: node --test test/holidayLights.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const L = await import("../lib/seasonal/lights.ts");

test("bulbs: spaced evenly, sized range, same every render", () => {
  const bulbs = L.lightBulbs();
  assert.equal(bulbs.length, L.LIGHT_COUNT);
  assert.deepEqual(L.lightBulbs(), bulbs);
  bulbs.forEach((b, i) => {
    assert.equal(b.x, L.LIGHT_SPACING / 2 + i * L.LIGHT_SPACING);
    assert.ok(L.LIGHT_COLORS.includes(b.color));
    assert.ok(Math.abs(b.rotateDeg) >= 5 && Math.abs(b.rotateDeg) <= 13);
  });
});

test("twinkle: calm (6-14 s), already mid-cycle at load, never in step", () => {
  const bulbs = L.lightBulbs();
  for (const b of bulbs) {
    assert.ok(b.durationS >= 6 && b.durationS <= 14, String(b.durationS));
    assert.ok(b.delayS <= 0 && -b.delayS <= b.durationS);
  }
  const timings = new Set(bulbs.map((b) => `${b.durationS}/${b.delayS}`));
  assert.equal(timings.size, bulbs.length);
  // Neighbors never share a color.
  bulbs.forEach((b, i) => i > 0 && assert.notEqual(b.color, bulbs[i - 1].color));
});

test("wire passes through every socket", () => {
  const d = L.wirePath(4);
  for (const b of L.lightBulbs(4)) assert.ok(d.includes(` ${b.x} ${b.y}`), `${b.x} ${b.y}`);
});

const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};

test("light switch: default ON, remembers off/on", () => {
  const s = memory();
  assert.equal(L.readLightsOn(s), true);
  L.writeLightsOn(s, false);
  assert.equal(s.m.get(L.LIGHTS_STORAGE_KEY), "false");
  assert.equal(L.readLightsOn(s), false);
  L.writeLightsOn(s, true);
  assert.equal(L.readLightsOn(s), true);
  assert.equal(L.readLightsOn(memory({ [L.LIGHTS_STORAGE_KEY]: "junk" })), true);
});

test("light switch: missing or broken storage never throws, defaults ON", () => {
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
  assert.equal(L.readLightsOn(undefined), true);
  assert.equal(L.readLightsOn(broken), true);
  assert.doesNotThrow(() => L.writeLightsOn(broken, false));
  assert.doesNotThrow(() => L.writeLightsOn(undefined, false));
});

test("strand is a real button with an off/on label; the art is hidden from screen readers; no JS timers", () => {
  const strip = readFileSync(new URL("../components/seasonal/HolidayStrip.tsx", import.meta.url), "utf8");
  assert.match(strip, /<button\s+type="button"/);
  assert.match(strip, /\`Turn \$\{label\} \$\{on \? "off" : "on"\}\`/);
  assert.match(strip, /aria-hidden="true"/);
  assert.match(strip, /print:hidden/);
  const src = readFileSync(new URL("../components/seasonal/christmas/ChristmasLights.tsx", import.meta.url), "utf8");
  assert.match(src, /<HolidayStrip label="holiday lights">/); // "Turn holiday lights off" / "... on"
  for (const s of [strip, src]) assert.doesNotMatch(s, /setInterval|setTimeout|requestAnimationFrame/);
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.holiday-glow/);
});
