import type { FxEnv, FxSpecial, ThemeFx } from "@/lib/seasonal/effects/types";
import { combine, drawSprite, falling, floating, pick, spriteOf, timed } from "@/lib/seasonal/effects/kit";
import { butterfly, egg, petal } from "@/lib/seasonal/effects/shapes";

// Easter. Normal: petals drifting down + tiny butterflies. Special: an egg
// rolls in, pauses with a little wobble, rolls out.
const PASTELS = ["#fbcfe8", "#bfdbfe", "#bbf7d0", "#fde68a", "#ddd6fe"];

function eggRoll(env: FxEnv): FxSpecial {
  const s = spriteOf(env, egg(pick(env.random, PASTELS), 16));
  const dir = env.random() < 0.5 ? 1 : -1;
  const stopAt = env.width * (0.3 + env.random() * 0.4);
  const start = dir > 0 ? -12 : env.width + 12;
  const end = dir > 0 ? env.width + 12 : -12;
  const radius = 6;
  const inT = 1.3;
  const pauseT = 1.1;
  const outT = 1.3;
  return timed(
    inT + pauseT + outT,
    () => {},
    (g, t) => {
      let x: number;
      let wobble = 0;
      if (t < inT) {
        const k = 1 - Math.pow(1 - t / inT, 2); // ease out
        x = start + (stopAt - start) * k;
      } else if (t < inT + pauseT) {
        x = stopAt;
        const p = t - inT;
        wobble = Math.sin(p * 14) * 0.1 * Math.exp(-p * 2.5);
      } else {
        const k = Math.pow((t - inT - pauseT) / outT, 2); // ease in
        x = stopAt + (end - stopAt) * k;
      }
      drawSprite(g, s, x, env.bannerH - 9, (x - start) / radius + wobble);
    }
  );
}

const fx: ThemeFx = {
  normal: combine(
    falling({ per1000: 8, sprites: [petal("#fbcfe8"), petal("#fde68a", 3, 5), petal("#ddd6fe")], speed: [6, 12], sway: 8, spin: [0.5, 1.5], alpha: 0.8 }),
    floating({
      per1000: 3,
      sprites: [butterfly("#fbbf24", "#fde68a", 10), butterfly("#a78bfa", "#ddd6fe", 10), butterfly("#f472b6", "#fbcfe8", 10)],
      speedX: [10, 20],
      bob: 5,
      flapHz: [3, 5],
      alpha: [0.8, 0.95],
    })
  ),
  specials: [eggRoll],
};

export default fx;
