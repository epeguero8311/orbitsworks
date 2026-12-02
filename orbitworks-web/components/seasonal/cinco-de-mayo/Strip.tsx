"use client";

import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { PapelPicado } from "@/components/seasonal/shared/PapelPicado";

// Holiday UI, Cinco de Mayo: bright papel picado flags that flutter. No Orbit
// icon accent.
const COLORS = ["#e11d48", "#f59e0b", "#16a34a", "#2563eb", "#db2777", "#7c3aed", "#0ea5e9"];

export function CincoDeMayoStrip() {
  return <HolidayStrip label="holiday decorations" theme="cinco-de-mayo">{() => <PapelPicado colors={COLORS} />}</HolidayStrip>;
}
