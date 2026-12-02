import type { FxEnv, FxLayer, FxSpecial, Sprite } from "@/lib/seasonal/effects/types";

// Holiday UI effects kit: the building blocks every theme mixes.
// Normal (always on, subtle): falling, floating, twinkle, rising.
// Specials (2-5 s, one at a time): crossing, burst, sweep.
// Counts scale with the banner width (per 1000 px).

export type Range = readonly [number, number];

export interface SpriteSpec {
  key: string;
  w: number;
  h: number;
  draw: (g: CanvasRenderingContext2D) => void;
}

export const between = (r: () => number, [a, b]: Range) => a + r() * (b - a);
export const pick = <T>(r: () => number, items: readonly T[]): T => items[Math.floor(r() * items.length) % items.length];
const TAU = Math.PI * 2;

export const spriteOf = (env: FxEnv, s: SpriteSpec): Sprite => env.sprite(s.key, s.w, s.h, s.draw);

export function drawSprite(
  g: CanvasRenderingContext2D,
  s: Sprite,
  x: number,
  y: number,
  rot = 0,
  sx = 1,
  sy = 1,
  alpha = 1
) {
  if (alpha <= 0.01) return;
  g.save();
  g.globalAlpha = Math.min(1, alpha);
  g.translate(x, y);
  if (rot) g.rotate(rot);
  if (sx !== 1 || sy !== 1) g.scale(sx, sy);
  g.drawImage(s.img, -s.w / 2, -s.h / 2, s.w, s.h);
  g.restore();
}

const countFor = (env: FxEnv, per1000: number) => Math.max(1, Math.round((env.width / 1000) * per1000));

export function combine(...layers: ((env: FxEnv) => FxLayer)[]): (env: FxEnv) => FxLayer {
  return (env) => {
    const ls = layers.map((l) => l(env));
    return {
      update: (dt, e) => ls.forEach((l) => l.update(dt, e)),
      draw: (g, e) => ls.forEach((l) => l.draw(g, e)),
    };
  };
}

// Things falling from the top of the strip. spill = they keep falling ~100
// px into the page and fade away there; otherwise they fade at the strip's
// bottom edge.
export function falling(o: {
  per1000: number;
  sprites: SpriteSpec[];
  speed: Range;
  sway?: number;
  spin?: Range;
  spill?: boolean;
  alpha?: number;
  scale?: Range;
}): (env: FxEnv) => FxLayer {
  return (env) => {
    const r = env.random;
    const bottom = () => (o.spill ? env.height : env.bannerH);
    type P = { x: number; y: number; v: number; ph: number; sw: number; rot: number; spin: number; s: Sprite; sc: number };
    const make = (initial: boolean): P => {
      const s = spriteOf(env, pick(r, o.sprites));
      return {
        x: r() * env.width,
        y: initial ? r() * bottom() : -s.h,
        v: between(r, o.speed),
        ph: r() * TAU,
        sw: (o.sway ?? 0) * (0.5 + r() * 0.5),
        rot: r() * TAU,
        spin: o.spin ? between(r, o.spin) * (r() < 0.5 ? -1 : 1) : 0,
        s,
        sc: o.scale ? between(r, o.scale) : 1,
      };
    };
    const ps: P[] = [];
    return {
      update(dt) {
        const want = countFor(env, o.per1000);
        while (ps.length < want) ps.push(make(true));
        if (ps.length > want) ps.length = want;
        for (const p of ps) {
          p.y += p.v * dt;
          p.ph += dt * 1.6;
          p.rot += p.spin * dt;
          if (p.y - p.s.h > bottom()) Object.assign(p, make(false));
        }
      },
      draw(g) {
        const fadeH = o.spill ? env.spillH : 10;
        const fadeFrom = o.spill ? env.bannerH : env.bannerH - 10;
        for (const p of ps) {
          let a = o.alpha ?? 0.9;
          if (p.y > fadeFrom) a *= Math.max(0, 1 - (p.y - fadeFrom) / fadeH);
          drawSprite(g, p.s, p.x + Math.sin(p.ph) * p.sw, p.y, p.rot, p.sc, p.sc, a);
        }
      },
    };
  };
}

