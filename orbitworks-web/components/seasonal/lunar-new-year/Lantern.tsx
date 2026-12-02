// Holiday UI, Lunar New Year: one red lantern (strip + Orbit icon accent).
// viewBox 0 0 18 28.
export function Lantern() {
  return (
    <svg aria-hidden="true" viewBox="0 0 18 28" className="h-full w-full" focusable="false">
      <line x1="9" y1="0" x2="9" y2="3" stroke="#b45309" strokeWidth="0.9" />
      <rect x="5" y="3" width="8" height="3" rx="1" fill="#d4a017" />
      <ellipse cx="9" cy="14" rx="8" ry="8.2" fill="#dc2626" />
      <ellipse cx="9" cy="14" rx="4" ry="8.2" fill="none" stroke="#b91c1c" strokeWidth="0.8" />
      <line x1="9" y1="6" x2="9" y2="22" stroke="#b91c1c" strokeWidth="0.8" />
      <rect x="6" y="21.5" width="6" height="2.5" rx="0.8" fill="#d4a017" />
      <path d="M9 24 V28 M7.8 24 L7.2 27.6 M10.2 24 L10.8 27.6" stroke="#d4a017" strokeWidth="0.8" />
    </svg>
  );
}
