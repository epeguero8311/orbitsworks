"use client";

// Holiday UI, New Year's: a small gold party hat on the Orbit icon (static).
export function NewYearAccent() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 16 20"
      className="pointer-events-none absolute -left-[4px] -top-[11px] h-[14px] w-[11px] -rotate-[15deg] print:hidden"
    >
      <path d="M8 1 L14 18 L2 18 Z" fill="#f2c94c" />
      <path d="M5.5 8 H10.5 L11.2 10 H4.8 Z M3.8 13 H12.2 L12.9 15 H3.1 Z" fill="#e5e7eb" />
      <rect x="1.5" y="17" width="13" height="2.2" rx="1.1" fill="#d4a017" />
      <circle cx="8" cy="2" r="2" fill="#e5e7eb" stroke="#9aa3ad" strokeWidth="0.7" />
    </svg>
  );
}
