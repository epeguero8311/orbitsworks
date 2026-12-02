// Scheduling V1 Step 7 - firestore.rules for companies/{c}.schedulingSettings.
// Run (from orbitworks-web): firebase emulators:exec --only firestore --project demo-orbitworks "cd functions && node --test test/schedulingSettingsRules.test.js"
//
// Covers: the who-can-edit table (new map = Scheduling OR Settings; grace
// period + OT threshold = Settings only); Scheduling alone can't change or
// sneak in anything else; types, ranges, unknown keys; cross-company; the
// full Settings save (the live website's payload) still works.
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { setDoc, doc, updateDoc, getDoc, deleteField } = require("firebase/firestore");

const A = "companyA";
const B = "companyB";
let testEnv;

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "orbitworks-scheduling-settings-rules-test",
    firestore: {
      host: "localhost",
      port: 8090,
      rules: fs.readFileSync(path.join(__dirname, "..", "..", "firestore.rules"), "utf8"),
    },
  });
});
test.after(async () => testEnv.cleanup());

// A company that never saved the new fields.
const company = {
  name: "Company A",
  planTier: "core_tier1",
  employeeCap: 25,
  weeklyOvertimeThreshold: 40,
  attendanceRules: { gracePeriodMinutes: 0, requireOverrideReason: true },
};
const seed = (data) =>
  testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "companies", A), data);
  });

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await seed(company);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "companies", B), { ...company, name: "Company B" });
  });
});

const ctxFor = (uid, claims, companyId = A) => testEnv.authenticatedContext(uid, { companyId, ...claims }).firestore();
const adminWith = (perms, allSites = true) => ctxFor("uid" + perms.join(""), { role: "admin", lvl: "admin", allSites, perms });
const owner = () => ctxFor("uidOwner", { role: "owner" });
const full = () => ctxFor("uidFull", { role: "admin", lvl: "full", allSites: true, perms: [] });
const schSet = () => adminWith(["sch", "set"]);
const schOnly = () => adminWith(["sch"]);
const schOnlySites = () => adminWith(["sch"], false); // site-limited
const setOnly = () => adminWith(["set"]);
const setOnlySites = () => adminWith(["set"], false);
const neither = () => adminWith(["ah", "em", "pay", "exp", "an", "bil", "inv"]);
const legacy = () => ctxFor("uidLegacy", { role: "admin" });
const supervisor = () => ctxFor("uidSup", { role: "supervisor", employeeId: "s1" });
const employee = () => ctxFor("uidEmp", { role: "employee", employeeId: "e1" });
const anonymous = () => testEnv.unauthenticatedContext().firestore();

const ref = (db, c = A) => doc(db, "companies", c);
const oneNew = { "schedulingSettings.minRestHours": 10 };
const allNew = { schedulingSettings: { noClockInAfterMin: 20, dayViewOpensAtMin: 360, minRestHours: 10, maxDayHours: 10 } };
const grace = { "attendanceRules.gracePeriodMinutes": 5 };
const overtime = { weeklyOvertimeThreshold: 45 };

test("new fields: Scheduling OR Settings (owner, Full, both, either one, site-limited, legacy)", async () => {
  for (const who of [owner, full, schSet, schOnly, schOnlySites, setOnly, setOnlySites, legacy]) {
    await seed(company);
    await assertSucceeds(updateDoc(ref(who()), oneNew));
    await assertSucceeds(updateDoc(ref(who()), allNew));
    await assertSucceeds(updateDoc(ref(who()), oneNew));
  }
});

test("new fields: nobody else", async () => {
  for (const who of [neither, supervisor, employee, anonymous]) {
    await assertFails(updateDoc(ref(who()), oneNew));
    await assertFails(updateDoc(ref(who()), allNew));
  }
});

test("Late after + Overtime after: Settings only", async () => {
  for (const who of [owner, full, schSet, setOnly, legacy]) {
    await seed(company);
    await assertSucceeds(updateDoc(ref(who()), grace));
    await assertSucceeds(updateDoc(ref(who()), overtime));
    await assertSucceeds(updateDoc(ref(who()), { ...oneNew, ...grace, ...overtime }));
  }
  // Reseed: a write that changes nothing has no affected keys.
  await seed(company);
  for (const who of [schOnly, schOnlySites, neither, supervisor, employee]) {
    await assertFails(updateDoc(ref(who()), grace));
    await assertFails(updateDoc(ref(who()), overtime));
  }
});

test("Scheduling only: nothing else on the company doc, alone or next to the map", async () => {
  const others = [
    grace, overtime, { name: "X" }, { tipsEnabled: true }, { overtimeEnabled: true }, { approvalsColumns: ["worked"] },
    { alerts: { overtimeWarning: false } }, { businessHours: { open: "09:00", close: "18:00" } }, { logoUrl: "x" },
    { authMode: "shared" }, { planTier: "pro_tier1" }, { employeeCap: 999 }, { newField: 1 }, { name: deleteField() },
  ];
  for (const o of others) {
    await assertFails(updateDoc(ref(schOnly()), o));
    await assertFails(updateDoc(ref(schOnly()), { ...oneNew, ...o }));
  }
  // Replacing the whole doc is not a way around it.
  await assertFails(setDoc(ref(schOnly()), allNew));
});

