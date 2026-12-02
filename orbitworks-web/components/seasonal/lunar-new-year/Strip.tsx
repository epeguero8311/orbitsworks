"use client";

import type { CSSProperties } from "react";
import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { Lantern } from "@/components/seasonal/lunar-new-year/Lantern";
import { STRIP_MAX_WIDTH, itemTiming, stripCount } from "@/lib/seasonal/stripLayout";

// Holiday UI, Lunar New Year: red lanterns floating along the strip, each
// drifting slowly left<->right or right<->left (in turn) with a gentle bob.
const SPACING = 120;

export function LunarNewYearStrip() {
  return (
    <HolidayStrip label="holiday decorations">
      {() => (
        <span className="holiday-art absolute inset-y-0 left-0" style={{ width: STRIP_MAX_WIDTH }}>
          {Array.from({ length: stripCount(SPACING) }, (_, i) => (
            <span
              key={i}
              className="hol-drift absolute block h-[28px] w-[18px]"
              style={
                {
                  left: SPACING / 2 + i * SPACING - 9,
                  top: 3,
                  "--hol-dx": i % 2 === 0 ? "18px" : "-18px",
                  ...itemTiming(i, 31, 7, 12),
                } as CSSProperties
              }
            >
              <span className="hol-bob block h-full w-full" style={itemTiming(i, 41, 2.5, 4) as CSSProperties}>
                <Lantern />
              </span>
            </span>
          ))}
        </span>
      )}
    </HolidayStrip>
  );
}
