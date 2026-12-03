import type { SpriteSpec } from "@/lib/seasonal/effects/kit";

// Holiday UI effects: small shapes, drawn once into a sprite (engine caches
// by key). Path2D is created only while drawing (never at import), so tests
// can load these under Node with a stub.

const TAU = Math.PI * 2;
const p2d = (d: string) => new Path2D(d);
// "#rrggbb" -> same color, fully transparent (for soft gradient edges).
const clear = (hex: string) => `${hex}00`;

export const confetti = (color: string, w = 6, h = 3): SpriteSpec => ({
  key: `confetti:${color}:${w}:${h}`,
  w,
  h,
  draw: (g) => {
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
  },
});

export const dot = (color: string, r: number): SpriteSpec => ({
  key: `dot:${color}:${r}`,
  w: 2 * r,
  h: 2 * r,
  draw: (g) => {
    g.fillStyle = color;
    g.beginPath();
    g.arc(r, r, r, 0, TAU);
    g.fill();
  },
});

// Soft round glow: solid core, fading edge.
export const glow = (color: string, r: number): SpriteSpec => ({
  key: `glow:${color}:${r}`,
  w: 4 * r,
  h: 4 * r,
  draw: (g) => {
    const grad = g.createRadialGradient(2 * r, 2 * r, 0, 2 * r, 2 * r, 2 * r);
    grad.addColorStop(0, color);
    grad.addColorStop(0.3, color);
    grad.addColorStop(1, clear(color));
    g.fillStyle = grad;
    g.fillRect(0, 0, 4 * r, 4 * r);
  },
});

export const star = (color: string, r: number, points = 5, inner = 0.45): SpriteSpec => ({
  key: `star:${color}:${r}:${points}:${inner}`,
  w: 2 * r,
  h: 2 * r,
  draw: (g) => {
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / points;
      const rr = i % 2 ? r * inner : r;
      g.lineTo(r + Math.cos(a) * rr, r + Math.sin(a) * rr);
    }
    g.closePath();
    g.fill();
  },
});

export const sparkle = (color: string, r: number): SpriteSpec => star(color, r, 4, 0.28);

const HEART =
  "M7 15 C7 15 0.5 10.5 0.5 6.5 C0.5 4.3 2.2 3 4 3 C5.4 3 6.4 3.8 7 5 C7.6 3.8 8.6 3 10 3 C11.8 3 13.5 4.3 13.5 6.5 C13.5 10.5 7 15 7 15 Z";
export const heart = (color: string, size: number): SpriteSpec => ({
  key: `heart:${color}:${size}`,
  w: size,
  h: size * 0.93,
  draw: (g) => {
    const s = size / 13.4;
    g.scale(s, s);
    g.translate(-0.3, -2.9);
    g.fillStyle = color;
    g.fill(p2d(HEART));
  },
});

export const petal = (color: string, w = 4, h = 7): SpriteSpec => ({
  key: `petal:${color}:${w}:${h}`,
  w,
  h,
  draw: (g) => {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, TAU);
    g.fill();
  },
});

const LEAF =
  "M8 3 L9.4 6 L12.5 5 L11.5 8.2 L15 9.5 L11.8 11 L12.8 14 L9.4 12.8 L8 16 L6.6 12.8 L3.2 14 L4.2 11 L1 9.5 L4.5 8.2 L3.5 5 L6.6 6 Z";
export const leaf = (color: string, size: number): SpriteSpec => ({
  key: `leaf:${color}:${size}`,
  w: size,
  h: size * 0.93,
  draw: (g) => {
    const s = size / 14;
    g.scale(s, s);
    g.translate(-1, -3);
    g.fillStyle = color;
    g.fill(p2d(LEAF));
    g.strokeStyle = "rgba(0,0,0,0.18)";
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(8, 5);
    g.lineTo(8, 15.5);
    g.stroke();
  },
});

