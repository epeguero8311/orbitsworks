// Scheduling V1 Step 7 - the Schedule settings: defaults, validator, what
// each setting changes, and the two screens that save them.
// Plain Node. Run via: node --test test/schedulingSettings.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const C = await import("../lib/schedulingSettings.ts");
const V = await import("../lib/validators/schedulingSettings.ts");
const Sch = await import("../lib/scheduling.ts");
const St = await import("../lib/scheduleStatus.ts");
const D = await import("../lib/scheduleDay.ts");
const { computeDirtyTabs } = await import("../lib/settingsDirtyTabs.ts");

const DEF = C.DEFAULT_SCHEDULING_SETTINGS;
const values = (over = {}) => ({ ...DEF, lateAfterMin: 0, overtimeAfterHours: 40, ...over });
const kinds = (w) => w.map((x) => x.kind).sort();

// ---- defaults + resolving ----

test("never saved = today's numbers", () => {
  assert.deepEqual(DEF, { noClockInAfterMin: 15, earlyClockOutAfterMin: 15, earlyClockInAfterMin: 5, leftLateAfterMin: 15, dayViewOpensAtMin: 480, minRestHours: 8, maxDayHours: 12 });
  for (const raw of [undefined, null, 5, "x", [], {}]) assert.deepEqual(C.resolveSchedulingSettings(raw), DEF);
});

test("a partial or bad map falls back field by field; unknown keys are ignored", () => {
  assert.deepEqual(C.resolveSchedulingSettings({ minRestHours: 10 }), { ...DEF, minRestHours: 10 });
  assert.deepEqual(C.resolveSchedulingSettings({ minRestHours: 0, maxDayHours: 24 }), { ...DEF, minRestHours: 0, maxDayHours: 24 });
  assert.deepEqual(
    C.resolveSchedulingSettings({ noClockInAfterMin: "30", dayViewOpensAtMin: 490, minRestHours: 25, maxDayHours: 10, extra: 1 }),
    { ...DEF, maxDayHours: 10 }
  );
  for (const bad of [0, 241, 1.5, NaN, Infinity, null, "15", true]) {
    assert.equal(C.resolveSchedulingSettings({ noClockInAfterMin: bad }).noClockInAfterMin, 15, String(bad));
  }
});

test("validator: ranges, wrong types, missing and unknown keys", () => {
  const ok = (over) => V.schedulingSettingsSchema.safeParse({ ...DEF, ...over }).success;
  assert.equal(ok({}), true);
  for (const good of [
    { noClockInAfterMin: 1 }, { noClockInAfterMin: 240 },
    { earlyClockOutAfterMin: 0 }, { earlyClockOutAfterMin: 240 },
    { earlyClockInAfterMin: 1 }, { earlyClockInAfterMin: 240 },
    { leftLateAfterMin: 1 }, { leftLateAfterMin: 240 },
    { dayViewOpensAtMin: 0 }, { dayViewOpensAtMin: 1410 },
    { minRestHours: 0 }, { minRestHours: 24 },
    { maxDayHours: 1 }, { maxDayHours: 24 },
  ]) assert.equal(ok(good), true, JSON.stringify(good));
  for (const bad of [
    { noClockInAfterMin: 0 }, { noClockInAfterMin: 241 }, { noClockInAfterMin: 2.5 }, { noClockInAfterMin: "15" }, { noClockInAfterMin: NaN },
    { earlyClockOutAfterMin: -1 }, { earlyClockOutAfterMin: 241 }, { earlyClockOutAfterMin: 1.5 }, { earlyClockOutAfterMin: "15" },
    { earlyClockInAfterMin: 0 }, { earlyClockInAfterMin: 241 }, { earlyClockInAfterMin: 2.5 }, { earlyClockInAfterMin: "5" },
    { leftLateAfterMin: 0 }, { leftLateAfterMin: 241 }, { leftLateAfterMin: 2.5 }, { leftLateAfterMin: undefined },
    { dayViewOpensAtMin: -30 }, { dayViewOpensAtMin: 1440 }, { dayViewOpensAtMin: 495 }, { dayViewOpensAtMin: null },
    { minRestHours: -1 }, { minRestHours: 25 }, { minRestHours: 8.5 },
    { maxDayHours: 0 }, { maxDayHours: 25 }, { maxDayHours: undefined },
    { other: 1 },
  ]) {
    const r = V.schedulingSettingsSchema.safeParse({ ...DEF, ...bad });
    assert.equal(r.success, false, JSON.stringify(bad));
    assert.ok(r.error.issues[0].message.length > 0);
  }
});

