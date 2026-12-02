// Holiday UI effects: when the next SPECIAL effect starts. Pure (no DOM), so
// tests drive it with a fake clock.
// - Random gap of 20-40 s, counted only while no special runs (never two at
//   once) and only while the engine runs (it stops when the tab is hidden).
// - A long frame (or a tab coming back) moves the clock at most MAX_STEP_MS,
//   so nothing fires in a burst.
// - forced (localhost preview, &fx=now): first one right away, then each
//   special in turn with a short gap.

export const SPECIAL_MIN_MS = 20_000;
export const SPECIAL_MAX_MS = 40_000;
export const MAX_STEP_MS = 100;
export const FORCED_FIRST_MS = 600;
export const FORCED_GAP_MS = 1_500;

export interface SpecialScheduler {
  // Called every frame; true = start a special now.
  advance(stepMs: number, specialRunning: boolean): boolean;
  remainingMs(): number;
}

export function createSpecialScheduler(opts: { random?: () => number; forced?: boolean } = {}): SpecialScheduler {
  const random = opts.random ?? Math.random;
  const forced = opts.forced === true;
  const nextGap = () => (forced ? FORCED_GAP_MS : SPECIAL_MIN_MS + random() * (SPECIAL_MAX_MS - SPECIAL_MIN_MS));
  let remaining = forced ? FORCED_FIRST_MS : nextGap();
  return {
    advance(stepMs, specialRunning) {
      if (specialRunning) return false;
      remaining -= Math.min(Math.max(stepMs, 0), MAX_STEP_MS);
      if (remaining > 0) return false;
      remaining = nextGap();
      return true;
    },
    remainingMs: () => remaining,
  };
}

// Which special: never the same one twice in a row; forced = in turn.
export function pickSpecial(count: number, last: number, random: () => number, forced: boolean): number {
  if (count <= 1) return 0;
  if (forced) return (last + 1) % count;
  if (last < 0) return Math.floor(random() * count) % count;
  const i = Math.floor(random() * (count - 1)) % (count - 1);
  return i >= last ? i + 1 : i;
}
