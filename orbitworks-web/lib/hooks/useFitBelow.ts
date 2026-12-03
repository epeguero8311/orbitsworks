"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

// Height left in the window under `aboveRef` (minus `gap` and the page's
// bottom padding), so a scroll box placed there fits the window and only
// it scrolls - not the page. Re-measures when the content above changes
// size (Filters panel, chips, notices) and on window resize.
// Used by the Schedule week grid.
export function useFitBelow(aboveRef: RefObject<HTMLElement | null>, gap: number, min = 256): number | undefined {
  const [height, setHeight] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    const above = aboveRef.current;
    if (!above) return;
    const measure = () => {
      // The page's content wrapper (dashboard layout) - its bottom padding.
      const page = above.parentElement?.parentElement;
      const bottomPad = page ? parseFloat(getComputedStyle(page).paddingBottom) || 0 : 0;
      const top = above.getBoundingClientRect().bottom + gap;
      setHeight(Math.max(min, Math.floor(window.innerHeight - top - bottomPad)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(above);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [aboveRef, gap, min]);

  return height;
}
