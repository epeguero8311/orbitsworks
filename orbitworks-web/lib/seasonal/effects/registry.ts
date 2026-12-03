import type { SeasonalThemeId } from "@/lib/types";
import type { ThemeFx } from "@/lib/seasonal/effects/types";

// Holiday UI effects per theme, each loaded only when that holiday shows
// (its own chunk). A theme without an entry has no canvas effects
// (Christmas: CSS twinkle only).
export const EFFECT_LOADERS: Partial<Record<SeasonalThemeId, () => Promise<{ default: ThemeFx }>>> = {
  "new-year": () => import("@/lib/seasonal/effects/themes/new-year"),
  "lunar-new-year": () => import("@/lib/seasonal/effects/themes/lunar-new-year"),
  valentines: () => import("@/lib/seasonal/effects/themes/valentines"),
  "st-patricks": () => import("@/lib/seasonal/effects/themes/st-patricks"),
  easter: () => import("@/lib/seasonal/effects/themes/easter"),
  "cinco-de-mayo": () => import("@/lib/seasonal/effects/themes/cinco-de-mayo"),
  "independence-day": () => import("@/lib/seasonal/effects/themes/independence-day"),
  halloween: () => import("@/lib/seasonal/effects/themes/halloween"),
  "dia-de-los-muertos": () => import("@/lib/seasonal/effects/themes/dia-de-los-muertos"),
  thanksgiving: () => import("@/lib/seasonal/effects/themes/thanksgiving"),
};
