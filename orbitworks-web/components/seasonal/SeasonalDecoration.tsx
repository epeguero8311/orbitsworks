"use client";

import type { ComponentType } from "react";
import type { SeasonalThemeId } from "@/lib/types";
import { ChristmasLights } from "@/components/seasonal/christmas/ChristmasLights";
import { SantaHat } from "@/components/seasonal/christmas/SantaHat";
import { NewYearStrip } from "@/components/seasonal/new-year/Strip";
import { NewYearAccent } from "@/components/seasonal/new-year/Accent";
import { LunarNewYearStrip } from "@/components/seasonal/lunar-new-year/Strip";
import { LunarNewYearAccent } from "@/components/seasonal/lunar-new-year/Accent";
import { ValentinesStrip } from "@/components/seasonal/valentines/Strip";
import { ValentinesAccent } from "@/components/seasonal/valentines/Accent";
import { StPatricksStrip } from "@/components/seasonal/st-patricks/Strip";
import { StPatricksAccent } from "@/components/seasonal/st-patricks/Accent";
import { EasterStrip } from "@/components/seasonal/easter/Strip";
import { EasterAccent } from "@/components/seasonal/easter/Accent";
import { CincoDeMayoStrip } from "@/components/seasonal/cinco-de-mayo/Strip";
import { IndependenceDayStrip } from "@/components/seasonal/independence-day/Strip";
import { HalloweenStrip } from "@/components/seasonal/halloween/Strip";
import { HalloweenAccent } from "@/components/seasonal/halloween/Accent";
import { DiaDeLosMuertosStrip } from "@/components/seasonal/dia-de-los-muertos/Strip";
import { DiaDeLosMuertosAccent } from "@/components/seasonal/dia-de-los-muertos/Accent";
import { ThanksgivingStrip } from "@/components/seasonal/thanksgiving/Strip";

// Holiday UI: each theme fills the dashboard's decoration slots. A new
// holiday = a lib/seasonal/themes.ts entry + one line here (a slot left out
// stays empty). The layout only ever renders <SeasonalDecoration>.
//   belowTopBar: its own row right under the top bar (takes space only
//                while showing)
//   brand:       on the sidebar's Orbit icon (its wrapper is the positioned
//                parent)
export type SeasonalSlot = "belowTopBar" | "brand";

const DECORATIONS: Record<SeasonalThemeId, Partial<Record<SeasonalSlot, ComponentType>>> = {
  christmas: { belowTopBar: ChristmasLights, brand: SantaHat },
  "new-year": { belowTopBar: NewYearStrip, brand: NewYearAccent },
  "lunar-new-year": { belowTopBar: LunarNewYearStrip, brand: LunarNewYearAccent },
  valentines: { belowTopBar: ValentinesStrip, brand: ValentinesAccent },
  "st-patricks": { belowTopBar: StPatricksStrip, brand: StPatricksAccent },
  easter: { belowTopBar: EasterStrip, brand: EasterAccent },
  "cinco-de-mayo": { belowTopBar: CincoDeMayoStrip },
  "independence-day": { belowTopBar: IndependenceDayStrip },
  halloween: { belowTopBar: HalloweenStrip, brand: HalloweenAccent },
  "dia-de-los-muertos": { belowTopBar: DiaDeLosMuertosStrip, brand: DiaDeLosMuertosAccent },
  thanksgiving: { belowTopBar: ThanksgivingStrip },
};

export function SeasonalDecoration({ theme, slot }: { theme: SeasonalThemeId | null; slot: SeasonalSlot }) {
  const Decoration = theme ? DECORATIONS[theme]?.[slot] : undefined;
  return Decoration ? <Decoration /> : null;
}