// Things drifting sideways in the strip with a bob; optional pulse (scale),
// spin, and wing flap (squashes the sprite's width).
export function floating(o: {
  per1000: number;
  sprites: SpriteSpec[];
  speedX: Range;
  bob?: number;
  y?: Range;
  alpha?: Range;
  pulse?: number;
  spin?: Range;
  flapHz?: Range;
  scale?: Range;
}): (env: FxEnv) => FxLayer {
  return (env) => {
    const r = env.random;
    type P = { x: number; y: number; vx: number; ph: number; hz: number; pp: number; rot: number; spin: number; fp: number; fhz: number; a: number; sc: number; s: Sprite };
    const make = (): P => ({
      x: r() * env.width,
      y: between(r, o.y ?? [8, env.bannerH - 8]),
      vx: between(r, o.speedX) * (r() < 0.5 ? -1 : 1),
      ph: r() * TAU,
      hz: 0.2 + r() * 0.3,
      pp: r() * TAU,
      rot: r() * TAU,
      spin: o.spin ? between(r, o.spin) * (r() < 0.5 ? -1 : 1) : 0,
      fp: r() * TAU,
      fhz: o.flapHz ? between(r, o.flapHz) : 0,
      a: between(r, o.alpha ?? [0.6, 0.9]),
      sc: o.scale ? between(r, o.scale) : 1,
      s: spriteOf(env, pick(r, o.sprites)),
    });
    const ps: P[] = [];
    return {
      update(dt) {
        const want = countFor(env, o.per1000);
        while (ps.length < want) ps.push(make());
        if (ps.length > want) ps.length = want;
        for (const p of ps) {
          p.x += p.vx * dt;
          if (p.x < -20) p.x = env.width + 20;
          if (p.x > env.width + 20) p.x = -20;
          p.ph += dt * p.hz * TAU;
          p.pp += dt * 1.4;
          p.rot += p.spin * dt;
          p.fp += dt * p.fhz * TAU;
        }
      },
      draw(g) {
        for (const p of ps) {
          const sc = p.sc * (1 + (o.pulse ?? 0) * Math.sin(p.pp));
          const flap = o.flapHz ? 0.3 + 0.7 * Math.abs(Math.cos(p.fp)) : 1;
          const dir = p.vx < 0 && o.flapHz ? -1 : 1;
          drawSprite(g, p.s, p.x, p.y + Math.sin(p.ph) * (o.bob ?? 2), o.spin ? p.rot : 0, sc * flap * dir, sc, p.a);
        }
      },
    };
  };
}

// Small things fixed in place that softly brighten and fade.
export function twinkle(o: { per1000: number; sprites: SpriteSpec[]; hz: Range; alpha: Range; y?: Range; scale?: Range }): (env: FxEnv) => FxLayer {
  return (env) => {
    const r = env.random;
    type P = { x: number; y: number; ph: number; hz: number; sc: number; s: Sprite };
    const ps: P[] = [];
    return {
      update(dt) {
        const want = countFor(env, o.per1000);
        while (ps.length < want) {
          ps.push({
            x: r() * env.width,
            y: between(r, o.y ?? [4, env.bannerH - 4]),
            ph: r() * TAU,
            hz: between(r, o.hz),
            sc: o.scale ? between(r, o.scale) : 1,
            s: spriteOf(env, pick(r, o.sprites)),
          });
        }
        if (ps.length > want) ps.length = want;
        for (const p of ps) {
          p.ph += dt * p.hz * TAU;
          if (p.x > env.width) p.x = r() * env.width;
        }
      },
      draw(g) {
        const [lo, hi] = o.alpha;
        for (const p of ps) {
          const k = Math.pow(0.5 + 0.5 * Math.sin(p.ph), 3);
          drawSprite(g, p.s, p.x, p.y, 0, p.sc * (0.8 + 0.3 * k), p.sc * (0.8 + 0.3 * k), lo + (hi - lo) * k);
        }
      },
    };
  };
}

// Small glowing things rising slowly through the strip, fading at the top.
export function rising(o: { per1000: number; sprites: SpriteSpec[]; speed: Range; sway?: number; alpha?: number }): (env: FxEnv) => FxLayer {
  return (env) => {
    const r = env.random;
    type P = { x: number; y: number; v: number; ph: number; s: Sprite };
    const make = (initial: boolean): P => ({
      x: r() * env.width,
      y: initial ? r() * env.bannerH : env.bannerH + 4,
      v: between(r, o.speed),
      ph: r() * TAU,
      s: spriteOf(env, pick(r, o.sprites)),
    });
    const ps: P[] = [];
    return {
      update(dt) {
        const want = countFor(env, o.per1000);
        while (ps.length < want) ps.push(make(true));
        if (ps.length > want) ps.length = want;
        for (const p of ps) {
          p.y -= p.v * dt;
          p.ph += dt * 1.2;
          if (p.y < -6) Object.assign(p, make(false));
        }
      },
      draw(g) {
        for (const p of ps) {
          const a = (o.alpha ?? 0.8) * Math.min(1, Math.max(0, p.y / env.bannerH) * 1.6);
          drawSprite(g, p.s, p.x + Math.sin(p.ph) * (o.sway ?? 3), p.y, 0, 1, 1, a);
        }
      },
    };
  };
}

