// Holiday UI effects: the shared scheduler, the rules every effect follows,
// and a headless run of every holiday's effects (fake canvas).
// Plain Node. Run via: node --test test/holidayEffects.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const S = await import("../lib/seasonal/effects/scheduler.ts");
const { EFFECT_LOADERS } = await import("../lib/seasonal/effects/registry.ts");
const { SEASONAL_THEMES } = await import("../lib/seasonal/themes.ts");

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---- scheduler ----

test("first special after 20-40 s of running time, then again 20-40 s after it ENDS", () => {
  for (const r of [0, 0.5, 0.999]) {
    const s = S.createSpecialScheduler({ random: () => r });
    const gap = 20_000 + r * 20_000;
    let ms = 0;
    while (!s.advance(16, false)) ms += 16;
    assert.ok(Math.abs(ms + 16 - gap) <= 16, `${r}: ${ms}`);
  }
  const s = S.createSpecialScheduler({ random: () => 0 });
  for (let ms = 0; ms < 19_900; ms += 50) assert.equal(s.advance(50, false), false);
  // Never two at once: no countdown while one runs.
  for (let ms = 0; ms < 60_000; ms += 50) assert.equal(s.advance(50, true), false);
  let fired = 0;
  for (let ms = 0; ms < 200; ms += 50) fired += s.advance(50, false) ? 1 : 0;
  assert.equal(fired, 1);
  // ...and the next gap starts from there (150 ms of it already counted above).
  for (let ms = 0; ms < 19_700; ms += 50) assert.equal(s.advance(50, false), false);
});

test("a long frame or a tab coming back never fires early (step capped at 100 ms)", () => {
  const s = S.createSpecialScheduler({ random: () => 0 });
  for (let i = 0; i < 199; i++) assert.equal(s.advance(600_000, false), false);
  assert.equal(s.advance(600_000, false), true);
  assert.equal(S.createSpecialScheduler({ random: () => 0 }).advance(-5_000, false), false);
});

test("forced (&fx=now): right away, then every special in turn with a short gap", () => {
  const s = S.createSpecialScheduler({ forced: true });
  let ms = 0;
  while (!s.advance(16, false)) ms += 16;
  assert.ok(ms < 700, String(ms));
  ms = 0;
  while (!s.advance(16, false)) ms += 16;
  assert.ok(ms >= 1_400 && ms < 1_600, String(ms));
  assert.deepEqual([0, 1, 2, 3].map((last) => S.pickSpecial(3, last, Math.random, true)), [1, 2, 0, 1]);
});

test("pickSpecial never repeats the last one", () => {
  for (let last = 0; last < 4; last++) {
    for (const r of [0, 0.3, 0.6, 0.99]) {
      const i = S.pickSpecial(4, last, () => r, false);
      assert.ok(i >= 0 && i < 4 && i !== last);
    }
  }
  assert.equal(S.pickSpecial(1, 0, Math.random, false), 0);
});

test("&fx=now is localhost-preview only, behind the build-time check", () => {
  const src = read("components/seasonal/HolidayEffects.tsx");
  assert.match(src, /const forced = process\.env\.NODE_ENV === "development" && devPreviewForcesFx\(window\.location\.search\);/);
  assert.equal(src.match(/devPreviewForcesFx\(/g).length, 2); // defined once, called once
  assert.match(src, /return params\.has\("holiday"\) && params\.get\("fx"\) === "now";/);
});

test("preview code is imported only by the dev-guarded hook and the preview tag (else production builds ship it)", () => {
  const importers = [...all, ["app/dashboard/layout.tsx", read("app/dashboard/layout.tsx")], ["lib/hooks/useSeasonalTheme.ts", read("lib/hooks/useSeasonalTheme.ts")]]
    .filter(([, src]) => /from "@\/lib\/seasonal\/preview"/.test(src))
    .map(([name]) => name)
    .sort();
  assert.deepEqual(importers, ["components/seasonal/SeasonalPreviewTag.tsx", "lib/hooks/useSeasonalTheme.ts"]);
});

// ---- rules ----

const files = (dir) =>
  readdirSync(new URL(`../${dir}/`, import.meta.url), { recursive: true })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => [`${dir}/${f.replace(/\\/g, "/")}`, read(`${dir}/${f}`)]);
