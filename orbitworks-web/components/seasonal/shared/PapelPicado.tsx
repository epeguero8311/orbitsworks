"use client";

import { HangingString } from "@/components/seasonal/HangingString";
import { Marigold } from "@/components/seasonal/shared/Marigold";

// Holiday UI: a row of small papel picado flags (cut-paper bunting) that
// flutter (Cinco de Mayo, Dia de los Muertos). Cut-outs are real holes
// (fill-rule evenodd), so the page shows through. Optional: a marigold in
// place of every Nth flag. Goes inside <HolidayStrip>.

const EDGE = "M0 0 H20 V19 L17.5 22 L15 19 L12.5 22 L10 19 L7.5 22 L5 19 L2.5 22 L0 19 Z";
const dot = (x: number, y: number, r: number) => `M${x - r} ${y} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
const CUTS = [
  // diamond center, corner triangles, two dots + slot
  "M10 5 L12.6 8.3 L10 11.6 L7.4 8.3 Z M2.5 2.5 H6 L4.25 5.2 Z M14 2.5 H17.5 L15.75 5.2 Z " +
    dot(4.6, 14.5, 1.3) + " " + dot(15.4, 14.5, 1.3) + " M8 14 H12 V15.2 H8 Z",
  // flower of dots, side slots
  dot(10, 8.5, 1.6) + " " + dot(10, 4.6, 1.1) + " " + dot(10, 12.4, 1.1) + " " + dot(6.1, 8.5, 1.1) + " " +
    dot(13.9, 8.5, 1.1) + " M2.5 13.5 H7 V14.7 H2.5 Z M13 13.5 H17.5 V14.7 H13 Z " + dot(10, 16, 1),
];

export function PapelPicado({ colors, marigoldEvery = 0 }: { colors: string[]; marigoldEvery?: number }) {
  return (
    <HangingString
      spacing={28}
      itemWidth={20}
      itemHeight={24}
      wire="#9ca3af"
      low={4}
      high={2}
      itemClass="hol-flutter"
      origin="50% 0"
      durMin={2.5}
      durMax={4.5}
      salt={61}
      renderItem={(i) =>
        marigoldEvery > 0 && i % marigoldEvery === marigoldEvery - 1 ? (
          <svg viewBox="0 0 20 24" className="h-full w-full" focusable="false">
            <line x1="10" y1="0" x2="10" y2="4" stroke="#9ca3af" strokeWidth="0.8" />
            <Marigold cx={10} cy={10} r={6} />
          </svg>
        ) : (
          <svg viewBox="0 0 20 24" className="h-full w-full" focusable="false">
            <path d={`${EDGE} ${CUTS[i % CUTS.length]}`} fill={colors[i % colors.length]} fillRule="evenodd" />
          </svg>
        )
      }
    />
  );
}