// SPECIAL: one object crosses the banner (either way), with an optional
// wave, arc, tilt, spin or wing flap. Lasts `duration` seconds (2-5).
export function crossing(o: {
  sprite: SpriteSpec;
  duration?: Range;
  y?: Range;
  wave?: number;
  waveHz?: number;
  arc?: number;
  tilt?: number;
  spin?: number;
  flapHz?: number;
  alpha?: number;
  faceDirection?: boolean; // flip the sprite to face where it goes
}): (env: FxEnv) => FxSpecial {
  return (env) => {
    const r = env.random;
    const s = spriteOf(env, o.sprite);
    const dur = between(r, o.duration ?? [3, 4.5]);
    const dir = r() < 0.5 ? 1 : -1;
    const y0 = between(r, o.y ?? [env.bannerH / 2, env.bannerH / 2]);
    let t = 0;
    const special: FxSpecial = {
      done: false,
      update(dt) {
        t += dt;
        if (t >= dur) special.done = true;
      },
      draw(g) {
        const k = Math.min(1, t / dur);
        const from = -s.w;
        const to = env.width + s.w;
        const x = dir > 0 ? from + (to - from) * k : to - (to - from) * k;
        const y = y0 + Math.sin(t * (o.waveHz ?? 0.8) * TAU) * (o.wave ?? 0) - (o.arc ?? 0) * Math.sin(Math.PI * k);
        const rot = (o.spin ?? 0) * t * dir + (o.tilt ?? 0) * Math.sin(t * 1.3 * TAU);
        const flap = o.flapHz ? 0.3 + 0.7 * Math.abs(Math.cos(t * o.flapHz * TAU)) : 1;
        const face = o.faceDirection && dir < 0 ? -1 : 1;
        const fade = Math.min(1, k * 8, (1 - k) * 8);
        drawSprite(g, s, x, y, rot, flap * face, 1, (o.alpha ?? 1) * fade);
      },
    };
    return special;
  };
}

// SPECIAL: a quick burst of small things from one point (optionally a "pop"
// sprite that grows first), fading out; ~2-2.5 s.
export function burst(o: { sprites: SpriteSpec[]; count: number; speed: Range; gravity?: number; pop?: SpriteSpec; duration?: number }): (env: FxEnv) => FxSpecial {
  return (env) => {
    const r = env.random;
    const dur = o.duration ?? 2.4;
    const cx = env.width * (0.15 + r() * 0.7);
    const cy = env.bannerH / 2;
    const popAt = o.pop ? 0.5 : 0;
    const pop = o.pop ? spriteOf(env, o.pop) : null;
    type P = { x: number; y: number; vx: number; vy: number; rot: number; s: Sprite };
    const ps: P[] = [];
    let t = 0;
    let fired = false;
    const special: FxSpecial = {
      done: false,
      update(dt) {
        t += dt;
        if (!fired && t >= popAt) {
          fired = true;
          for (let i = 0; i < o.count; i++) {
            const a = (i / o.count) * TAU + r() * 0.4;
            const v = between(r, o.speed);
            ps.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, rot: r() * TAU, s: spriteOf(env, pick(r, o.sprites)) });
          }
        }
        for (const p of ps) {
          p.vx *= Math.pow(0.4, dt);
          p.vy = p.vy * Math.pow(0.4, dt) + (o.gravity ?? 30) * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        }
        if (t >= dur) special.done = true;
      },
      draw(g) {
        if (pop && t < popAt) {
          const k = t / popAt;
          drawSprite(g, pop, cx, cy, 0, 0.4 + 0.8 * k, 0.4 + 0.8 * k, 0.9);
        }
        const a = Math.max(0, 1 - (t - popAt) / (dur - popAt));
        for (const p of ps) drawSprite(g, p.s, p.x, p.y, p.rot, 1, 1, a);
      },
    };
    return special;
  };
}

// SPECIAL: a brief sweep of confetti flung across the banner from one side.
export function sweep(o: { sprites: SpriteSpec[]; count: number; duration?: number }): (env: FxEnv) => FxSpecial {
  return (env) => {
    const r = env.random;
    const dur = o.duration ?? 3;
    const dir = r() < 0.5 ? 1 : -1;
    type P = { x: number; y: number; vx: number; vy: number; rot: number; spin: number; delay: number; s: Sprite };
    const ps: P[] = Array.from({ length: o.count }, () => ({
      x: dir > 0 ? -8 : env.width + 8,
      y: r() * env.bannerH,
      vx: dir * (env.width / 1.6) * (0.5 + r() * 0.6),
      vy: -30 + r() * 40,
      rot: r() * TAU,
      spin: (r() - 0.5) * 12,
      delay: r() * 0.9,
      s: spriteOf(env, pick(r, o.sprites)),
    }));
    let t = 0;
    const special: FxSpecial = {
      done: false,
      update(dt) {
        t += dt;
        for (const p of ps) {
          if (t < p.delay) continue;
          p.x += p.vx * dt;
          p.vy += 60 * dt;
          p.y += p.vy * dt;
          p.rot += p.spin * dt;
        }
        if (t >= dur) special.done = true;
      },
      draw(g) {
        const a = Math.min(1, (dur - t) / 0.8);
        for (const p of ps) if (t >= p.delay) drawSprite(g, p.s, p.x, p.y, p.rot, 1, 1, a);
      },
    };
    return special;
  };
}

// Helper for theme-specific specials: a timed special from update/draw.
export function timed(dur: number, update: (t: number, dt: number) => void, draw: (g: CanvasRenderingContext2D, t: number) => void): FxSpecial {
  let t = 0;
  const special: FxSpecial = {
    done: false,
    update(dt) {
      t += dt;
      update(t, dt);
      if (t >= dur) special.done = true;
    },
    draw: (g) => draw(g, t),
  };
  return special;
}
