import type { ThemeFx } from "@/lib/seasonal/effects/types";
import { combine, falling, sweep, twinkle } from "@/lib/seasonal/effects/kit";
import { confetti, sparkle, star } from "@/lib/seasonal/effects/shapes";
import { fireworks } from "@/lib/seasonal/effects/fireworks";

// New Year's. Normal: gold/silver confetti falling through the banner and
// ~100px into the page (fading there) + twinkling stars. Specials: small
// fireworks (animate-ui based), a brief confetti sweep.
const COLORS = ["#d4a017", "#f2c94c", "#c0c7d0", "#9aa3ad", "#b8860b"];
const CONFETTI = COLORS.flatMap((c) => [confetti(c), confetti(c, 4, 4)]);

const fx: ThemeFx = {
  normal: combine(
    falling({ per1000: 16, sprites: CONFETTI, speed: [14, 28], sway: 6, spin: [1, 3], spill: true, alpha: 0.85 }),
    twinkle({
      per1000: 14,
      sprites: [sparkle("#f2c94c", 3), sparkle("#c0c7d0", 2.5), star("#d4a017", 2.5)],
      hz: [0.15, 0.4],
      alpha: [0.15, 0.9],
    })
  ),
  specials: [
    fireworks({ colors: ["#f2c94c", "#d4a017", "#c0c7d0", "#9aa3ad"], rockets: 2 }),
    sweep({ sprites: CONFETTI, count: 50, duration: 3 }),
  ],
};

export default fx;
