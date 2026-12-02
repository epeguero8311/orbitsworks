// Holiday UI, Christmas string lights: bulb layout + the per-browser light
// switch. Pure (no React), so tests run it under plain Node.

export const LIGHT_SPACING = 46; // px between bulbs; the wire waves once per 2 bulbs
export const LIGHT_COUNT = 56; // enough for a 2560px-wide screen; the rest is clipped
export const LIGHT_COLORS = ["#ef4444", "#f5b301", "#22c55e", "#3b82f6", "#ec4899"];
// Wire height (px from the strip top) at a bulb: low and high in turn.
const WIRE_LOW = 9;
const WIRE_HIGH = 3;

export interface LightBulb {
  x: number; // center, px from the strip's left
  y: number; // top of the socket, px
  rotateDeg: number;
  color: string;
  durationS: number; // one twinkle cycle
  delayS: number; // negative = already part-way through at load
}

// Same input, same "random" number in [0, 1): stable across renders and the
// server, but uneven enough that no two bulbs move together.
function pseudoRandom(i: number, salt: number): number {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function lightBulbs(count = LIGHT_COUNT): LightBulb[] {
  return Array.from({ length: count }, (_, i) => {
    const low = i % 2 === 0;
    const durationS = round1(6 + pseudoRandom(i, 1) * 8); // 6-14 s: calm
    return {
      x: LIGHT_SPACING / 2 + i * LIGHT_SPACING,
      y: low ? WIRE_LOW : WIRE_HIGH,
      rotateDeg: round1((low ? 1 : -1) * (5 + pseudoRandom(i, 2) * 8)),
      color: LIGHT_COLORS[i % LIGHT_COLORS.length],
      durationS,
      delayS: -round1(pseudoRandom(i, 3) * durationS),
    };
  });
}

// The wire: one smooth wave through every bulb's socket.
export function wirePath(count = LIGHT_COUNT): string {
  let d = `M0 ${WIRE_HIGH}`;
  for (let i = 0; i <= count; i++) {
    const x = LIGHT_SPACING / 2 + i * LIGHT_SPACING;
    const y = i % 2 === 0 ? WIRE_LOW : WIRE_HIGH;
    d += ` S${x - LIGHT_SPACING / 2} ${y} ${x} ${y}`;
  }
  return d;
}

// Light switch, remembered per browser. Default ON; storage that is missing,
// blocked or full never breaks anything.
export const LIGHTS_STORAGE_KEY = "orbitsworks.holidayLightsOn";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function readLightsOn(storage: StorageLike | undefined): boolean {
  try {
    return storage?.getItem(LIGHTS_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export function writeLightsOn(storage: StorageLike | undefined, on: boolean): void {
  try {
    storage?.setItem(LIGHTS_STORAGE_KEY, on ? "true" : "false");
  } catch {
    // Private mode / blocked: the switch still works for this page view.
  }
}
