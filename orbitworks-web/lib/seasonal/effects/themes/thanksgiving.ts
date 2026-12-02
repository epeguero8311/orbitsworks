import type { ThemeFx } from "@/lib/seasonal/effects/types";
import { combine, crossing, falling, rising } from "@/lib/seasonal/effects/kit";
import { glow, leaf } from "@/lib/seasonal/effects/shapes";

// Thanksgiving. Normal: leaves falling + warm glowing particles rising.
// Special: one larger leaf blows across.
const COLORS = ["#c2410c", "#d97706", "#b45309", "#a16207", "#dc2626"];

const fx: ThemeFx = {
  normal: combine(
    falling({ per1000: 6, sprites: COLORS.map((c) => leaf(c, 9)), speed: [10, 18], sway: 10, spin: [0.6, 1.6], alpha: 0.9 }),
    rising({ per1000: 8, sprites: [glow("#f59e0b", 1.3), glow("#fb923c", 1.1)], speed: [4, 8], sway: 3, alpha: 0.75 })
  ),
  specials: [crossing({ sprite: leaf("#c2410c", 22), duration: [3, 4], y: [12, 22], wave: 8, waveHz: 0.7, spin: 2.5, arc: 4 })],
};

export default fx;
