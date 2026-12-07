// 12/02: the one minute-duration format (lib/durationText.ts) and that the
// Schedule / Approvals texts use it. Run:
// node --import ./test/helpers/aliasHooks.mjs --test test/durationText.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { formatDurationMin, formatDurationMs } = await import("../lib/durationText.ts");
const St = await import("../lib/scheduleStatus.ts");
const { lateLabel } = await import("../lib/syncedLate.ts");

test("under 60 = min, exact hours = h, else h + min", () => {
  assert.equal(formatDurationMin(0), "0 min");
  assert.equal(formatDurationMin(45), "45 min");
  assert.equal(formatDurationMin(59), "59 min");
  assert.equal(formatDurationMin(60), "1 h");
  assert.equal(formatDurationMin(120), "2 h");
  assert.equal(formatDurationMin(341), "5 h 41 min");
  assert.equal(formatDurationMin(44.6), "45 min");
  assert.equal(formatDurationMin(-5), "0 min");
  assert.equal(formatDurationMin(NaN), "0 min");
  assert.equal(formatDurationMs(341 * 60_000), "5 h 41 min");
});

test("status labels and the synced-late label use it", () => {
  const base = { working: false, session: null };
  assert.equal(St.statusLabel({ ...base, kind: "late", lateMin: 75, earlyOutMin: null }), "Late by 1 h 15 min - done");
  assert.equal(St.statusLabel({ ...base, kind: "notCompleted", lateMin: 120, earlyOutMin: 341 }), "Not completed - Late by 2 h - Left early by 5 h 41 min");
  assert.equal(lateLabel(185 * 60_000), "3 h 5 min late");
});

test("no hand-written minute durations left in the shift modal line, legend or Approvals cards", () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  for (const f of [
    "components/dashboard/schedule/ScheduleView.tsx",
    "components/dashboard/schedule/ScheduleColorsInfo.tsx",
    "components/dashboard/timesheetApprovals/sessionReview/SessionAlerts.tsx",
    "lib/scheduleStatus.ts",
  ]) {
    const src = read(f);
    assert.doesNotMatch(src, /\} min (before|early|late|after)\b/, f);
    assert.doesNotMatch(src, /\} min\)/, f);
    assert.doesNotMatch(src, /\} min, limit|\} min break/, f);
  }
  assert.match(read("components/dashboard/schedule/ScheduleView.tsx"), /`Left early by \$\{formatDurationMin\(st\.earlyOutMin\)\}`/);
});
