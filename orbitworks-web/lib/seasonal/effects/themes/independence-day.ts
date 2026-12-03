import type { ThemeFx } from "@/lib/seasonal/effects/types";
import { combine, floating, twinkle } from "@/lib/seasonal/effects/kit";
import { sparkle, star } from "@/lib/seasonal/effects/shapes";
import { fireworks } from "@/lib/seasonal/effects/fireworks";

// Independence Day. Normal: small stars floating + subtle sparks. Special: a
// small rocket launches into a brief firework (the shared fireworks).
const fx: ThemeFx = {
  normal: combine(
    floating({
      per1000: 6,
      sprites: [star("#b91c1c", 4), star("#1d4ed8", 4), star("#93c5fd", 3.5)],
      speedX: [4, 9],
      bob: 2,
      spin: [0.1, 0.3],
      alpha: [0.45, 0.8],
    }),
    twinkle({ per1000: 12, sprites: [sparkle("#f2c94c", 2.2), sparkle("#f87171", 2)], hz: [0.3, 0.7], alpha: [0, 0.85] })
  ),
  specials: [fireworks({ colors: ["#dc2626", "#2563eb", "#9ca3af"], rockets: 1 })],
};

export default fx;
