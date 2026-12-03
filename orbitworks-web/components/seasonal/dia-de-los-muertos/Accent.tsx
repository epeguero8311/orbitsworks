"use client";

import { Marigold } from "@/components/seasonal/shared/Marigold";

// Holiday UI, Dia de los Muertos: a small marigold by the Orbit icon (static).
export function DiaDeLosMuertosAccent() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 14 14"
      className="pointer-events-none absolute -right-[6px] -top-[6px] h-[11px] w-[11px] print:hidden"
    >
      <Marigold cx={7} cy={7} r={6.5} />
    </svg>
  );
}
