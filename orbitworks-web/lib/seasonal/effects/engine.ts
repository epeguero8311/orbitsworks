import type { FxEnv, FxRect, FxSpecial, Sprite, ThemeFx } from "@/lib/seasonal/effects/types";
import { createSpecialScheduler, pickSpecial } from "@/lib/seasonal/effects/scheduler";

// Holiday UI effects engine (browser only, loaded lazily by
// components/seasonal/HolidayEffects.tsx). The ONE place with a frame loop:
// a single requestAnimationFrame drives every holiday's normal effects, its
// specials (one at a time, lib/seasonal/effects/scheduler.ts) and the
// optional full-screen layer. Stops completely while the tab is hidden.

export const BANNER_H = 36; // HolidayStrip row (h-9)
export const SPILL_H = 100; // falling things may reach this far into the page

declare global {
  // Localhost only: frames drawn, for the performance check.
  var __holidayFxFrames: number | undefined;
}

export function runEffects(opts: {
  banner: HTMLCanvasElement;
  screen: HTMLCanvasElement | null;
  fx: ThemeFx;
  forced: boolean;
}): () => void {
  const { banner, screen, fx, forced } = opts;
  const bg = banner.getContext("2d");
  if (!bg) return () => {};
  const sg = fx.screen && screen ? screen.getContext("2d") : null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const random = Math.random;
  const sprites = new Map<string, Sprite>();

  const env: FxEnv = {
    width: 0,
    bannerH: BANNER_H,
    spillH: SPILL_H,
    height: BANNER_H + SPILL_H,
    screenW: 0,
    screenH: 0,
    random,
    sprite(key, w, h, draw) {
      let s = sprites.get(key);
      if (!s) {
        const c = document.createElement("canvas");
        c.width = Math.ceil(w * dpr);
        c.height = Math.ceil(h * dpr);
        const cg = c.getContext("2d");
        if (cg) {
          cg.scale(dpr, dpr);
          draw(cg);
        }
        s = { img: c, w, h };
        sprites.set(key, s);
      }
      return s;
    },
  };

  let prevRects: FxRect[] = [];
  function resize() {
    env.width = banner.clientWidth;
    banner.width = Math.round(env.width * dpr);
    banner.height = Math.round(env.height * dpr);
    bg!.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (sg && screen) {
      env.screenW = window.innerWidth;
      env.screenH = window.innerHeight;
      screen.width = Math.round(env.screenW * dpr);
      screen.height = Math.round(env.screenH * dpr);
      sg.setTransform(dpr, 0, 0, dpr, 0, 0);
      prevRects = [];
    }
  }
  resize();

  const normal = fx.normal(env);
  const screenLayer = sg && fx.screen ? fx.screen(env) : null;
  const scheduler = createSpecialScheduler({ random, forced });
  let active: FxSpecial | null = null;
  let lastSpecial = -1;
  let raf = 0;
  let last = 0;

  const frame = (now: number) => {
    const dt = Math.min(Math.max((now - last) / 1000, 0), 0.1);
    last = now;
    normal.update(dt, env);
    if (active) {
      active.update(dt, env);
      if (active.done) active = null;
    }
    if (scheduler.advance(dt * 1000, active !== null) && fx.specials.length > 0) {
      lastSpecial = pickSpecial(fx.specials.length, lastSpecial, random, forced);
      active = fx.specials[lastSpecial](env);
    }
    bg.clearRect(0, 0, env.width, env.height);
    normal.draw(bg, env);
    active?.draw(bg, env);
    if (sg && screenLayer) {
      for (const r of prevRects) sg.clearRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
      screenLayer.update(dt, env);
      screenLayer.draw(sg, env);
      prevRects = screenLayer.bounds();
    }
    if (process.env.NODE_ENV === "development") globalThis.__holidayFxFrames = (globalThis.__holidayFxFrames ?? 0) + 1;
    raf = requestAnimationFrame(frame);
  };

  const start = () => {
    if (raf || document.visibilityState === "hidden") return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const onVisibility = () => (document.visibilityState === "hidden" ? stop() : start());

  const ro = new ResizeObserver(resize);
  ro.observe(banner);
  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", onVisibility);
  start();

  return () => {
    stop();
    ro.disconnect();
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", onVisibility);
    bg.clearRect(0, 0, env.width, env.height);
    sg?.clearRect(0, 0, env.screenW, env.screenH);
  };
}
