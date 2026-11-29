// DEV ONLY - Task 8 (Reports job site picker) live checks against the
// DEPLOYED dev getShiftData (orbitworks-dev-ew; project fixed below). Real
// email/password sign-ins through the Firebase client SDK (same as
// devLiveSecurityChecks.mjs), then the website's own report code
// (lib/reportOvertime.ts) on what the server returned. Read-only.
//
//   cd functions && node scripts/devLiveSitePickerChecks.mjs
//
// Needs: devSeedSecurity.js + devSeedSitePicker.js --apply on dev, passwords
// in scripts/.dev-seed-logins.local. Exit 1 on any failure.
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

const W = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const wreq = createRequire(`${W}/package.json`);
const { initializeApp } = wreq("firebase/app");
const { getAuth, signInWithEmailAndPassword } = wreq("firebase/auth");
const { getFunctions, httpsCallable } = wreq("firebase/functions");
await import(pathToFileURL(`${W}/test/helpers/aliasHooks.mjs`).href);
const { buildOvertimeReportRows, pairReportShifts } = await import(pathToFileURL(`${W}/lib/reportOvertime.ts`).href);

const PROJECT = "orbitworks-dev-ew";
const CONFIG = {
  apiKey: "AIzaSyCmxM7S1kTHVwC6YJlQcDYebBayFhLX8jQ",
  authDomain: "orbitworks-dev-ew.firebaseapp.com",
  projectId: PROJECT,
  storageBucket: "orbitworks-dev-ew.firebasestorage.app",
  messagingSenderId: "797101077485",
  appId: "1:797101077485:web:319119d9bf71be32336de4",
};
const loginsText = fs.readFileSync(`${W}/functions/scripts/.dev-seed-logins.local`, "utf8");
const pw = (email) => {
  const line = loginsText.split(/\r?\n/).reverse().find((l) => l.includes(`email=${email}`));
  const m = line && /password=(\S+)/.exec(line);
  if (!m) throw new Error(`no password for ${email}`);
  return m[1];
};
async function login(key, email) {
  const app = initializeApp(CONFIG, key);
  await signInWithEmailAndPassword(getAuth(app), email, pw(email));
  const fn = getFunctions(app, "us-central1");
  return (data) => httpsCallable(fn, "getShiftData")(data).then((r) => r.data);
}

