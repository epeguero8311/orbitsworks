"use client";

// Holiday UI, Halloween: a small witch hat on the Orbit icon (static).
export function HalloweenAccent() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 18 16"
      className="pointer-events-none absolute -left-[5px] -top-[11px] h-[14px] w-[16px] -rotate-[12deg] print:hidden"
    >
      <ellipse cx="9" cy="13.5" rx="8.5" ry="2" fill="#4c1d95" />
      <path d="M5 13 L9.5 1.5 Q10.5 0.8 11.5 2 L13 5 L11.8 4.5 L13 13 Z" fill="#5b21b6" />
      <rect x="5.2" y="10.3" width="7.6" height="1.8" fill="#f97316" />
    </svg>
  );
}