// Wings open (the effect squashes the width to flap).
export const butterfly = (wing: string, lower: string, size: number): SpriteSpec => ({
  key: `butterfly:${wing}:${lower}:${size}`,
  w: size,
  h: size * 0.75,
  draw: (g) => {
    const s = size / 12;
    g.scale(s, s);
    g.fillStyle = wing;
    g.beginPath();
    g.ellipse(3.4, 3.2, 3.2, 2.5, -0.5, 0, TAU);
    g.ellipse(8.6, 3.2, 3.2, 2.5, 0.5, 0, TAU);
    g.fill();
    g.fillStyle = lower;
    g.beginPath();
    g.ellipse(4, 6.4, 2.1, 1.7, 0.4, 0, TAU);
    g.ellipse(8, 6.4, 2.1, 1.7, -0.4, 0, TAU);
    g.fill();
    g.fillStyle = "#3f2a1d";
    g.fillRect(5.6, 2, 0.8, 6);
  },
});

const GHOST = "M6.5 1 C10 1 12 3.6 12 7.2 V13 L10.4 11.8 L8.8 13 L7.2 11.8 L5.6 13 L4 11.8 L2.4 13 L1 12 V7.2 C1 3.6 3 1 6.5 1 Z";
export const ghost = (size: number): SpriteSpec => ({
  key: `ghost:${size}`,
  w: size,
  h: size * 1.08,
  draw: (g) => {
    const s = size / 13;
    g.scale(s, s);
    g.fillStyle = "#ffffff";
    g.strokeStyle = "#cbd5e1";
    g.lineWidth = 0.8;
    const d = p2d(GHOST);
    g.fill(d);
    g.stroke(d);
    g.fillStyle = "#374151";
    g.beginPath();
    g.ellipse(4.8, 6, 0.8, 1.1, 0, 0, TAU);
    g.ellipse(8.2, 6, 0.8, 1.1, 0, 0, TAU);
    g.fill();
  },
});

const BAT =
  "M8 6.5 C7 6.5 6.6 7.5 6.6 8.3 C5.6 7.2 4.2 6.8 2.8 7.3 C3.4 7.8 3.4 8.6 3 9.2 C1.9 8.9 1 9.1 0.3 9.7 C2 10 3.6 10.8 4.6 12 " +
  "C5.2 11.2 6.2 10.9 7 11.2 L8 12.6 L9 11.2 C9.8 10.9 10.8 11.2 11.4 12 C12.4 10.8 14 10 15.7 9.7 C15 9.1 14.1 8.9 13 9.2 " +
  "C12.6 8.6 12.6 7.8 13.2 7.3 C11.8 6.8 10.4 7.2 9.4 8.3 C9.4 7.5 9 6.5 8 6.5 Z";
export const bat = (size: number): SpriteSpec => ({
  key: `bat:${size}`,
  w: size,
  h: size * 0.45,
  draw: (g) => {
    const s = size / 16;
    g.scale(s, s);
    g.translate(0, -5.8);
    g.fillStyle = "#1f2937";
    g.fill(p2d(BAT));
  },
});

const LEAF3 =
  "M0 0 C-1 -1.5 -3.5 -2 -3.5 -4 C-3.5 -5.3 -2.4 -6 -1.5 -6 C-0.7 -6 -0.2 -5.5 0 -5 C0.2 -5.5 0.7 -6 1.5 -6 C2.4 -6 3.5 -5.3 3.5 -4 C3.5 -2 1 -1.5 0 0 Z";
export const shamrock = (color: string, size: number): SpriteSpec => ({
  key: `shamrock:${color}:${size}`,
  w: size,
  h: size,
  draw: (g) => {
    const s = size / 14;
    g.scale(s, s);
    g.strokeStyle = "#15803d";
    g.lineWidth = 1.1;
    g.beginPath();
    g.moveTo(7, 7.5);
    g.quadraticCurveTo(7.6, 11, 9, 13.5);
    g.stroke();
    g.fillStyle = color;
    const d = p2d(LEAF3);
    for (const a of [0, 120, 240]) {
      g.save();
      g.translate(7, 7.5);
      g.rotate((a * Math.PI) / 180);
      g.fill(d);
      g.restore();
    }
  },
});

