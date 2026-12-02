import type { ThemeFx } from "@/lib/seasonal/effects/types";
import { burst, combine, crossing, floating, twinkle } from "@/lib/seasonal/effects/kit";
import { arrow, heart, sparkle } from "@/lib/seasonal/effects/shapes";

// Valentine's Day. Normal: hearts floating with a soft pulse + tiny
// sparkles. Specials: cupid's arrow shoots across, a heart briefly bursts.
const PINKS = ["#f43f5e", "#f9a8d4", "#e11d48", "#fb7185"];

const fx: ThemeFx = {
  normal: combine(
    floating({ per1000: 7, sprites: PINKS.map((c) => heart(c, 9)), speedX: [6, 14], bob: 3, pulse: 0.12, alpha: [0.45, 0.8] }),
    twinkle({ per1000: 12, sprites: [sparkle("#f472b6", 2.5), sparkle("#fda4af", 2)], hz: [0.2, 0.5], alpha: [0.1, 0.85] })
  ),
  specials: [
    crossing({ sprite: arrow(34), duration: [2, 2.6], y: [12, 24], arc: 6, faceDirection: true }),
    burst({ sprites: PINKS.map((c) => heart(c, 6)), count: 12, speed: [40, 80], gravity: 20, pop: heart("#e11d48", 14), duration: 2.4 }),
  ],
};

export default fx;
