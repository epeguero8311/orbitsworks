"use client";

import type { CSSProperties } from "react";
import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { HangingString } from "@/components/seasonal/HangingString";
import { itemTiming, stripCount } from "@/lib/seasonal/stripLayout";

// Holiday UI, Halloween: orange/purple string lights that flicker now and
// then, with small bats hanging between some of them, bobbing.
const SPACING = 44;
const COLORS = ["#f97316", "#9333ea"];
const BAT =
  "M8 6.5 C7 6.5 6.6 7.5 6.6 8.3 C5.6 7.2 4.2 6.8 2.8 7.3 C3.4 7.8 3.4 8.6 3 9.2 C1.9 8.9 1 9.1 0.3 9.7 C2 10 3.6 10.8 4.6 12 " +
  "C5.2 11.2 6.2 10.9 7 11.2 L8 12.6 L9 11.2 C9.8 10.9 10.8 11.2 11.4 12 C12.4 10.8 14 10 15.7 9.7 C15 9.1 14.1 8.9 13 9.2 " +
  "C12.6 8.6 12.6 7.8 13.2 7.3 C11.8 6.8 10.4 7.2 9.4 8.3 C9.4 7.5 9 6.5 8 6.5 Z M7.2 6.9 L7.4 5.7 L7.9 6.6 Z M8.8 6.9 L8.6 5.7 L8.1 6.6 Z";

export function HalloweenStrip() {
  const bats = Array.from({ length: stripCount(SPACING) }, (_, i) => i).filter((i) => i % 3 === 1);
  return (
    <HolidayStrip label="holiday lights" theme="halloween">
      {() => (
        <>
          <HangingString
            spacing={SPACING}
            itemWidth={9}
            itemHeight={15}
            wire="#4b5563"
            itemClass="hol-flicker-light"
            durMin={4}
            durMax={9}
            salt={101}
            renderItem={(i) => (
              <svg viewBox="0 0 9 15" className="h-full w-full" focusable="false">
                <rect x="2.5" y="0" width="4" height="3.5" rx="0.6" fill="#374151" />
                <path d="M2.3 3.5 Q0.2 8 2 11.8 Q4.5 15.8 7 11.8 Q8.8 8 6.7 3.5 Z" fill={COLORS[i % COLORS.length]} />
                <ellipse cx="3.4" cy="7" rx="0.7" ry="1.6" fill="#ffffff" opacity="0.5" />
              </svg>
            )}
          />
          <span className="holiday-art absolute inset-0">
            {bats.map((i) => (
              <span
                key={i}
                className="absolute block h-[14px] w-[16px]"
                style={{ left: SPACING * (i + 1) - 8, top: 5 }}
              >
                <span className="hol-bat block h-full w-full" style={itemTiming(i, 111, 2.5, 4.5) as CSSProperties}>
                  <svg viewBox="0 0 16 14" className="h-full w-full" focusable="false">
                    <line x1="8" y1="0" x2="8" y2="6" stroke="#6b7280" strokeWidth="0.7" />
                    <path d={BAT} fill="#1f2937" />
                  </svg>
                </span>
              </span>
            ))}
          </span>
        </>
      )}
    </HolidayStrip>
  );
}
