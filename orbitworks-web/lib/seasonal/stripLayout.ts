// Holiday UI: shared layout math for the decoration strip (the row under the
// top bar). Pure, plain Node testable.

// Same input, same "random" number in [0, 1): stable across renders and the
// server, but uneven enough that no two items move together.
export function pseudoRandom(i: number, salt: number): number {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

export const round1 = (n: number) => Math.round(n * 10) / 10;

// Wide enough for a 2560px screen; the strip clips the rest.
export const STRIP_MAX_WIDTH = 2600;

export function stripCount(spacing: number): number {
  return Math.ceil(STRIP_MAX_WIDTH / spacing);
}

// Where each item hangs on a wavy string: low and high in turn.
export function stringPoints(count: number, spacing: number, low: number, high: number): { x: number; y: number }[] {
  return Array.from({ length: count }, (_, i) => ({ x: spacing / 2 + i * spacing, y: i % 2 === 0 ? low : high }));
}

// The string: one smooth wave through every item's hanging point.
export function wirePath(count: number, spacing: number, low: number, high: number): string {
  let d = `M0 ${high}`;
  for (let i = 0; i <= count; i++) {
    const x = spacing / 2 + i * spacing;
    const y = i % 2 === 0 ? low : high;
    d += ` S${x - spacing / 2} ${y} ${x} ${y}`;
  }
  return d;
}

// Per-item animation timing: a duration in [min, max] and a negative delay
// (already part-way through at load), as CSS custom properties.
export function itemTiming(i: number, salt: number, min: number, max: number): { "--hol-dur": string; "--hol-delay": string } {
  const dur = round1(min + pseudoRandom(i, salt) * (max - min));
  return { "--hol-dur": `${dur}s`, "--hol-delay": `${-round1(pseudoRandom(i, salt + 1) * dur)}s` };
}
