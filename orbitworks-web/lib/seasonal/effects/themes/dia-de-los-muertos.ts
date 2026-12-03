import type { FxEnv, FxSpecial, ThemeFx } from "@/lib/seasonal/effects/types";
import { combine, crossing, drawSprite, falling, floating, spriteOf, timed } from "@/lib/seasonal/effects/kit";
import { butterfly, marigold, petal } from "@/lib/seasonal/effects/shapes";

// Dia de los Muertos. Normal: marigold petals falling + butterflies.
// Specials: a decorative butterfly crosses, a marigold wreath fades in and
// out. (No skulls.)

function wreath(env: FxEnv): FxSpecial {
  const flower = spriteOf(env, marigold(4));
  const green = spriteOf(env, petal("#16a34a", 2.5, 5));
  const cx = env.width * (0.15 + env.random() * 0.7);
  const cy = env.bannerH / 2;
  const dur = 3.4;
  return timed(
    dur,
    () => {},
    (g, t) => {
      const a = Math.min(1, t / 0.8, (dur - t) / 0.8);
      const sc = 0.85 + 0.15 * Math.min(1, t / 0.8);
      for (let k = 0; k < 10; k++) {
        const ang = (k / 10) * Math.PI * 2;
        const leafAng = ang + Math.PI / 10;
        drawSprite(g, green, cx + Math.cos(leafAng) * 11 * sc, cy + Math.sin(leafAng) * 11 * sc, leafAng, sc, sc, a);
        drawSprite(g, flower, cx + Math.cos(ang) * 11 * sc, cy + Math.sin(ang) * 11 * sc, 0, sc, sc, a);
      }
    }
  );
}

const fx: ThemeFx = {
  normal: combine(
    falling({
      per1000: 12,
      sprites: [petal("#f59e0b", 3, 5), petal("#ea580c", 3, 5), petal("#fbbf24", 3, 4)],
      speed: [8, 15],
      sway: 6,
      spin: [1, 2.5],
      alpha: 0.85,
    }),
    floating({
      per1000: 3,
      sprites: [butterfly("#f97316", "#fdba74", 10), butterfly("#7c3aed", "#c4b5fd", 10)],
      speedX: [10, 18],
      bob: 5,
      flapHz: [3, 5],
      alpha: [0.8, 0.95],
    })
  ),
  specials: [crossing({ sprite: butterfly("#db2777", "#f59e0b", 22), duration: [3.5, 4.5], y: [14, 22], wave: 6, waveHz: 0.7, flapHz: 2.2 }), wreath],
};

export default fx;
