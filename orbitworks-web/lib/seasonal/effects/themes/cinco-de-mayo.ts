import type { FxEnv, FxSpecial, Sprite, ThemeFx } from "@/lib/seasonal/effects/types";
import { drawSprite, falling, pick, spriteOf, timed } from "@/lib/seasonal/effects/kit";
import { confetti, dot, pinata } from "@/lib/seasonal/effects/shapes";

// Cinco de Mayo. Normal: subtle confetti in the banner (the papel picado
// sways, CSS). Special: a small pinata swings in on its rope, drops a few
// bits of candy, swings back up.
const COLORS = ["#e11d48", "#f59e0b", "#16a34a", "#2563eb", "#db2777", "#7c3aed"];

function pinataSwing(env: FxEnv): FxSpecial {
  const r = env.random;
  const body = spriteOf(env, pinata);
  const ax = env.width * (0.2 + r() * 0.6);
  const dur = 4.4;
  type Candy = { x: number; y: number; vx: number; vy: number; s: Sprite };
  const candy: Candy[] = [];
  let dropped = false;
  const rope = (t: number) => (t < 0.7 ? 20 * (1 - Math.pow(1 - t / 0.7, 2)) : t > 3.4 ? 20 * Math.max(0, 1 - (t - 3.4) / 0.8) : 20);
  const swing = (t: number) => 0.45 * Math.exp(-0.6 * t) * Math.sin(2.6 * t) + 0.05 * Math.sin(1.7 * t);
  const end = (t: number) => {
    const L = rope(t);
    return [ax + Math.sin(swing(t)) * L, Math.cos(swing(t)) * L] as const;
  };
  return timed(
    dur,
    (t, dt) => {
      if (!dropped && t >= 1.9) {
        dropped = true;
        const [x, y] = end(t);
        for (let i = 0; i < 7; i++) {
          candy.push({ x, y: y + 18, vx: (r() - 0.5) * 60, vy: -20 + r() * 30, s: spriteOf(env, dot(pick(r, COLORS), 1.6)) });
        }
      }
      for (const c of candy) {
        c.vy += 160 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
      }
    },
    (g, t) => {
      const [x, y] = end(t);
      g.save();
      g.strokeStyle = "#a16207";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(ax, 0);
      g.lineTo(x, y);
      g.stroke();
      g.restore();
      drawSprite(g, body, x, y + 10, swing(t));
      for (const c of candy) drawSprite(g, c.s, c.x, c.y, 0, 1, 1, Math.max(0, 1 - (c.y - env.bannerH) / env.spillH));
    }
  );
}

const fx: ThemeFx = {
  normal: falling({ per1000: 10, sprites: COLORS.map((c) => confetti(c, 4, 3)), speed: [8, 16], sway: 5, spin: [1, 3], alpha: 0.75 }),
  specials: [pinataSwing],
};

export default fx;
