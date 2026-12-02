"use client";

import type { CSSProperties, ReactNode } from "react";
import { itemTiming, stringPoints, stripCount, wirePath } from "@/lib/seasonal/stripLayout";

// Holiday UI: a wavy string across the strip with one small item hanging at
// each point (hearts, eggs, flags...). Each item sits in a span with its own
// --hol-dur / --hol-delay, so an animation class in app/seasonal.css moves
// every item on its own time. Goes inside <HolidayStrip>.
export function HangingString({
  spacing,
  itemWidth,
  itemHeight,
  wire,
  renderItem,
  itemClass = "",
  origin = "50% 0",
  low = 9,
  high = 3,
  durMin = 4,
  durMax = 8,
  salt = 1,
}: {
  spacing: number; // px between items
  itemWidth: number;
  itemHeight: number;
  wire: string; // string color
  renderItem: (i: number) => ReactNode;
  itemClass?: string; // animation class
  origin?: string; // transform-origin, e.g. the top center to sway
  low?: number; // string height (px from the top) at even / odd items
  high?: number;
  durMin?: number; // animation duration range, seconds
  durMax?: number;
  salt?: number; // changes the "random" timing
}) {
  const count = stripCount(spacing);
  const width = spacing * (count + 1);
  return (
    <span className="holiday-art absolute inset-y-0 left-0" style={{ width }}>
      <svg className="absolute left-0 top-0 h-4" width={width} focusable="false">
        <path d={wirePath(count, spacing, low, high)} fill="none" stroke={wire} strokeWidth="1.4" strokeLinecap="round" />
      </svg>
      {stringPoints(count, spacing, low, high).map((p, i) => (
        <span
          key={i}
          className="absolute block"
          style={{ left: p.x - itemWidth / 2, top: p.y, width: itemWidth, height: itemHeight }}
        >
          <span
            className={`block h-full w-full ${itemClass}`}
            style={{ transformOrigin: origin, ...itemTiming(i, salt, durMin, durMax) } as CSSProperties}
          >
            {renderItem(i)}
          </span>
        </span>
      ))}
    </span>
  );
}
