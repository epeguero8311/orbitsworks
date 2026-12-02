"use client";

import { useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { SeasonalThemeId } from "@/lib/types";
import { readLightsOn, writeLightsOn } from "@/lib/seasonal/lights";
import { useReducedMotion } from "@/lib/hooks/useReducedMotion";

// The effects layer (canvas + engine + that holiday's effects) is its own
// chunk, downloaded only when a holiday with effects actually shows.
const HolidayEffects = dynamic(() => import("@/components/seasonal/HolidayEffects").then((m) => m.HolidayEffects), {
  ssr: false,
});

// Holiday UI: the decoration strip every theme uses - its own row right under
// the top bar (it only exists while a theme shows, so it never overlaps the
// page). The whole strip is ONE button = an off/on switch with a quick
// flicker, remembered per browser in one place for every holiday; off also
// stops every effect. The art inside is hidden from screen readers; the row
// is hidden when printing. Effects run only while on and the OS doesn't ask
// for less motion (then the strip stays static).
// label: "holiday lights" -> "Turn holiday lights off" / "... on".
export function HolidayStrip({
  label,
  theme,
  children,
}: {
  label: string;
  theme?: SeasonalThemeId; // set = this holiday has canvas effects
  children: (on: boolean) => ReactNode;
}) {
  const [on, setOn] = useState(() => readLightsOn(typeof window === "undefined" ? undefined : window.localStorage));
  // Bumped on every click: remounts the art so the flicker replays.
  const [flicks, setFlicks] = useState(0);
  const reducedMotion = useReducedMotion();

  function toggle() {
    const next = !on;
    setOn(next);
    setFlicks((n) => n + 1);
    writeLightsOn(window.localStorage, next);
  }

  const action = `Turn ${label} ${on ? "off" : "on"}`;
  return (
    <div className="relative shrink-0 print:hidden">
      <button
        type="button"
        onClick={toggle}
        aria-label={action}
        title={action}
        data-on={on}
        className="holiday-strip relative block h-9 w-full cursor-pointer overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <span aria-hidden="true" key={flicks} className={`absolute inset-0 ${flicks > 0 ? "holiday-flicker" : ""}`}>
          {children(on)}
        </span>
      </button>
      {theme && on && !reducedMotion && <HolidayEffects theme={theme} />}
    </div>
  );
}
