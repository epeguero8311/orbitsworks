import type { FxEnv, FxSpecial, ThemeFx } from "@/lib/seasonal/effects/types";
import { combine, crossing, floating, timed } from "@/lib/seasonal/effects/kit";
import { bat, ghost } from "@/lib/seasonal/effects/shapes";

// Halloween. Normal: slowly floating see-through ghosts + tiny drifting bats.
// Specials: a small spider drops in on its thread and pulls back up, a ghost
// passes.

function spider(env: FxEnv): FxSpecial {
  const x = env.width * (0.1 + env.random() * 0.8);
  const dur = 3.3;
  const depth = 50;
  const drop = (t: number) =>
    t < 1.1
      ? depth * (1 - Math.pow(1 - t / 1.1, 3))
      : t < 2.3
        ? depth + Math.sin((t - 1.1) * 5) * 2
        : depth * Math.max(0, 1 - Math.pow((t - 2.3) / 1, 2));
  return timed(
    dur,
    () => {},
    (g, t) => {
      const y = drop(t);
      g.save();
      g.strokeStyle = "rgba(107,114,128,0.7)";
      g.lineWidth = 0.6;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, y);
      g.stroke();
      g.strokeStyle = "#1f2937";
      g.lineWidth = 0.9;
      const wiggle = Math.sin(t * 9) * 0.6;
      for (const side of [-1, 1]) {
        for (let k = 0; k < 4; k++) {
          const ly = y + 1 + k * 1.4;
          g.beginPath();
          g.moveTo(x, ly);
          g.lineTo(x + side * 3.5, ly - 1.2 + wiggle);
          g.lineTo(x + side * 5.2, ly + 1.6);
          g.stroke();
        }
      }
      g.fillStyle = "#1f2937";
      g.beginPath();
      g.arc(x, y + 3, 2.6, 0, Math.PI * 2);
      g.arc(x, y, 1.6, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  );
}

const fx: ThemeFx = {
  normal: combine(
    floating({ per1000: 2.5, sprites: [ghost(11)], speedX: [6, 12], bob: 4, alpha: [0.35, 0.6] }),
    floating({ per1000: 4, sprites: [bat(10)], speedX: [12, 22], bob: 3, flapHz: [4, 6], alpha: [0.7, 0.9], y: [6, 20] })
  ),
  specials: [spider, crossing({ sprite: ghost(18), duration: [3.5, 4.5], y: [16, 20], wave: 5, waveHz: 0.6, alpha: 0.75 })],
};

export default fx;
