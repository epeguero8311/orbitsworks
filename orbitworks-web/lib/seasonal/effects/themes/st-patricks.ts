import type { FxEnv, FxSpecial, ThemeFx } from "@/lib/seasonal/effects/types";
import { combine, drawSprite, floating, spriteOf, timed, twinkle } from "@/lib/seasonal/effects/kit";
import { coin, shamrock, sparkle } from "@/lib/seasonal/effects/shapes";

// St. Patrick's Day. Normal: shamrocks slowly turning as they drift + gold
// sparkles. Specials: a small rainbow draws itself and fades, gold coins
// roll across.
const GREENS = ["#16a34a", "#22c55e", "#15803d"];
const RAINBOW = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#3b82f6", "#8b5cf6"];

function rainbow(env: FxEnv): FxSpecial {
  const cx = env.width * (0.15 + env.random() * 0.7);
  const baseY = env.bannerH - 1;
  const dur = 3.4;
  return timed(
    dur,
    () => {},
    (g, t) => {
      const a = 0.75 * Math.min(1, t / 0.6, (dur - t) / 0.8);
      const sweepTo = Math.PI + Math.PI * Math.min(1, t / 0.9);
      g.save();
      g.globalAlpha = Math.max(0, a);
      g.lineWidth = 2.4;
      RAINBOW.forEach((color, i) => {
        g.strokeStyle = color;
        g.beginPath();
        g.arc(cx, baseY, 26 - i * 2.6, Math.PI, sweepTo);
        g.stroke();
      });
      g.restore();
    }
  );
}

function coins(env: FxEnv): FxSpecial {
  const s = spriteOf(env, coin(9));
  const dir = env.random() < 0.5 ? 1 : -1;
  const dur = 3.6;
  const distance = env.width + 90;
  return timed(
    dur,
    () => {},
    (g, t) => {
      const travelled = (t / dur) * distance;
      for (let i = 0; i < 4; i++) {
        const along = travelled - i * 14 - 10;
        const x = dir > 0 ? along : env.width - along;
        const y = env.bannerH - 6 - Math.abs(Math.sin(t * 7 + i)) * 1.5;
        drawSprite(g, s, x, y, (along / 4.5) * dir);
      }
    }
  );
}

const fx: ThemeFx = {
  normal: combine(
    floating({ per1000: 6, sprites: GREENS.map((c) => shamrock(c, 11)), speedX: [5, 10], bob: 2, spin: [0.2, 0.5], alpha: [0.5, 0.8] }),
    twinkle({ per1000: 12, sprites: [sparkle("#f2c94c", 2.5), sparkle("#d4a017", 2)], hz: [0.2, 0.5], alpha: [0.1, 0.9] })
  ),
  specials: [rainbow, coins],
};

export default fx;
