// Holiday UI: a small marigold (Dia de los Muertos strip + Orbit icon
// accent). SVG group centered on (cx, cy); r = outer petal radius.
export function Marigold({ cx, cy, r = 6 }: { cx: number; cy: number; r?: number }) {
  const outer = Array.from({ length: 10 }, (_, k) => (k * 2 * Math.PI) / 10);
  const inner = Array.from({ length: 7 }, (_, k) => (k * 2 * Math.PI) / 7);
  const at = (a: number, d: number) => ({ x: Math.round((cx + Math.cos(a) * d) * 10) / 10, y: Math.round((cy + Math.sin(a) * d) * 10) / 10 });
  return (
    <g>
      {outer.map((a, k) => (
        <circle key={`o${k}`} cx={at(a, r * 0.6).x} cy={at(a, r * 0.6).y} r={r * 0.42} fill="#f59e0b" />
      ))}
      {inner.map((a, k) => (
        <circle key={`i${k}`} cx={at(a, r * 0.3).x} cy={at(a, r * 0.3).y} r={r * 0.34} fill="#ea580c" />
      ))}
      <circle cx={cx} cy={cy} r={r * 0.22} fill="#c2410c" />
    </g>
  );
}
