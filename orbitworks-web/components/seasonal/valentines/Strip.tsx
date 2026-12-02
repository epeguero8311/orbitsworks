"use client";

import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { HangingString } from "@/components/seasonal/HangingString";

// Holiday UI, Valentine's Day: small pink/red hearts on a string, each with a
// soft pulse on its own time.
export const HEART = "M7 15 C7 15 0.5 10.5 0.5 6.5 C0.5 4.3 2.2 3 4 3 C5.4 3 6.4 3.8 7 5 C7.6 3.8 8.6 3 10 3 C11.8 3 13.5 4.3 13.5 6.5 C13.5 10.5 7 15 7 15 Z";
const COLORS = ["#f43f5e", "#f9a8d4", "#e11d48", "#fb7185"];

export function ValentinesStrip() {
  return (
    <HolidayStrip label="holiday decorations" theme="valentines">
      {() => (
        <HangingString
          spacing={40}
          itemWidth={14}
          itemHeight={16}
          wire="#f9a8d4"
          itemClass="hol-pulse"
          origin="50% 55%"
          durMin={3}
          durMax={6}
          salt={71}
          renderItem={(i) => (
            <svg viewBox="0 0 14 16" className="h-full w-full" focusable="false">
              <line x1="7" y1="0" x2="7" y2="4" stroke="#f9a8d4" strokeWidth="0.8" />
              <path d={HEART} fill={COLORS[i % COLORS.length]} />
            </svg>
          )}
        />
      )}
    </HolidayStrip>
  );
}
