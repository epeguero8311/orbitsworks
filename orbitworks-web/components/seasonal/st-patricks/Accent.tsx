"use client";

import { Shamrock } from "@/components/seasonal/st-patricks/Shamrock";

// Holiday UI, St. Patrick's Day: a small shamrock by the Orbit icon (static).
export function StPatricksAccent() {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute -right-[7px] -top-[6px] block h-[12px] w-[11px] print:hidden">
      <Shamrock />
    </span>
  );
}
