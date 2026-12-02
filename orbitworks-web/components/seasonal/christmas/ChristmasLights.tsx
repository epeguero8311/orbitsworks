"use client";

import { useState, type CSSProperties } from "react";
import { LIGHT_COUNT, LIGHT_SPACING, lightBulbs, readLightsOn, wirePath, writeLightsOn } from "@/lib/seasonal/lights";

// Holiday UI, Christmas, option A: a string of lights in its own row right
// under the dashboard top bar (the row only exists while the lights show, so
// it never overlaps the page). The whole strand is one button = light switch,
// remembered per browser. Twinkle is CSS only (app/globals.css .holiday-*),
// static with reduced motion. Hidden when printing.

const BULBS = lightBulbs();
const WIRE = wirePath();
const WIDTH = LIGHT_SPACING * (LIGHT_COUNT + 1);
const UNLIT_GLASS = "#e5e7eb";

export function ChristmasLights() {
  const [lit, setLit] = useState(() => readLightsOn(typeof window === "undefined" ? undefined : window.localStorage));
  // Bumped on every click: remounts the bulbs so the flicker replays.
  const [flicks, setFlicks] = useState(0);

  function toggle() {
    const next = !lit;
    setLit(next);
    setFlicks((n) => n + 1);
    writeLightsOn(window.localStorage, next);
  }

  const label = lit ? "Turn holiday lights off" : "Turn holiday lights on";
  return (
    <div className="shrink-0 print:hidden">
      <button
        type="button"
        onClick={toggle}
        aria-label={label}
        title={label}
        data-lit={lit}
        className="holiday-lights relative block h-9 w-full cursor-pointer overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <span aria-hidden="true" key={flicks} className={`absolute inset-y-0 left-0 ${flicks > 0 ? "holiday-flicker" : ""}`} style={{ width: WIDTH }}>
          <svg className="absolute left-0 top-0 h-4" width={WIDTH} focusable="false">
            <path d={WIRE} fill="none" stroke="#d1d5db" strokeWidth="2.6" strokeLinecap="round" />
            <path d={WIRE} fill="none" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          {BULBS.map((b, i) => (
            <span
              key={i}
              className="absolute block h-[24px] w-[14px]"
              style={
                {
                  left: b.x - 7,
                  top: b.y,
                  transform: `rotate(${b.rotateDeg}deg)`,
                  transformOrigin: "7px 0",
                  "--holiday-dur": `${b.durationS}s`,
                  "--holiday-delay": `${b.delayS}s`,
                } as CSSProperties
              }
            >
              <span
                className="holiday-glow absolute left-1/2 top-[14px] block h-7 w-7 rounded-full"
                style={{ background: `radial-gradient(circle, ${b.color} 0%, transparent 68%)` }}
              />
              <svg className="holiday-glass absolute inset-0" viewBox="0 0 14 24" focusable="false">
                <rect x="4" y="0" width="6" height="5.5" rx="1" fill="#4b5563" />
                <path
                  d="M3.6 5.5 Q0.4 12 3 18.5 Q7 25 11 18.5 Q13.6 12 10.4 5.5 Z"
                  fill={lit ? b.color : UNLIT_GLASS}
                  stroke={lit ? "none" : "#d1d5db"}
                  strokeWidth="0.8"
                />
                <ellipse cx="5.2" cy="10" rx="1.1" ry="2.6" fill="#ffffff" opacity={lit ? 0.55 : 0.8} />
              </svg>
            </span>
          ))}
        </span>
      </button>
    </div>
  );
}