export const coin = (size: number): SpriteSpec => ({
  key: `coin:${size}`,
  w: size,
  h: size,
  draw: (g) => {
    const r = size / 2;
    g.fillStyle = "#d4a017";
    g.beginPath();
    g.arc(r, r, r, 0, TAU);
    g.fill();
    g.strokeStyle = "#f2c94c";
    g.lineWidth = size * 0.1;
    g.beginPath();
    g.arc(r, r, r * 0.62, 0, TAU);
    g.stroke();
    g.fillStyle = "rgba(255,255,255,0.55)";
    g.beginPath();
    g.arc(r * 0.7, r * 0.65, r * 0.18, 0, TAU);
    g.fill();
  },
});

export const envelope = (size: number): SpriteSpec => ({
  key: `envelope:${size}`,
  w: size,
  h: size * 0.68,
  draw: (g) => {
    const s = size / 14;
    g.scale(s, s);
    g.fillStyle = "#dc2626";
    g.fillRect(0, 0, 14, 9.5);
    g.strokeStyle = "#b91c1c";
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(7, 4.6);
    g.lineTo(14, 0);
    g.stroke();
    g.fillStyle = "#f2c94c";
    g.beginPath();
    g.arc(7, 4.9, 1.6, 0, TAU);
    g.fill();
  },
});

// Small gold dragon silhouette, facing right.
const DRAGON =
  "M0 8 C5 3 11 3 17 7 S29 12 35 6 L38 3.5 L41 3 L40 4.6 L46 5.6 L41.5 7.2 L44 9.4 L39 8.6 L36 9.6 " +
  "C30 14.5 23.5 13.5 17.5 9.8 S6 6.4 0 8 Z M14 6.2 L15.5 2.6 L17 6.4 Z M22 9.2 L23.8 5.6 L25.2 9.6 Z M29 8.6 L31 5 L32 8.8 Z";
export const dragon = (size: number): SpriteSpec => ({
  key: `dragon:${size}`,
  w: size,
  h: size * 0.33,
  draw: (g) => {
    const s = size / 46;
    g.scale(s, s);
    g.fillStyle = "#d4a017";
    g.fill(p2d(DRAGON));
  },
});

// Cupid's arrow pointing right: shaft, heart tip, fletching.
export const arrow = (size: number): SpriteSpec => ({
  key: `arrow:${size}`,
  w: size,
  h: size * 0.3,
  draw: (g) => {
    const s = size / 34;
    g.scale(s, s);
    g.strokeStyle = "#a16207";
    g.lineWidth = 1.1;
    g.beginPath();
    g.moveTo(3, 5);
    g.lineTo(28, 5);
    g.stroke();
    g.fillStyle = "#f9a8d4";
    g.beginPath();
    g.moveTo(0, 2);
    g.lineTo(5, 5);
    g.lineTo(0, 8);
    g.moveTo(3, 2);
    g.lineTo(8, 5);
    g.lineTo(3, 8);
    g.fill();
    g.save();
    g.translate(26, 0.6);
    g.scale(0.55, 0.55);
    g.fillStyle = "#e11d48";
    g.fill(p2d(HEART));
    g.restore();
  },
});

const EGG = "M6 3 C9.5 3 11.5 9 11.5 12.5 C11.5 16 9 18.5 6 18.5 C3 18.5 0.5 16 0.5 12.5 C0.5 9 2.5 3 6 3 Z";
export const egg = (color: string, size: number): SpriteSpec => ({
  key: `egg:${color}:${size}`,
  w: size * 0.75,
  h: size,
  draw: (g) => {
    const s = size / 16;
    g.scale(s, s);
    g.translate(-0.3, -2.8);
    g.fillStyle = color;
    g.strokeStyle = "rgba(0,0,0,0.14)";
    g.lineWidth = 0.6;
    const d = p2d(EGG);
    g.fill(d);
    g.stroke(d);
    g.strokeStyle = "#ffffff";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(1.2, 11);
    for (let x = 3, up = true; x <= 11; x += 1.8, up = !up) g.lineTo(x, up ? 9.6 : 11);
    g.stroke();
  },
});

