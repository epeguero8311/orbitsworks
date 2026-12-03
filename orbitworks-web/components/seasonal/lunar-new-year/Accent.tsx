"use client";

import { Lantern } from "@/components/seasonal/lunar-new-year/Lantern";

// Holiday UI, Lunar New Year: a small red lantern by the Orbit icon (static).
export function LunarNewYearAccent() {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute -right-[7px] -top-[6px] block h-[14px] w-[9px] print:hidden">
      <Lantern />
    </span>
  );
}
