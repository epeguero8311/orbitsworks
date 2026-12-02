"use client";

import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { Bursts } from "@/components/seasonal/shared/Bursts";
import { STRIP_MAX_WIDTH, pseudoRandom, round1 } from "@/lib/seasonal/stripLayout";

// Holiday UI, New Year's: a light scatter of gold/silver confetti + tiny
// firework bursts now and then.
const COLORS = ["#d4a017", "#c0c7d0", "#f2c94c", "#9aa3ad", "#b8860b", "#e5e7eb"];
const PIECES = Array.from({ length: 200 }, (_, i) => ({
  x: round1(pseudoRandom(i, 11) * STRIP_MAX_WIDTH),
  y: round1(3 + pseudoRandom(i, 12) * 28),
  turn: Math.round(pseudoRandom(i, 13) * 180),
  color: COLORS[i % COLORS.length],
  dot: i % 4 === 0,
}));

export function NewYearStrip() {
  return (
    <HolidayStrip label="holiday decorations">
      {() => (
        <span className="holiday-art absolute inset-y-0 left-0" style={{ width: STRIP_MAX_WIDTH }}>
          <svg className="absolute inset-0 h-9" width={STRIP_MAX_WIDTH} focusable="false">
            {PIECES.map((p, i) =>
              p.dot ? (
                <circle key={i} cx={p.x} cy={p.y} r="1.5" fill={p.color} />
              ) : (
                <rect
                  key={i}
                  x={p.x}
                  y={p.y}
                  width="5"
                  height="2.2"
                  rx="0.5"
                  fill={p.color}
                  transform={`rotate(${p.turn} ${p.x + 2.5} ${p.y + 1.1})`}
                />
              )
            )}
          </svg>
          <Bursts colors={["#d4a017", "#9aa3ad", "#f2c94c"]} spacing={170} salt={21} />
        </span>
      )}
    </HolidayStrip>
  );
}
