"use client";

// Holiday UI, Christmas, option B: a small Santa hat on the Orbit icon in the
// sidebar (static). Sits on top of the icon; the parent is `relative`.
export function SantaHat() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 20"
      className="pointer-events-none absolute -left-[5px] -top-[7px] h-[13px] w-[15px] -rotate-[18deg] print:hidden"
    >
      <path d="M4 16 Q7 5 16 3 Q21.5 2.5 21 9 L18.6 9 Q18 6.5 15.5 7.5 Q12 9.5 13.5 16 Z" fill="#d94848" />
      <rect x="2" y="14.5" width="13.5" height="4.5" rx="2.25" fill="#ffffff" stroke="#d1d5db" strokeWidth="0.8" />
      <circle cx="19.8" cy="10.2" r="2.5" fill="#ffffff" stroke="#d1d5db" strokeWidth="0.8" />
    </svg>
  );
}
