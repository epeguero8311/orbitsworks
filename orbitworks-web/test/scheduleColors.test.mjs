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

test("the legend colors are exactly the approved ones (12/02: good = solid, bad = own color + the shared stripes)", () => {
  const S = "bg-[image:repeating-linear-gradient(135deg,var(--stripe)_0_6px,transparent_6px_12px)]";
  assert.equal(C.STRIPES, S);
  assert.deepEqual(C.STATUS_CHIP, {
    scheduled: "border-sky-500 bg-sky-50 text-gray-950",
    working: "border-[#3b6fe0] bg-[#3b6fe0] text-white",
    earlyIn: `border-orange-500 bg-orange-100 [--stripe:var(--color-orange-200)] text-gray-950 ${S}`,
    late: `border-yellow-400 bg-yellow-100 [--stripe:var(--color-yellow-200)] text-gray-950 ${S}`,
    leftLate: `border-pink-400 bg-pink-100 [--stripe:var(--color-pink-200)] text-gray-950 ${S}`,
    noClockIn: `border-red-300 bg-red-100 [--stripe:var(--color-red-200)] text-gray-950 ${S}`,
    notCompleted: `border-purple-300 bg-purple-100 [--stripe:var(--color-purple-200)] text-gray-950 ${S}`,
    done: "border-green-300 bg-green-100 text-gray-950",
    hidden: "border-gray-200 bg-gray-100 text-gray-950",
    deleted: `border-gray-700 bg-gray-700 [--stripe:var(--color-gray-600)] text-gray-100 ${S}`,
  });
  // One stripe pattern: every bad status uses exactly STRIPES (only the
  // stripe color differs); the good ones are solid.
  for (const k of ["earlyIn", "late", "leftLate", "noClockIn", "notCompleted", "deleted"]) {
    const cls = C.STATUS_CHIP[k].split(" ");
    assert.equal(cls.filter((c) => c.startsWith("bg-[image:")).length, 1, k);
    assert.ok(cls.includes(S), k);
    assert.equal(cls.filter((c) => c.startsWith("[--stripe:")).length, 1, k);
  }
  for (const k of ["scheduled", "working", "done", "hidden"]) assert.doesNotMatch(C.STATUS_CHIP[k], /stripe|bg-\[image:/, k);
  // The stripe pattern is written once in the source (Tailwind still sees it).
  assert.equal(src("shiftColors.ts").split("repeating-linear-gradient").length - 1, 1);
  assert.equal(C.WORKED_CHIP, "border-dashed border-teal-500 bg-teal-50");
  // 12/06: no status (except Deleted / Hidden) is white, black or gray; every
  // one has its own color family.
  const family = (cls) => (cls.match(/(?:^| )bg-([a-z]+)-\d+/) ?? cls.match(/bg-\[(#[0-9a-f]+)\]/))[1];
  const shown = ["scheduled", "working", "earlyIn", "late", "leftLate", "noClockIn", "notCompleted", "done"];
  const fams = shown.map((k) => family(C.STATUS_CHIP[k]));
  for (const f of fams) assert.ok(!["gray", "white", "black", "slate", "zinc", "neutral", "stone"].includes(f), f);
  assert.equal(new Set([...fams, family(C.WORKED_CHIP)]).size, shown.length + 1);
  for (const k of Object.keys(C.STATUS_CHIP)) assert.equal(C.statusChip(k), C.STATUS_CHIP[k]);
  assert.equal(C.statusChip(null), C.PLAIN_CHIP);
  // Every status has its second-line text color too.
  assert.deepEqual(Object.keys(C.STATUS_SUB).sort(), Object.keys(C.STATUS_CHIP).sort());
});

// WCAG contrast of the text on the two dark chips (>= 4.5:1).
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test("text is readable on the solid blue, the dark gray stripes and every light striped color", () => {
  // gray-950 text on the light backgrounds and their stripe colors (Tailwind 100 / 200).
  // + orange-100/200, pink-100/200, sky-50, teal-50 (12/06).
  for (const bg of ["#fef9c3", "#fef08a", "#fee2e2", "#fecaca", "#f3e8ff", "#e9d5ff", "#dcfce7", "#ffedd4", "#ffd6a7", "#fce7f3", "#fccee8", "#f0f9ff", "#f0fdfa"]) {
    assert.ok(contrast("#030712", bg) >= 7, `gray-950 on ${bg}`);
    assert.ok(contrast("#374151", bg) >= 4.5, `gray-700 sub text on ${bg}`);
  }
  assert.ok(contrast("#ffffff", "#3b6fe0") >= 4.5, "white on #3b6fe0");
  // gray-100 (#f3f4f6) / gray-200 (#e5e7eb) text on Deleted's gray-700 and its gray-600 stripes.
  for (const bg of ["#4b5563", "#374151"]) {
    assert.ok(contrast("#f3f4f6", bg) >= 4.5, `gray-100 on ${bg}`);
    assert.ok(contrast("#e5e7eb", bg) >= 4.5, `gray-200 on ${bg}`);
  }
  assert.match(C.STATUS_CHIP.working, /text-white/);
  assert.equal(C.STATUS_SUB.working, "text-white");
  assert.match(C.STATUS_CHIP.deleted, /text-gray-100/);
  assert.equal(C.STATUS_SUB.deleted, "text-gray-200");
  assert.match(C.STATUS_CHIP.notCompleted, /text-gray-950/);
  // Classes must be literal (Tailwind scans the source).
  assert.doesNotMatch(src("shiftColors.ts"), /\$\{/);
});

test("legend, chips / blocks and the modal pill read the map; no status color is written anywhere else", () => {
  const legend = src("ScheduleColorsInfo.tsx");
  assert.deepEqual(
    [...legend.matchAll(/cls: ([A-Z_]+(?:\.\w+)?), label: "([^"]+)"/g)].map((m) => [m[1], m[2]]),
    [
      ["STATUS_CHIP.scheduled", "Scheduled"],
      ["STATUS_CHIP.working", "Working now"],
      ["STATUS_CHIP.done", "Done"],
      ["STATUS_CHIP.earlyIn", "Early clock-in"],
      ["STATUS_CHIP.late", "Late"],
      ["STATUS_CHIP.leftLate", "Left late"],
      ["STATUS_CHIP.noClockIn", "No clock-in"],
      ["STATUS_CHIP.notCompleted", "Not completed"],
      ["WORKED_CHIP", "Worked, no shift"],
      ["STATUS_CHIP.deleted", "Deleted"],
    ]
  );
  // The Not completed hint uses the setting.
  assert.match(legend, /hint: `Clocked out over \$\{formatDurationMin\(earlyOutMin\)\} before the end`/);
  // 12/02: the Status filter + its chips use the legend's own classes.
  const opts = src("statusFilterOptions.ts");
  assert.match(opts, /from "\.\/shiftColors"/);
  for (const k of ["scheduled", "working", "done", "earlyIn", "late", "leftLate", "noClockIn", "notCompleted", "deleted"]) {
    assert.match(opts, new RegExp(`key: "${k}", label: "[^"]+", swatch: STATUS_CHIP\\.${k} `));
  }
  assert.match(opts, /key: "worked", label: "Worked, no shift", swatch: WORKED_CHIP/);
  for (const f of ["ScheduleColorsInfo.tsx", "ShiftChip.tsx", "ShiftModal.tsx"]) assert.match(src(f), /from "\.\/shiftColors"/, f);
  // Chips keep the legend's color on hover too.
  assert.doesNotMatch(src("ShiftChip.tsx"), /hover:(border|bg)-/);
  // (Red is also the page's normal error / delete color, so it is only checked in ShiftChip.)
  for (const f of readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && n !== "shiftColors.ts")) {
    assert.doesNotMatch(src(f), /\bborder-(green|blue|orange)-\d+|\bbg-(green|blue|orange)-\d+/, f);
  }
  assert.doesNotMatch(src("ShiftChip.tsx"), /\b(bg|border)-(red|gray)-\d+/);
});
