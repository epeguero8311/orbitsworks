"use client";

import type { CSSProperties } from "react";
import { itemTiming, pseudoRandom, round1, stripCount } from "@/lib/seasonal/stripLayout";

// Holiday UI: tiny firework bursts that pop now and then (New Year's,
// Independence Day). Hidden at rest (.hol-burst in app/seasonal.css), so
// reduced motion / switched off = no bursts at all.
const ANGLES = [0, 45, 90, 135, 180, 225, 270, 315].map((a) => (a * Math.PI) / 180);

export function Bursts({ colors, spacing, salt, size = 26 }: { colors: string[]; spacing: number; salt: number; size?: number }) {
  return (
    <>
      {Array.from({ length: stripCount(spacing) }, (_, i) => {
        const x = round1(spacing / 2 + i * spacing + (pseudoRandom(i, salt) - 0.5) * spacing * 0.5);
        const y = round1(1 + pseudoRandom(i, salt + 5) * 8);
        const color = colors[i % colors.length];
        return (
          <span
            key={i}
            className="hol-burst absolute block"
            style={{ left: x - size / 2, top: y, width: size, height: size, ...itemTiming(i, salt + 2, 7, 15) } as CSSProperties}
          >
            <svg viewBox="-12 -12 24 24" className="h-full w-full" focusable="false">
              {ANGLES.map((a, k) => (
                <g key={k}>
                  <line
                    x1={round1(Math.cos(a) * 3)}
                    y1={round1(Math.sin(a) * 3)}
                    x2={round1(Math.cos(a) * 8)}
                    y2={round1(Math.sin(a) * 8)}
                    stroke={color}
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                  <circle cx={round1(Math.cos(a) * 10.5)} cy={round1(Math.sin(a) * 10.5)} r="0.9" fill={color} />
                </g>
              ))}
            </svg>
          </span>
        );
      })}
    </>
  );
}
