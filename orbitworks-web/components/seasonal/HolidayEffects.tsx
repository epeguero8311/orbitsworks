"use client";

import { useEffect, useRef } from "react";
import type { SeasonalThemeId } from "@/lib/types";
import { EFFECT_LOADERS } from "@/lib/seasonal/effects/registry";
import { runEffects } from "@/lib/seasonal/effects/engine";

// Holiday UI effects layer. HolidayStrip loads this file lazily and mounts it
// only while a holiday shows, the strip is switched on and the OS doesn't ask
// for less motion; unmounting stops everything. Two canvases, both ignoring
// clicks, hidden from screen readers and print:
// - banner: over the strip and 100px into the page (falling things fade there)
// - screen: full-screen, only drawn by themes that use it (Lunar New Year)
//
// Localhost preview only (needs ?holiday=...): &fx=now starts a special right
// away, then each special in turn (lib/seasonal/effects/scheduler.ts). Kept
// in this file and called only behind the NODE_ENV check below, so production
// builds drop it - importing it from lib/seasonal/preview.ts made the bundler
// ship that whole file (Step 6 check, 2026-12-02).
function devPreviewForcesFx(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.has("holiday") && params.get("fx") === "now";
}

export function HolidayEffects({ theme }: { theme: SeasonalThemeId }) {
  const bannerRef = useRef<HTMLCanvasElement>(null);
  const screenRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const load = EFFECT_LOADERS[theme];
    if (!load) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const forced = process.env.NODE_ENV === "development" && devPreviewForcesFx(window.location.search);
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
