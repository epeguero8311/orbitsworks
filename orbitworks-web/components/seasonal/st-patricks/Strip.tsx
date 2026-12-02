"use client";

import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { HangingString } from "@/components/seasonal/HangingString";
import { Shamrock } from "@/components/seasonal/st-patricks/Shamrock";

// Holiday UI, St. Patrick's Day: a shamrock garland, each shamrock with a
// light sway on its own time.
const GREENS = ["#16a34a", "#22c55e", "#15803d"];

export function StPatricksStrip() {
  return (
    <HolidayStrip label="holiday decorations" theme="st-patricks">
      {() => (
        <HangingString
          spacing={38}
          itemWidth={16}
          itemHeight={18}
          wire="#65a30d"
          itemClass="hol-sway"
          origin="50% 0"
          durMin={4}
          durMax={7}
          salt={81}
          renderItem={(i) => <Shamrock color={GREENS[i % GREENS.length]} thread />}
        />
      )}
    </HolidayStrip>
  );
}
