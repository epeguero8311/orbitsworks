// Schedule status colors: one map (components/dashboard/schedule/
// shiftColors.ts), the Colors legend is the source of truth and everything
// else reads the same classes. Plain Node: node --test test/scheduleColors.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../components/dashboard/schedule/", import.meta.url);
const src = (f) => readFileSync(new URL(f, dir), "utf8");
const C = await import("../components/dashboard/schedule/shiftColors.ts");

test("the legend colors are exactly the approved ones", () => {
  assert.deepEqual(C.STATUS_CHIP, {
    scheduled: "border-green-200 bg-green-50",
    working: "border-blue-200 bg-blue-50",
    late: "border-orange-200 bg-orange-50",
    noClockIn: "border-red-200 bg-red-50",
    done: "border-gray-200 bg-gray-50",
    hidden: "border-gray-200 bg-gray-100",
  });
  assert.equal(C.WORKED_CHIP, "border-dashed border-gray-300 bg-white");
  for (const k of Object.keys(C.STATUS_CHIP)) assert.equal(C.statusChip(k), C.STATUS_CHIP[k]);
  assert.equal(C.statusChip(null), C.PLAIN_CHIP);
});

test("legend, chips / blocks and the modal pill read the map; no status color is written anywhere else", () => {
  const legend = src("ScheduleColorsInfo.tsx");
  assert.deepEqual(
    [...legend.matchAll(/cls: ([A-Z_]+(?:\.\w+)?), label: "([^"]+)"/g)].map((m) => [m[1], m[2]]),
    [
      ["STATUS_CHIP.scheduled", "Scheduled"],
      ["STATUS_CHIP.working", "Working now"],
      ["STATUS_CHIP.late", "Late"],
      ["STATUS_CHIP.noClockIn", "No clock-in"],
      ["STATUS_CHIP.done", "Done"],
      ["WORKED_CHIP", "Worked, no shift"],
    ]
  );
  for (const f of ["ScheduleColorsInfo.tsx", "ShiftChip.tsx", "ShiftModal.tsx"]) assert.match(src(f), /from "\.\/shiftColors"/, f);
  // Chips keep the legend's color on hover too.
  assert.doesNotMatch(src("ShiftChip.tsx"), /hover:(border|bg)-/);
  // (Red is also the page's normal error / delete color, so it is only checked in ShiftChip.)
  for (const f of readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && n !== "shiftColors.ts")) {
    assert.doesNotMatch(src(f), /\bborder-(green|blue|orange)-\d+|\bbg-(green|blue|orange)-\d+/, f);
  }
  assert.doesNotMatch(src("ShiftChip.tsx"), /\b(bg|border)-(red|gray)-\d+/);
});