test("Late after / Overtime after are only checked when changed (an old value never blocks a save)", () => {
  const old = values({ lateAfterMin: 600, overtimeAfterHours: 37.5 });
  assert.equal(V.schedulingValuesError({ ...old, minRestHours: 10 }, old), null);
  assert.match(V.schedulingValuesError({ ...old, lateAfterMin: 601 }, old), /Late after/);
  assert.equal(V.schedulingValuesError({ ...old, lateAfterMin: 240 }, old), null);
  assert.match(V.schedulingValuesError({ ...old, overtimeAfterHours: 169 }, old), /168/);
  assert.match(V.schedulingValuesError({ ...old, maxDayHours: 0 }, old), /Max hours in a day/);
});

test("validator, resolver and firestore.rules have the same ranges", () => {
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  for (const [k, r] of Object.entries(C.SCHEDULING_RANGES)) {
    assert.ok(rules.includes(`isIntBetween(d.schedulingSettings.get('${k}', ${DEF[k]}), ${r.min}, ${r.max})`), k);
  }
  assert.ok(rules.includes("d.schedulingSettings.get('dayViewOpensAtMin', 480) % 30 == 0"));
});

test("Late after > No clock-in after: note only, still valid", () => {
  assert.equal(C.lateOverNoClockIn(values({ lateAfterMin: 15 })), false);
  assert.equal(C.lateOverNoClockIn(values({ lateAfterMin: 16 })), true);
  assert.equal(V.schedulingValuesError(values({ lateAfterMin: 16 }), values()), null);
});

// ---- what each setting changes ----

const MIN = 60_000;
const span = { startMs: 1000 * MIN, endMs: 1480 * MIN };

test("No clock-in after: red at exactly N min, for the default and other values", () => {
  for (const n of [DEF.noClockInAfterMin, 1, 45, 240]) {
    assert.equal(St.shiftStatus(span, null, span.startMs + n * MIN - 1, 0, n).kind, "scheduled", `${n} before`);
    assert.equal(St.shiftStatus(span, null, span.startMs + n * MIN, 0, n).kind, "noClockIn", `${n} at`);
  }
  const run = (noClockInMin) =>
    St.scheduleStatuses({
      spans: [{ id: "s", employeeId: "e", siteId: "A", ...span }],
      sessions: [],
      nowMs: span.startMs + 20 * MIN,
      graceMin: 0,
      noClockInMin,
      siteVisible: () => true,
    }).byShift.get("s").kind;
  assert.equal(run(15), "noClockIn");
  assert.equal(run(30), "scheduled"); // week chips, Day blocks, pill and Issues all read this map
});

const S = (id, day, start, end) => ({ id, employeeId: "e", siteId: "A", day, start, end, breakMin: 0 });
const ctx = (candidates, others, over) => ({
  candidates, others,
  employee: { active: true, assignedSiteIds: [] },
  siteName: (x) => x, weeklyOvertimeHours: 168, weekStartsOn: 1,
  minRestHours: DEF.minRestHours, maxDayHours: DEF.maxDayHours,
  now: { day: "2026-11-01", minutes: 0 }, checkPast: false,
  ...over,
});
const issues = (shifts, over) =>
  St.weekIssues({
    weekStart: "2026-11-30", employeeIds: ["e"], employee: () => ({ active: true, assignedSiteIds: [] }), shifts,
    statuses: new Map(), unmatched: [], siteName: (x) => x, weeklyOvertimeHours: 168, weekStartsOn: 1,
    minRestHours: DEF.minRestHours, maxDayHours: DEF.maxDayHours, timeLabel: () => "", rangeLabel: () => "", ...over,
  });

