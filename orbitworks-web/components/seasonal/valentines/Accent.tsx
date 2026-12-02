"use client";

import { HEART } from "@/components/seasonal/valentines/Strip";

// Holiday UI, Valentine's Day: a tiny heart by the Orbit icon (static).
export function ValentinesAccent() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 2 14 14"
      className="pointer-events-none absolute -right-[5px] -top-[4px] h-[9px] w-[9px] print:hidden"
    >
      <path d={HEART} fill="#f43f5e" />
    </svg>
  );
}
