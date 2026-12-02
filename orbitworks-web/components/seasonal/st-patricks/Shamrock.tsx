// Holiday UI, St. Patrick's Day: one shamrock (strip + Orbit icon accent).
// Three heart-shaped leaves around (8, 9) and a stem. viewBox 0 0 16 18.
const LEAF =
  "M0 0 C-1 -1.5 -3.5 -2 -3.5 -4 C-3.5 -5.3 -2.4 -6 -1.5 -6 C-0.7 -6 -0.2 -5.5 0 -5 C0.2 -5.5 0.7 -6 1.5 -6 C2.4 -6 3.5 -5.3 3.5 -4 C3.5 -2 1 -1.5 0 0 Z";

export function Shamrock({ color = "#16a34a", thread = false }: { color?: string; thread?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 18" className="h-full w-full" focusable="false">
      {thread && <line x1="8" y1="0" x2="8" y2="3.5" stroke="#65a30d" strokeWidth="0.8" />}
      <path d="M8 9 Q8.6 13.5 10.4 17" fill="none" stroke="#15803d" strokeWidth="1.2" strokeLinecap="round" />
      {[0, 120, 240].map((a) => (
        <path key={a} d={LEAF} fill={color} transform={`translate(8 9) rotate(${a})`} />
      ))}
    </svg>
  );
}