test("Min rest: modal, Issues and the (!) tag; 0 = off", () => {
  const night = S("n", "2026-12-01", 780, 1380); // ends 11 PM
  const morning = S("m", "2026-12-02", 480, 720); // 8 AM = 9 h rest
  const modal = (minRestHours) => kinds(Sch.shiftWarnings(ctx([morning], [night], { minRestHours })));
  assert.deepEqual(modal(8), []);
  assert.deepEqual(modal(9), []); // exactly the minimum is fine
  assert.deepEqual(modal(10), ["shortRest"]);
  assert.deepEqual(modal(0), []);
  assert.match(Sch.shiftWarnings(ctx([morning], [night], { minRestHours: 10 }))[0].text, /min 10 h/);
  for (const [h, want] of [[8, false], [10, true]]) {
    const list = issues([night, morning], { minRestHours: h });
    assert.equal(list.some((i) => i.kind === "shortRest"), want);
    assert.equal(St.hasWarningTag(list, "e"), want);
  }
});

test("a same-day split shift is never short rest, whatever the setting", () => {
  const lunch = S("l", "2026-12-01", 660, 780);
  const dinner = S("d", "2026-12-01", 840, 1080);
  for (let h = 0; h <= 24; h++) {
    assert.deepEqual(kinds(Sch.shiftWarnings(ctx([dinner], [lunch], { minRestHours: h }))), []);
    assert.deepEqual(issues([lunch, dinner], { minRestHours: h }), []);
  }
});

test("Max hours in a day: day total, in the modal, Issues and the (!) tag", () => {
  const a = S("a", "2026-12-01", 480, 780); // 5 h
  const b = S("b", "2026-12-01", 840, 1140); // 5 h
  const modal = (maxDayHours) => kinds(Sch.shiftWarnings(ctx([b], [a], { maxDayHours })));
  assert.deepEqual(modal(12), []);
  assert.deepEqual(modal(10), []);
  assert.deepEqual(modal(9), ["overDayMax"]);
  for (const [h, want] of [[12, false], [9, true]]) {
    const list = issues([a, b], { maxDayHours: h });
    assert.equal(list.some((i) => i.kind === "overDayMax"), want);
    assert.equal(St.hasWarningTag(list, "e"), want);
  }
});

test("Day view opens at: scroll position (8 AM = the same as before Step 7)", () => {
  assert.equal(D.openScrollTop(DEF.dayViewOpensAtMin, 48), 8 * 48 - 12);
  assert.equal(D.openScrollTop(330, 48), 5.5 * 48 - 12);
  assert.equal(D.openScrollTop(0, 48), 0);
});

test("the old constants are gone; the defaults are written in one place", () => {
  const root = new URL("../", import.meta.url);
  const files = [
    ...readdirSync(new URL("lib/", root)).filter((f) => f.endsWith(".ts")).map((f) => `lib/${f}`),
    ...readdirSync(new URL("components/dashboard/schedule/", root)).map((f) => `components/dashboard/schedule/${f}`),
  ];
  for (const f of files) {
    assert.doesNotMatch(
      readFileSync(new URL(f, root), "utf8"),
      /DAY_VIEW_OPENS_AT_MIN|NO_CLOCK_IN_AFTER_MIN|\bSCHEDULING_DEFAULTS\b/,
      f
    );
  }
});

// ---- saving ----

// What updateDoc does with dotted paths.
function apply(doc, patch) {
  const out = structuredClone(doc);
  for (const [path, v] of Object.entries(patch)) {
    const [top, sub] = path.split(".");
    if (sub) out[top] = { ...(out[top] ?? {}), [sub]: v };
    else out[top] = v;
  }
  return out;
}

test("gear: only what changed; grace never replaces the rest of attendanceRules", () => {
  assert.deepEqual(C.gearPatch(values(), values(), true), {});
  assert.deepEqual(C.gearPatch(values({ minRestHours: 10 }), values(), true), { "schedulingSettings.minRestHours": 10 });
  const patch = C.gearPatch(values({ lateAfterMin: 5, overtimeAfterHours: 45, dayViewOpensAtMin: 360 }), values(), true);
  assert.deepEqual(patch, {
    "schedulingSettings.dayViewOpensAtMin": 360,
    "attendanceRules.gracePeriodMinutes": 5,
    weeklyOvertimeThreshold: 45,
  });
  const doc = { attendanceRules: { gracePeriodMinutes: 0, requireOverrideReason: false }, weeklyOvertimeThreshold: 40 };
  assert.deepEqual(apply(doc, patch), {
    attendanceRules: { gracePeriodMinutes: 5, requireOverrideReason: false },
    weeklyOvertimeThreshold: 45,
    schedulingSettings: { dayViewOpensAtMin: 360 },
  });
});