test("types, ranges, unknown keys, deleting the map - refused for everyone, even the owner", async () => {
  const bad = [
    { noClockInAfterMin: 0 }, { noClockInAfterMin: 241 }, { noClockInAfterMin: 1.5 }, { noClockInAfterMin: "15" }, { noClockInAfterMin: null },
    { earlyClockOutAfterMin: -1 }, { earlyClockOutAfterMin: 241 }, { earlyClockOutAfterMin: 2.5 }, { earlyClockOutAfterMin: "15" },
    { dayViewOpensAtMin: -30 }, { dayViewOpensAtMin: 1440 }, { dayViewOpensAtMin: 495 }, { dayViewOpensAtMin: "480" },
    { minRestHours: -1 }, { minRestHours: 25 }, { minRestHours: 8.5 }, { minRestHours: true },
    { maxDayHours: 0 }, { maxDayHours: 25 }, { maxDayHours: [12] },
    { lateAfterMin: 5 }, { minRestHours: 8, extra: 1 },
  ];
  for (const who of [owner, setOnly, schOnly]) {
    for (const b of bad) await assertFails(updateDoc(ref(who()), { schedulingSettings: b }));
    for (const b of [null, 5, "x", []]) await assertFails(updateDoc(ref(who()), { schedulingSettings: b }));
    await assertFails(updateDoc(ref(who()), { "schedulingSettings.extra": 1 }));
  }
  await seed({ ...company, ...allNew });
  for (const who of [owner, schOnly]) await assertFails(updateDoc(ref(who()), { schedulingSettings: deleteField() }));
});

test("range edges pass; a partial map is fine", async () => {
  for (const good of [
    { noClockInAfterMin: 1 }, { noClockInAfterMin: 240 }, { dayViewOpensAtMin: 0 }, { dayViewOpensAtMin: 1410 },
    { earlyClockOutAfterMin: 0 }, { earlyClockOutAfterMin: 240 },
    { minRestHours: 0 }, { minRestHours: 24 }, { maxDayHours: 1 }, { maxDayHours: 24 }, {},
  ]) {
    await assertSucceeds(updateDoc(ref(schOnly()), { schedulingSettings: good }));
  }
});

test("cross-company refused", async () => {
  for (const claims of [{ role: "owner" }, { role: "admin", lvl: "full", allSites: true, perms: [] }, { role: "admin", lvl: "admin", allSites: true, perms: ["sch", "set"] }]) {
    await assertFails(updateDoc(ref(ctxFor("uidB", claims, B)), oneNew));
  }
  await assertFails(updateDoc(ref(schOnly(), B), oneNew));
});

// The live website's Settings save (before Step 7): every field, no map.
const fullSave = {
  name: "Company A2",
  authMode: "individual",
  logoUrl: null,
  businessHours: { open: "08:00", close: "17:00" },
  weeklyOvertimeThreshold: 45,
  overtimeMultiplier: 1.5,
  overtimeEnabled: false,
  dailyOvertimeThreshold: 0,
  overtimeWeekStartsOn: 1,
  overtimeRoundMinutes: 0,
  tipsEnabled: false,
  attendanceRules: { gracePeriodMinutes: 5, requireOverrideReason: true },
  alerts: { maxHoursWarning: true },
  appSettings: { askJobSiteEachTime: true },
  exportSettings: { roundDailyMinutes: 0, roundTotalMinutes: 0, automaticBreakMinutes: 0, minimumShiftHours: 0 },
  autoClockOut: { enabled: false, maxWorkedHours: 12 },
};

test("the old full Settings save still works, with and without the map on the doc, and leaves it alone", async () => {
  for (const who of [owner, full, schSet, setOnly, legacy]) {
    await seed(company);
    await assertSucceeds(updateDoc(ref(who()), fullSave));
    await seed({ ...company, ...allNew });
    await assertSucceeds(updateDoc(ref(who()), fullSave));
    const snap = await getDoc(ref(who()));
    if (JSON.stringify(Object.entries(snap.data().schedulingSettings).sort()) !== JSON.stringify(Object.entries(allNew.schedulingSettings).sort())) {
      throw new Error("the map changed");
    }
    // The Step 7 page: same save + one changed scheduling field.
    await assertSucceeds(updateDoc(ref(who()), { ...fullSave, ...oneNew }));
  }
  await seed(company);
  for (const who of [schOnly, neither]) await assertFails(updateDoc(ref(who()), fullSave));
});

test("a bad map put there by the server doesn't block other Settings saves", async () => {
  await seed({ ...company, schedulingSettings: { minRestHours: "bad" } });
  await assertSucceeds(updateDoc(ref(setOnly()), fullSave));
});