// Marigold head, drawn around (r, r).
export function drawMarigold(g: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  g.fillStyle = "#f59e0b";
  for (let k = 0; k < 10; k++) {
    const a = (k * TAU) / 10;
    g.beginPath();
    g.arc(cx + Math.cos(a) * r * 0.6, cy + Math.sin(a) * r * 0.6, r * 0.42, 0, TAU);
    g.fill();
  }
  g.fillStyle = "#ea580c";
  for (let k = 0; k < 7; k++) {
    const a = (k * TAU) / 7;
    g.beginPath();
    g.arc(cx + Math.cos(a) * r * 0.3, cy + Math.sin(a) * r * 0.3, r * 0.34, 0, TAU);
    g.fill();
  }
  g.fillStyle = "#c2410c";
  g.beginPath();
  g.arc(cx, cy, r * 0.22, 0, TAU);
  g.fill();
}

export const marigold = (r: number): SpriteSpec => ({
  key: `marigold:${r}`,
  w: 2 * r,
  h: 2 * r,
  draw: (g) => drawMarigold(g, r, r, r),
});

// Red lantern, 14 x 21.
export function drawLantern(g: CanvasRenderingContext2D) {
  g.fillStyle = "#d4a017";
  g.fillRect(4, 0.5, 6, 2.2);
  g.fillStyle = "#dc2626";
  g.beginPath();
  g.ellipse(7, 10, 6.4, 6.6, 0, 0, TAU);
  g.fill();
  g.strokeStyle = "#b91c1c";
  g.lineWidth = 0.7;
  g.beginPath();
  g.ellipse(7, 10, 3.2, 6.6, 0, 0, TAU);
  g.moveTo(7, 3.4);
  g.lineTo(7, 16.6);
  g.stroke();
  g.fillStyle = "#d4a017";
  g.fillRect(4.8, 16.2, 4.4, 1.8);
  g.strokeStyle = "#d4a017";
  g.lineWidth = 0.7;
  g.beginPath();
  g.moveTo(7, 18);
  g.lineTo(7, 21);
  g.moveTo(6, 18);
  g.lineTo(5.6, 20.6);
  g.moveTo(8, 18);
  g.lineTo(8.4, 20.6);
  g.stroke();
}

export const lantern: SpriteSpec = { key: "lantern", w: 14, h: 21, draw: drawLantern };

// Star pinata: round body, five bright cones, paper fringe. 22 x 22.
export const pinata: SpriteSpec = {
  key: "pinata",
  w: 22,
  h: 22,
  draw: (g) => {
    const colors = ["#e11d48", "#f59e0b", "#16a34a", "#2563eb", "#db2777"];
    for (let k = 0; k < 5; k++) {
      const a = -Math.PI / 2 + (k * TAU) / 5;
      g.fillStyle = colors[k];
      g.beginPath();
      g.moveTo(11 + Math.cos(a - 0.35) * 5, 11 + Math.sin(a - 0.35) * 5);
      g.lineTo(11 + Math.cos(a) * 10.5, 11 + Math.sin(a) * 10.5);
      g.lineTo(11 + Math.cos(a + 0.35) * 5, 11 + Math.sin(a + 0.35) * 5);
      g.fill();
    }
    g.fillStyle = "#fde68a";
    g.beginPath();
    g.arc(11, 11, 5.6, 0, TAU);
    g.fill();
    g.fillStyle = "#f472b6";
    g.fillRect(5.6, 10, 10.8, 1.6);
    g.fillStyle = "#38bdf8";
    g.fillRect(6.4, 12.6, 9.2, 1.4);
  },
};
