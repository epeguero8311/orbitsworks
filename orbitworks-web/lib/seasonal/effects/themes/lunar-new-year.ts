import type { FxEnv, FxRect, FxScreenLayer, ThemeFx } from "@/lib/seasonal/effects/types";
import { crossing, drawSprite, rising, spriteOf } from "@/lib/seasonal/effects/kit";
import { dragon, envelope, glow, lantern } from "@/lib/seasonal/effects/shapes";

// Lunar New Year. Normal: gold particles rising in the banner (the strip's
// own lanterns swing, CSS). Screen: 2-3 small see-through lanterns drift
// slowly across the WHOLE screen on random curved paths (they never take
// clicks: the canvas is pointer-events none). Specials: a red envelope floats
// across, a small gold dragon silhouette passes.

type Point = [number, number];

function bezier([a, b, c, d]: Point[], t: number): Point {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [w[0] * a[0] + w[1] * b[0] + w[2] * c[0] + w[3] * d[0], w[0] * a[1] + w[1] * b[1] + w[2] * c[1] + w[3] * d[1]];
}

function screenLanterns(env: FxEnv): FxScreenLayer {
  const r = env.random;
  const max = r() < 0.5 ? 2 : 3;
  const sprite = spriteOf(env, lantern);
  type L = { pts: Point[]; t: number; dur: number; ph: number; sc: number };
  const lanterns: L[] = [];
  let wait = 1 + r() * 3;
  let rects: FxRect[] = [];

  const edge = (side: number): Point => {
    const W = env.screenW;
    const H = env.screenH;
    if (side === 0) return [-20, r() * H];
    if (side === 1) return [W + 20, r() * H];
    if (side === 2) return [r() * W, H + 30];
    return [r() * W, -30];
  };
  function spawn() {
    const from = Math.floor(r() * 3); // left, right or bottom
    const to = from === 0 ? 1 : from === 1 ? 0 : 3;
    const a = edge(from);
    const d = edge(to);
    const pts: Point[] = [a, [r() * env.screenW, r() * env.screenH], [r() * env.screenW, r() * env.screenH], d];
    const length = Math.hypot(d[0] - a[0], d[1] - a[1]) * 1.3;
    lanterns.push({ pts, t: 0, dur: length / (22 + r() * 14), ph: r() * Math.PI * 2, sc: 0.8 + r() * 0.35 });
  }

  return {
    update(dt) {
      wait -= dt;
      if (lanterns.length < max && wait <= 0) {
        spawn();
        wait = 5 + r() * 10;
      }
      for (const l of lanterns) {
        l.t += dt / l.dur;
        l.ph += dt * 1.4;
      }
      for (let i = lanterns.length - 1; i >= 0; i--) if (lanterns[i].t >= 1) lanterns.splice(i, 1);
    },
    draw(g) {
      rects = [];
      for (const l of lanterns) {
        const [x, y] = bezier(l.pts, l.t);
        drawSprite(g, sprite, x, y, Math.sin(l.ph) * 0.12, l.sc, l.sc, 0.5);
        rects.push({ x: x - 14 * l.sc, y: y - 16 * l.sc, w: 28 * l.sc, h: 32 * l.sc });
      }
    },
    bounds: () => rects,
  };
}

const fx: ThemeFx = {
  normal: rising({ per1000: 10, sprites: [glow("#f2c94c", 1.4), glow("#d4a017", 1.1)], speed: [4, 9], sway: 3, alpha: 0.8 }),
  screen: screenLanterns,
  specials: [
    crossing({ sprite: envelope(16), duration: [3.5, 4.8], y: [14, 22], wave: 4, waveHz: 0.5, tilt: 0.15 }),
    crossing({ sprite: dragon(54), duration: [3, 4.2], y: [16, 20], wave: 3, waveHz: 0.9, faceDirection: true, alpha: 0.9 }),
  ],
};

export default fx;
