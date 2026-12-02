"use client";

import { useEffect, useRef } from "react";
import type { SeasonalThemeId } from "@/lib/types";
import { EFFECT_LOADERS } from "@/lib/seasonal/effects/registry";
import { runEffects } from "@/lib/seasonal/effects/engine";
import { previewForcesFx } from "@/lib/seasonal/preview";

// Holiday UI effects layer. HolidayStrip loads this file lazily and mounts it
// only while a holiday shows, the strip is switched on and the OS doesn't ask
// for less motion; unmounting stops everything. Two canvases, both ignoring
// clicks, hidden from screen readers and print:
// - banner: over the strip and 100px into the page (falling things fade there)
// - screen: full-screen, only drawn by themes that use it (Lunar New Year)
export function HolidayEffects({ theme }: { theme: SeasonalThemeId }) {
  const bannerRef = useRef<HTMLCanvasElement>(null);
  const screenRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const load = EFFECT_LOADERS[theme];
    if (!load) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const forced =
      process.env.NODE_ENV === "development" && previewForcesFx(window.location.search, process.env.NODE_ENV);
    void load()
      .then((mod) => {
        if (cancelled || !bannerRef.current) return;
        stop = runEffects({ banner: bannerRef.current, screen: screenRef.current, fx: mod.default, forced });
      })
      .catch(() => {
        // Effects are a nice extra: a failed chunk load just means none.
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [theme]);

  return (
    <>
      <canvas
        ref={bannerRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 z-[5] block h-[136px] w-full print:hidden"
      />
      <canvas
        ref={screenRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[35] block h-full w-full print:hidden"
      />
    </>
  );
}