const all = [...files("components/seasonal"), ...files("lib/seasonal")];

test("one shared frame loop: timers only in the effects engine", () => {
  for (const [name, src] of all) {
    if (name === "lib/seasonal/effects/engine.ts") continue;
    assert.doesNotMatch(src, /requestAnimationFrame|setTimeout|setInterval/, name);
  }
  const engine = read("lib/seasonal/effects/engine.ts");
  assert.match(engine, /visibilitychange/);
  assert.match(engine, /cancelAnimationFrame/);
  assert.match(engine, /document\.visibilityState === "hidden"/);
});

test("lazy: only the strip loads the effects layer, via dynamic import; nothing imports the engine statically except it", () => {
  for (const [name, src] of all) {
    if (name !== "components/seasonal/HolidayEffects.tsx") assert.doesNotMatch(src, /from "@\/lib\/seasonal\/effects\/engine"/, name);
    if (name !== "components/seasonal/HolidayStrip.tsx") assert.doesNotMatch(src, /seasonal\/HolidayEffects"/, name);
  }
  const strip = read("components/seasonal/HolidayStrip.tsx");
  assert.match(strip, /dynamic\(\(\) => import\("@\/components\/seasonal\/HolidayEffects"\)/);
  assert.match(strip, /\{theme && on && !reducedMotion && <HolidayEffects theme=\{theme\} \/>\}/);
  const registry = read("lib/seasonal/effects/registry.ts");
  for (const line of registry.split("\n").filter((l) => l.includes("effects/themes/"))) assert.match(line, /\(\) => import\("/);
});

test("effect canvases ignore clicks, are hidden from screen readers and print", () => {
  const src = read("components/seasonal/HolidayEffects.tsx");
  const canvases = src.match(/<canvas[\s\S]*?\/>/g);
  assert.equal(canvases.length, 2);
  for (const c of canvases) {
    assert.match(c, /pointer-events-none/);
    assert.match(c, /print:hidden/);
    assert.match(c, /aria-hidden="true"/);
  }
});

// ---- headless run of every holiday's effects ----

const fake = new Proxy(function () {}, { get: () => fake, apply: () => fake, set: () => true });
globalThis.Path2D = class {};
const env = (width = 1200) => ({
  width,
  bannerH: 36,
  spillH: 100,
  height: 136,
  screenW: 1440,
  screenH: 900,
  random: Math.random,
  sprite: (key, w, h, draw) => {
    draw(fake);
    return { img: fake, w, h };
  },
});

test("every built holiday except Christmas has effects", () => {
  for (const t of SEASONAL_THEMES) assert.equal(Boolean(EFFECT_LOADERS[t.id]), t.id !== "christmas", t.id);
});

test("a strip asks for effects (theme=...) exactly when its holiday has them", () => {
  for (const t of SEASONAL_THEMES) {
    const dir = new URL(`../components/seasonal/${t.id}/`, import.meta.url);
    const src = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
    assert.equal(src.includes(`theme="${t.id}"`), Boolean(EFFECT_LOADERS[t.id]), t.id);
  }
});

test("each holiday's specials last 2-5 s; normal + screen layers run and stay small", async () => {
  for (const [id, load] of Object.entries(EFFECT_LOADERS)) {
    const fx = (await load()).default;
    assert.ok(fx.specials.length >= 1, id);
    const e = env();
    const normal = fx.normal(e);
    for (let i = 0; i < 600; i++) {
      normal.update(1 / 60, e);
      normal.draw(fake, e);
    }
    for (const [k, make] of fx.specials.entries()) {
      for (let run = 0; run < 5; run++) {
        const sp = make(e);
        let t = 0;
        while (!sp.done && t < 10) {
          sp.update(1 / 60, e);
          sp.draw(fake, e);
          t += 1 / 60;
        }
        assert.ok(t >= 2 - 1e-6 && t <= 5.05, `${id} special ${k}: ${t.toFixed(2)} s`);
      }
    }
    if (fx.screen) {
      const layer = fx.screen(e);
      for (let i = 0; i < 60 * 300; i++) {
        layer.update(1 / 60, e);
        layer.draw(fake, e);
        assert.ok(layer.bounds().length <= 3, `${id}: more than 3 on screen`);
      }
    }
  }
});
