"use client";

// Holiday UI, Easter: bunny ears peeking over the Orbit icon (static).
export function EasterAccent() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 16 14"
      className="pointer-events-none absolute left-[2px] -top-[11px] h-[13px] w-[16px] print:hidden"
    >
      <g transform="rotate(-12 5 13)">
        <ellipse cx="5" cy="7" rx="2.6" ry="6.5" fill="#ffffff" stroke="#d1d5db" strokeWidth="0.8" />
        <ellipse cx="5" cy="7.6" rx="1.2" ry="4.5" fill="#fbcfe8" />
      </g>
      <g transform="rotate(12 11 13)">
        <ellipse cx="11" cy="7" rx="2.6" ry="6.5" fill="#ffffff" stroke="#d1d5db" strokeWidth="0.8" />
        <ellipse cx="11" cy="7.6" rx="1.2" ry="4.5" fill="#fbcfe8" />
      </g>
    </svg>
  );
}
