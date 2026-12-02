"use client";

import { HolidayStrip } from "@/components/seasonal/HolidayStrip";
import { PapelPicado } from "@/components/seasonal/shared/PapelPicado";

// Holiday UI, Dia de los Muertos: papel picado with a marigold in place of
// every third flag; everything flutters.
const COLORS = ["#db2777", "#f97316", "#7c3aed", "#0d9488", "#eab308"];

export function DiaDeLosMuertosStrip() {
  return (
    <HolidayStrip label="holiday decorations" theme="dia-de-los-muertos">{() => <PapelPicado colors={COLORS} marigoldEvery={3} />}</HolidayStrip>
  );
}
