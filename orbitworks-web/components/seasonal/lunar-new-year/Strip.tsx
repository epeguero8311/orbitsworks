"use client";

import type { CSSProperties } from "react";
import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { Lantern } from "@/components/seasonal/lunar-new-year/Lantern";
import { STRIP_MAX_WIDTH, itemTiming, stripCount } from "@/lib/seasonal/stripLayout";

// Holiday UI, Lunar New Year: red lanterns hanging along the strip, each
// swinging gently on its own time. Gold particles, the lanterns drifting over the
// screen and the specials: lib/seasonal/effects/themes/lunar-new-year.ts.
const SPACING = 120;

export function LunarNewYearStrip() {
  return (
    <HolidayStrip label="holiday decorations" theme="lunar-new-year">
      {() => (
        <span className="holiday-art absolute inset-y-0 left-0" style={{ width: STRIP_MAX_WIDTH }}>
          {Array.from({ length: stripCount(SPACING) }, (_, i) => (
            <span
              key={i}
              className="hol-swing absolute block h-[28px] w-[18px]"
              style={
                {
                  left: SPACING / 2 + i * SPACING - 9,
                  top: 3,
                  transformOrigin: "50% 0",
                  ...itemTiming(i, 31, 3.5, 6),
                } as CSSProperties
              }
            >
              <Lantern />
            </span>
          ))}
        </span>
      )}
    </HolidayStrip>
  );
}