let failed = 0;
const rec = (id, name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} [${id}] ${name}${detail ? " - " + detail : ""}`);
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Mon Nov 16 - Sun Nov 22 2026, Chicago (CST = UTC-6), as the Reports page asks.
const RANGE = { startMs: Date.UTC(2026, 10, 15, 6), endMs: Date.UTC(2026, 10, 23, 5, 59, 59), startDate: "2026-11-15", endDate: "2026-11-22" };
const WANT = { clockEvents: true, approvals: true, overtime: true };
const JUAN = "juan-split";
// Juan's shifts as "day|site" for one result.
const juanShifts = (r) =>
  r.clockEvents
    .filter((e) => e.employeeId === JUAN && e.type === "in")
    .map((e) => `${new Date(e.timestamp.__ts - 6 * 3600e3).getUTCDate()}|${e.siteId ?? "unassigned"}`)
    .sort();
const inOn = (r, day, site) =>
  r.clockEvents.find((e) => e.employeeId === JUAN && e.type === "in" && (e.siteId ?? "unassigned") === site && new Date(e.timestamp.__ts - 6 * 3600e3).getUTCDate() === day);

const owner = await login("owner", "sec-owner@dev.orbitsworks.test");
const ada = await login("ada", "sec-admin-a@dev.orbitsworks.test");
const abby = await login("abby", "sec-admin-ab@dev.orbitsworks.test");
const una = await login("una", "sec-admin-abu@dev.orbitsworks.test");
const nora = await login("nora", "sec-admin-noexport@dev.orbitsworks.test");

// ---- what each admin's Reports load returns (server enforcement, rule 9) ----
const abbyAll = await abby({ purpose: "shifts", ...RANGE, want: WANT });
rec("b", "A + B admin: Juan's A + B shifts only (no C, no Unassigned, no D)", eq(juanShifts(abbyAll), ["16|site-a", "17|site-a", "19|site-b"]), juanShifts(abbyAll).join(" "));
const abbyAsk = await abby({ purpose: "shifts", ...RANGE, siteIds: ["site-c", "unassigned", "site-d"], want: WANT });
rec("9", "A + B admin asking for C + Unassigned + D by name gets none of it", juanShifts(abbyAsk).length === 0, juanShifts(abbyAsk).join(" "));
const abbyA = await abby({ purpose: "shifts", ...RANGE, siteIds: ["site-a"], want: WANT });
rec("e", "A + B admin with only A picked: B rows gone", eq(juanShifts(abbyA), ["16|site-a", "17|site-a"]), juanShifts(abbyA).join(" "));
const unaAll = await una({ purpose: "shifts", ...RANGE, want: WANT });
rec("c", "A + B + Unassigned admin: A, B and the Unassigned shift", eq(juanShifts(unaAll), ["16|site-a", "17|site-a", "18|unassigned", "19|site-b"]), juanShifts(unaAll).join(" "));
const adaAll = await ada({ purpose: "shifts", ...RANGE, want: WANT });
rec("d", "A-only admin: Site A shifts only", eq(juanShifts(adaAll), ["16|site-a", "17|site-a"]), juanShifts(adaAll).join(" "));
const ownerAll = await owner({ purpose: "shifts", ...RANGE, want: WANT });
rec("a", "owner (no picker narrowing): every site incl. Unassigned + inactive D", eq(juanShifts(ownerAll), ["16|site-a", "16|site-c", "17|site-a", "17|site-c", "18|unassigned", "19|site-b", "20|site-d"]), juanShifts(ownerAll).join(" "));

// ---- export permission + export = their sites (rule 6 / C1) ----
let noraExport = "allowed";
try {
  await nora({ purpose: "export", ...RANGE, want: WANT });
} catch (e) {
  noraExport = e.code;
}
rec("i", "admin without Export payroll: export read refused", /permission-denied/.test(noraExport), noraExport);
const abbyExport = await abby({ purpose: "export", ...RANGE, want: WANT });
rec("6", "A + B admin's export read = A + B only (no longer every site)", eq(juanShifts(abbyExport), ["16|site-a", "17|site-a", "19|site-b"]), juanShifts(abbyExport).join(" "));

// ---- g: split shift, OT from the full day ----
const sA16 = inOn(abbyAll, 16, "site-a");
const o16 = sA16 && abbyAll.overtime?.[sA16.id];
rec("g", "A + B admin, Mon Nov 16 A shift: worked 5h, OT 0, day total 14h / 6h OT", !!o16 && o16.workedMinutes === 300 && o16.overtimeMinutes === 0 && o16.dayWorkedMinutes === 840 && o16.dayOvertimeMinutes === 360, JSON.stringify(o16));

// The website's row code on that server data (server path, H1): A row 5h, OT 0.
function rowsFrom(result, visible) {
  const events = result.clockEvents.filter((e) => e.employeeId === JUAN).map((e) => ({ id: e.id, employeeId: e.employeeId, type: e.type, ms: e.timestamp.__ts }));
  const allSitesShiftMinutes = new Map(Object.entries(result.overtime ?? {}).map(([id, o]) => [id, { workedMinutes: o.workedMinutes, overtimeMinutes: o.overtimeMinutes }]));
  const frozen = new Map(Object.entries(result.overtime ?? {}).filter(([, o]) => typeof o.overtimeMinutes === "number").map(([id, o]) => [id, o.overtimeMinutes]));
  const autoBreak = new Map(result.approvals.filter((a) => a.status === "approved").map((a) => [a.id, { minutes: a.autoBreakMinutesApplied ?? 0, minShiftHours: a.autoBreakMinShiftHoursApplied ?? 0 }]));
  return buildOvertimeReportRows({
    shifts: pairReportShifts(events),
    employees: new Map([[JUAN, { name: "Juan Split", defaultJobId: "laborer", customRate: null, isSubcontractor: false, subcontractorName: null }]]),
    jobs: new Map([["laborer", { id: "laborer", name: "Laborer", hourlyRate: 15, active: true }]]),
    jobIdByClockInId: new Map(),
    autoBreakByClockInId: autoBreak,
    settings: { enabled: true, weeklyThresholdHours: 40, dailyThresholdHours: 8, weekStartsOn: 1, multiplier: 1.5, roundOvertimeMinutes: 0, automaticBreakMinutes: 30, minimumShiftHours: 6, timeZone: "America/Chicago" },
    roundDailyMinutes: 0,
    startDate: "2026-11-16",
    endDate: "2026-11-22",
    frozenOvertimeMinutesByClockInId: frozen,
    allSitesShiftMinutes,
    ...(visible ? { visibleClockInIds: visible } : {}),
  }).filter((r) => r.kind !== "job");
}
const view = (rows, date) => rows.filter((r) => r.date === date).map((r) => [r.workedMinutes / 60, r.overtimeMinutes / 60]);
rec("g", "website rows (A + B admin): Mon A row 5h, OT 0", eq(view(rowsFrom(abbyAll), "2026-11-16"), [[5, 0]]), JSON.stringify(view(rowsFrom(abbyAll), "2026-11-16")));

// ---- h: Automatic Break with OT ON (Tue Nov 17: A 5h + C 4h, 30 min break on C) ----
const ownerFull = view(rowsFrom(ownerAll), "2026-11-17");
rec("h", "owner full view Tue: 9h clocked -> 8.5h worked, 0.5h OT", eq(ownerFull, [[8.5, 0.5]]), JSON.stringify(ownerFull));
const ownerC = await owner({ purpose: "shifts", ...RANGE, siteIds: ["site-c"], want: WANT });
const sC17 = inOn(ownerC, 17, "site-c");
const oC17 = sC17 && ownerC.overtime?.[sC17.id];
rec("h", "owner with only C picked (server numbers): C worked 3.5h (break on C), OT 0.5h", !!oC17 && oC17.workedMinutes === 210 && oC17.overtimeMinutes === 30, JSON.stringify(oC17));
const narrowC = view(rowsFrom(ownerC), "2026-11-17");
const narrowA = view(rowsFrom(abbyA), "2026-11-17");
rec("h", "narrowed views add up to the full view (A 5h/0 + C 3.5h/0.5)", eq(narrowA, [[5, 0]]) && eq(narrowC, [[3.5, 0.5]]), `A ${JSON.stringify(narrowA)} C ${JSON.stringify(narrowC)}`);
// Owner direct path (all events, visible = C only) gives the same.
const directC = (() => {
  const vis = new Set(ownerAll.clockEvents.filter((e) => e.employeeId === JUAN && e.type === "in" && e.siteId === "site-c").map((e) => e.id));
  return view(rowsFrom({ ...ownerAll, overtime: {} }, vis), "2026-11-17");
})();
rec("h", "owner direct path, C picked: same 3.5h / 0.5h", eq(directC, [[3.5, 0.5]]), JSON.stringify(directC));

// ---- j: Time History as a restricted admin (export purpose, one employee) ----
const th = await ada({ purpose: "export", ...RANGE, employeeId: JUAN, want: WANT });
const thSites = [...new Set(th.clockEvents.map((e) => e.siteId ?? "unassigned"))];
const thA16 = inOn(th, 16, "site-a");
const thO = thA16 && th.overtime?.[thA16.id];
rec("j", "A-only admin Time History: Site A only, OT/worked from the full week", eq(thSites, ["site-a"]) && !!thO && thO.overtimeMinutes === 0 && thO.workedMinutes === 300 && thO.dayWorkedMinutes === 840, `${thSites.join(",")} ${JSON.stringify(thO)}`);

// ---- Task 9 (A1): Overview never sends a restricted admin another site's records ----
const nowMs = Date.now();
const OV = { startMs: nowMs - 8 * 86400000, endMs: nowMs + 60000, want: { clockEvents: true, siteExits: true } };
const adaOv = await ada({ purpose: "overview", ...OV });
const foreign = adaOv.clockEvents.filter((e) => e.siteId !== "site-a").length + adaOv.siteExits.filter((e) => e.siteId !== "site-a").length;
rec("T9", "A-only admin overview: zero other-site clock events / site exits", foreign === 0, `${adaOv.clockEvents.length} events, ${adaOv.siteExits.length} exits, foreign=${foreign}`);
rec("T9", "A-only admin overview: plain Overview values present (active / attendance / exits)", !!adaOv.overview && Array.isArray(adaOv.overview.active) && Array.isArray(adaOv.overview.attendance) && Array.isArray(adaOv.overview.exits));
const badKeys = (adaOv.overview?.active ?? []).filter((a) => Object.keys(a).sort().join() !== "employeeId,employeeName,sinceMs,siteId,siteName,status,workedMinutes");
rec("T9", "clocked-in entries carry only name / site / status / since / worked minutes", badKeys.length === 0);
const ownerOv = await owner({ purpose: "overview", ...OV });
rec("T9", "owner overview unchanged (full records, no summary)", ownerOv.overview === undefined || ownerOv.overview === null);

console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
process.exit(failed ? 1 : 0);
