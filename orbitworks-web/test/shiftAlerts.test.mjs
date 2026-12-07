// Scheduling V1 Step 10 - the website side of the shift alerts: defaults,
// validator, Settings card, labels, rules mirror.
// Plain Node. Run via: node --test test/shiftAlerts.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const V = await import("../lib/validators/shiftAlerts.ts");
const U = await import("../lib/dashboardOverviewUtils.ts");
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const ok = { shiftLateAlert: false, shiftNoShowAlert: false, shiftLeftEarlyAlert: false, shiftLeftEarlyMinutes: 15, shiftEarlyClockInAlert: false, shiftLeftLateAlert: false };
const TYPES = ["shiftLate", "shiftNoShow", "shiftLeftEarly", "shiftEarlyClockIn", "shiftLeftLate"];

test("validator: good values, other alert keys left alone", () => {
  assert.equal(V.shiftAlertsError(ok), null);
  assert.equal(V.shiftAlertsError({ ...ok, maxHoursThreshold: "x", lateEmployeeAlert: true }), null);
  for (const n of [0, 240]) assert.equal(V.shiftAlertsError({ ...ok, shiftLeftEarlyMinutes: n }), null);
});

test("validator: bad values", () => {
  for (const n of [-1, 241, 1.5, "15", NaN, null, undefined]) {
    assert.match(V.shiftAlertsError({ ...ok, shiftLeftEarlyMinutes: n }), /0 to 240/, String(n));
  }
  for (const k of ["shiftLateAlert", "shiftNoShowAlert", "shiftLeftEarlyAlert", "shiftEarlyClockInAlert", "shiftLeftLateAlert"]) {
    assert.notEqual(V.shiftAlertsError({ ...ok, [k]: "true" }), null);
  }
});

test("defaults are OFF / 15 on the website; the old names are not used", () => {
  const s = src("lib/hooks/useCompanySettings.ts");
  for (const line of ["shiftLateAlert: false,", "shiftNoShowAlert: false,", "shiftLeftEarlyAlert: false,", "shiftLeftEarlyMinutes: 15,", "shiftEarlyClockInAlert: false,", "shiftLeftLateAlert: false,"]) {
    assert.ok(s.includes(line), line);
  }
  for (const f of ["lib/hooks/useCompanySettings.ts", "components/dashboard/settings/AlertsCard.tsx", "functions/src/shiftAlerts.ts"]) {
    assert.doesNotMatch(src(f), /lateEmployeeAlert|noShowAlert\b/, f);
  }
});

test("labels and severities exist for the new types, website and functions", () => {
  for (const t of TYPES) {
    assert.ok(U.ALERT_SHORT_TAGS[t], t);
    assert.equal(U.ALERT_SEVERITY[t], "warning");
    assert.match(src("functions/src/alerts.ts"), new RegExp(`"${t}"`));
    assert.match(src("functions/src/pushSend.ts"), new RegExp(`${t}: "`));
  }
  assert.equal(U.alertTitle({ label: "Juan", alertType: "shiftNoShow" }), "Juan - No-Show");
});

test("12/06 early / left late: rules allow the toggles; server writes them without a push", () => {
  const rules = src("firestore.rules");
  assert.ok(rules.includes("d.alerts.get('shiftEarlyClockInAlert', false) is bool"));
  assert.ok(rules.includes("d.alerts.get('shiftLeftLateAlert', false) is bool"));
  assert.ok(rules.includes("isIntBetween(d.schedulingSettings.get('earlyClockInAfterMin', 5), 1, 240)"));
  assert.ok(rules.includes("isIntBetween(d.schedulingSettings.get('leftLateAfterMin', 15), 1, 240)"));
  const sa = src("functions/src/shiftAlerts.ts");
  assert.match(sa, /alertType: "shiftEarlyClockIn", span, message, noPush: true/);
  assert.match(sa, /alertType: "shiftLeftLate", span, message, noPush: true/);
  const card = src("components/dashboard/settings/AlertsCard.tsx");
  assert.match(card, /alerts\.shiftEarlyClockInAlert/);
  assert.match(card, /alerts\.shiftLeftLateAlert/);
});

test("rules and server use the same range and default", () => {
  assert.ok(src("firestore.rules").includes("isIntBetween(d.alerts.get('shiftLeftEarlyMinutes', 15), 0, 240)"));
  assert.ok(src("functions/src/shiftAlerts.ts").includes("intOr(a.shiftLeftEarlyMinutes, 0, 240, SHIFT_LEFT_EARLY_DEFAULT_MIN)"));
});

test("Settings checks the shift alerts before the save", () => {
  const s = src("lib/hooks/useSettingsPage.ts");
  assert.ok(s.indexOf("shiftAlertsError(alerts)") > 0);
  assert.ok(s.indexOf("shiftAlertsError(alerts)") < s.indexOf("await updateDoc(companyRef, {"));
});