test("gear without the Settings permission: Late after + Overtime after are never in the write", () => {
  assert.deepEqual(C.gearPatch(values({ lateAfterMin: 5, overtimeAfterHours: 45, maxDayHours: 10 }), values(), false), {
    "schedulingSettings.maxDayHours": 10,
  });
});

test("both screens write the same new fields; a stale one never overwrites the other's", () => {
  const edited = { ...DEF, noClockInAfterMin: 20, dayViewOpensAtMin: 360, minRestHours: 10, maxDayHours: 10 };
  assert.deepEqual(C.schedulingPatch(edited, DEF), C.gearPatch({ ...values(), ...edited }, values(), true));
  // Settings page loaded, then the gear saves min rest, then Settings saves max day.
  let doc = apply({}, C.gearPatch(values({ minRestHours: 10 }), values(), false));
  doc = apply(doc, C.schedulingPatch({ ...DEF, maxDayHours: 10 }, DEF));
  assert.deepEqual(C.resolveSchedulingSettings(doc.schedulingSettings), { ...DEF, minRestHours: 10, maxDayHours: 10 });
  // Settings save with nothing changed on the Scheduling tab: no scheduling write at all.
  assert.deepEqual(C.schedulingPatch(DEF, DEF), {});
  // And the other way round: gear opened, Settings saves, gear saves.
  doc = apply({}, C.schedulingPatch({ ...DEF, maxDayHours: 10 }, DEF));
  doc = apply(doc, C.gearPatch(values({ minRestHours: 10 }), values(), false));
  assert.deepEqual(C.resolveSchedulingSettings(doc.schedulingSettings), { ...DEF, minRestHours: 10, maxDayHours: 10 });
});

test("Settings page: the full save writes the scheduling map only through schedulingPatch", () => {
  const src = readFileSync(new URL("../lib/hooks/useSettingsPage.ts", import.meta.url), "utf8");
  const save = src.slice(src.indexOf("await updateDoc(companyRef, {"), src.indexOf("setLogoUrl(newLogoUrl)"));
  assert.match(save, /\.\.\.\(originalSnapshot \? schedulingPatch\(schedulingSettings, originalSnapshot\.schedulingSettings\) : \{\}\)/);
  assert.doesNotMatch(save, /^\s*schedulingSettings,/m);
});

test("dirty dots: Late after = General + Scheduling, Overtime after = Export + Scheduling, new fields = Scheduling", () => {
  const snap = (over = {}) => ({
    companyName: "C", businessOpen: "08:00", businessClose: "17:00", otThreshold: "40", otMultiplier: "1.5",
    overtime: {}, tipsEnabled: false, attendanceRules: { gracePeriodMinutes: 0, requireOverrideReason: true },
    alerts: {}, appSettings: {}, exportSettings: {}, faceVerification: {}, autoClockOut: {}, schedulingSettings: DEF, ...over,
  });
  const dirty = (over) => [...computeDirtyTabs(snap(over), snap(), false)].sort();
  assert.deepEqual(dirty({}), []);
  assert.deepEqual(dirty({ attendanceRules: { gracePeriodMinutes: 5, requireOverrideReason: true } }), ["general", "scheduling"]);
  assert.deepEqual(dirty({ otThreshold: "45" }), ["export", "scheduling"]);
  for (const k of C.SCHEDULING_SETTING_KEYS) {
    assert.deepEqual(dirty({ schedulingSettings: { ...DEF, [k]: DEF[k] + 30 } }), ["scheduling"], k);
  }
  assert.deepEqual(dirty({ companyName: "X" }), ["general"]);
});

test("the gear is only rendered with the Scheduling permission", () => {
  const view = readFileSync(new URL("../components/dashboard/schedule/ScheduleView.tsx", import.meta.url), "utf8");
  assert.match(view, /\{canEdit && settingsOpen && \(\s*<ScheduleSettingsModal/);
});
