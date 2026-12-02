"use client";

import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { HangingString } from "@/components/seasonal/HangingString";

// Holiday UI, Easter: pastel eggs on a string; now and then one wiggles.
const PASTELS = ["#fbcfe8", "#bfdbfe", "#bbf7d0", "#fde68a", "#ddd6fe"];
const EGG = "M6 3 C9.5 3 11.5 9 11.5 12.5 C11.5 16 9 18.5 6 18.5 C3 18.5 0.5 16 0.5 12.5 C0.5 9 2.5 3 6 3 Z";

export function EasterStrip() {
  return (
    <HolidayStrip label="holiday decorations" theme="easter">
      {() => (
        <HangingString
          spacing={36}
          itemWidth={12}
          itemHeight={19}
          wire="#c4b5fd"
          itemClass="hol-wiggle"
          origin="50% 0"
          durMin={6}
          durMax={12}
          salt={91}
          renderItem={(i) => (
            <svg viewBox="0 0 12 19" className="h-full w-full" focusable="false">
              <line x1="6" y1="0" x2="6" y2="3.2" stroke="#c4b5fd" strokeWidth="0.8" />
              <path d={EGG} fill={PASTELS[i % PASTELS.length]} stroke="rgba(0,0,0,0.12)" strokeWidth="0.6" />
              {i % 2 === 0 ? (
                <path d="M1.2 11 L3 9.6 L4.8 11 L6.6 9.6 L8.4 11 L10.2 9.6 L11 10.3" fill="none" stroke="#ffffff" strokeWidth="1" />
              ) : (
                <path d="M1 10.6 H11 M1.2 13.6 H10.8" fill="none" stroke="#ffffff" strokeWidth="1" />
              )}
              <circle cx="4" cy="15.6" r="0.9" fill="#ffffff" />
              <circle cx="8" cy="15.6" r="0.9" fill="#ffffff" />
            </svg>
          )}
        />
      )}
    </HolidayStrip>
  );
}
