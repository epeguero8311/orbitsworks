"use client";

import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { HangingString } from "@/components/seasonal/HangingString";
import { Bursts } from "@/components/seasonal/shared/Bursts";

// Holiday UI, Independence Day: red/white/blue bunting (still) + small
// fireworks now and then. No Orbit icon accent.
const FLAGS = ["#b91c1c", "#ffffff", "#1d4ed8"];

export function IndependenceDayStrip() {
  return (
    <HolidayStrip label="holiday decorations">
      {() => (
        <>
          <HangingString
            spacing={26}
            itemWidth={18}
            itemHeight={17}
            wire="#1e3a8a"
            low={5}
            high={3}
            renderItem={(i) => (
              <svg viewBox="0 0 18 17" className="h-full w-full" focusable="false">
                <path
                  d="M0.5 0.5 H17.5 L9 16 Z"
                  fill={FLAGS[i % FLAGS.length]}
                  stroke={i % FLAGS.length === 1 ? "#d1d5db" : "none"}
                  strokeWidth="0.8"
                />
              </svg>
            )}
          />
          <span className="holiday-art absolute inset-0">
            <Bursts colors={["#dc2626", "#2563eb", "#9ca3af"]} spacing={260} salt={51} />
          </span>
        </>
      )}
    </HolidayStrip>
  );
}
