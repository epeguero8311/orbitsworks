"use client";

import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { HangingString } from "@/components/seasonal/HangingString";
import { pseudoRandom } from "@/lib/seasonal/stripLayout";

// Holiday UI, Thanksgiving: an autumn leaf garland (still). Falling leaves,
// warm glow and the big leaf: lib/seasonal/effects/themes/thanksgiving.ts.
// No Orbit icon accent.
const COLORS = ["#c2410c", "#d97706", "#b45309", "#a16207", "#dc2626"];
const LEAF =
  "M8 3 L9.4 6 L12.5 5 L11.5 8.2 L15 9.5 L11.8 11 L12.8 14 L9.4 12.8 L8 16 L6.6 12.8 L3.2 14 L4.2 11 L1 9.5 L4.5 8.2 L3.5 5 L6.6 6 Z";

function Leaf({ color, turn }: { color: string; turn: number }) {
  return (
    <svg viewBox="0 0 16 18" className="h-full w-full" focusable="false">
      <g transform={`rotate(${turn} 8 9)`}>
        <path d={LEAF} fill={color} />
        <line x1="8" y1="5" x2="8" y2="15.5" stroke="rgba(0,0,0,0.18)" strokeWidth="0.6" />
      </g>
    </svg>
  );
}

export function ThanksgivingStrip() {
  return (
    <HolidayStrip label="holiday decorations" theme="thanksgiving">
      {() => (
        <HangingString
          spacing={32}
          itemWidth={16}
          itemHeight={18}
          wire="#92400e"
          low={6}
          high={3}
          renderItem={(i) => {
            const color = COLORS[i % COLORS.length];
            const turn = Math.round((pseudoRandom(i, 121) - 0.5) * 24);
            return <Leaf color={color} turn={turn} />;
          }}
        />
      )}
    </HolidayStrip>
  );
}
