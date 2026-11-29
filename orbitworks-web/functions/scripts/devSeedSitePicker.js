#!/usr/bin/env node
// DEV ONLY - fixtures for the Task 8 browser checks (Reports job site picker)
// in Security Test Co (sec-test-company, made by devSeedSecurity.js).
// Refuses every other project.
//
//   cd functions && npm run build
//   node scripts/devSeedSitePicker.js --project orbitworks-dev-ew             (dry run)
//   node scripts/devSeedSitePicker.js --project orbitworks-dev-ew --apply     (writes)
//   node scripts/devSeedSitePicker.js --project orbitworks-dev-ew --apply --crescent
//       (only adds 4 admin logins to the Crescent Krewe demo company on dev -
//        no shifts, sites or settings change there; see CRESCENT below)
//   node scripts/devSeedSitePicker.js --project orbitworks-dev-ew --apply --restore
//       (puts the company's Overtime / Automatic Break settings back to what
//        they were before --apply; the added sites, logins and shifts stay)
//
// Adds (nothing existing is changed except the settings below):
//   - job sites site-b "Site B" (active) and site-d "Site D (old)" (INACTIVE)
//   - employee "Juan Split" (Laborer $15), APPROVED shifts, no frozen OT:
//       Mon Nov 16 2026  5h Site A (6-11) + 9h Site C (12-21)   -> daily OT 8: 6h OT on C
//                        (approved with NO Automatic Break, so the day is 14h)
//       Tue Nov 17       5h Site A (6-11) + 4h Site C (12-16)   -> Automatic Break 30 min
//                        once per day (day > 6h), lands on C; 8.5h worked, 0.5h OT
//       Wed Nov 18       4h no job site (Unassigned, 8-12)
//       Thu Nov 19       4h Site B (7-11)
//       Fri Nov 20       3h Site D (7-10, inactive site)
//   - admin logins (random passwords appended to scripts/.dev-seed-logins.local):
//       "Abby AB"        sites A + B, every permission but Billing
//       "Una ABU"        sites A + B + Unassigned, every permission but Billing
//       "Nora NoExport"  sites A + B, every permission but Billing + Export payroll
//   - company: overtimeEnabled true, dailyOvertimeThreshold 8,
//     exportSettings.automaticBreakMinutes 30 / minimumShiftHours 6
//     (previous values saved on the company doc as sitePickerSeedRestore).
//
// Credentials: Application Default Credentials for the dev project.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const guard = require("./lib/projectGuard");

const DEV = "orbitworks-dev-ew";
const args = guard.parseArgs(process.argv.slice(2), "devSeedSitePicker.js", ["--restore", "--crescent"]);
if (args.project !== DEV) guard.fail(`This script only runs with --project ${DEV}.`);
guard.lockProject(args.project);

const COMPANY_ID = "sec-test-company";
const LOGINS_FILE = path.join(__dirname, ".dev-seed-logins.local");
const NEW_SITES = [
  { id: "site-b", name: "Site B", active: true },
  { id: "site-d", name: "Site D (old)", active: false },
];
const SITE_NAMES = { "site-a": "Site A", "site-b": "Site B", "site-c": "Site C", "site-d": "Site D (old)" };
const JUAN = { id: "juan-split", name: "Juan Split", pin: "5777" };
// [day, fromHour, toHour, siteId|null]
const SHIFTS = [
  [16, 6, 11, "site-a"],
  [16, 12, 21, "site-c"],
  [17, 6, 11, "site-a"],
  [17, 12, 16, "site-c"],
  [18, 8, 12, null],
  [19, 7, 11, "site-b"],
  [20, 7, 10, "site-d"],
];
const ALL_BUT_BILLING = { approveHours: true, employees: true, editPay: true, exportPayroll: true, analytics: true, billing: false, settings: true, invites: true };
const ADMINS = {
  ab: { email: "sec-admin-ab@dev.orbitsworks.test", name: "Abby AB", sites: ["site-a", "site-b"], permissions: ALL_BUT_BILLING },
  abu: { email: "sec-admin-abu@dev.orbitsworks.test", name: "Una ABU", sites: ["site-a", "site-b", "unassigned"], permissions: ALL_BUT_BILLING },
  noexport: { email: "sec-admin-noexport@dev.orbitsworks.test", name: "Nora NoExport", sites: ["site-a", "site-b"], permissions: { ...ALL_BUT_BILLING, exportPayroll: false } },
};
// --crescent: Crescent Krewe Hospitality Group on dev (more employees).
const CRESCENT = {
  companyName: "Crescent Krewe Hospitality Group",
  fritzels: "NLA2EmDYD5vEFjJTVulI", // Fritzel's European Jazz Pub
  krazy: "GeiGENgGETwjsIIJAtOv", // Krazy Korner
};
const CRESCENT_ADMINS = {
  ckfk: { email: "ck-admin-fk@dev.orbitsworks.test", name: "CK Fritzels+Krazy", sites: [CRESCENT.fritzels, CRESCENT.krazy], permissions: ALL_BUT_BILLING },
  ckfku: { email: "ck-admin-fku@dev.orbitsworks.test", name: "CK Fritzels+Krazy+Unassigned", sites: [CRESCENT.fritzels, CRESCENT.krazy, "unassigned"], permissions: ALL_BUT_BILLING },
  ckf: { email: "ck-admin-f@dev.orbitsworks.test", name: "CK Fritzels only", sites: [CRESCENT.fritzels], permissions: ALL_BUT_BILLING },
  cknoexport: { email: "ck-admin-noexport@dev.orbitsworks.test", name: "CK NoExport", sites: [CRESCENT.fritzels, CRESCENT.krazy], permissions: { ...ALL_BUT_BILLING, exportPayroll: false } },
};
// Chicago, Nov 2026 is CST (UTC-6).
const ct = (day, h) => Date.UTC(2026, 10, day, h + 6, 0);
const dateKey = (day) => `2026-11-${String(day).padStart(2, "0")}`;

const libDir = path.join(__dirname, "..", "lib");
if (!fs.existsSync(path.join(libDir, "adminAccess.js"))) guard.fail("lib/ not built - run `npm run build` in functions/ first.");

async function main() {
  const admin = require("firebase-admin");
  const { db } = require(path.join(libDir, "shared.js"));
  const { writeRoleClaims } = require(path.join(libDir, "adminAccess.js"));
  guard.assertResolvedProject(admin, args.project);
  const { FieldValue, Timestamp } = admin.firestore;
  const mode = args.restore ? "RESTORE" : args.crescent ? "CRESCENT LOGINS" : "SEED";
  console.log(`[devSeedSitePicker] project=${args.project} ${mode} ${args.apply ? "APPLY" : "DRY RUN (no writes)"}`);

  if (args.crescent) {
    const cs = await db.collection("companies").where("name", "==", CRESCENT.companyName).get();
    if (cs.size !== 1) guard.fail(`expected exactly one "${CRESCENT.companyName}" on dev, found ${cs.size}.`);
    const ck = cs.docs[0];
    for (const id of [CRESCENT.fritzels, CRESCENT.krazy]) {
      if (!(await ck.ref.collection("jobSites").doc(id).get()).exists) guard.fail(`job site ${id} not found in ${ck.id}.`);
    }
    for (const a of Object.values(CRESCENT_ADMINS)) {
      if (await admin.auth().getUserByEmail(a.email).catch(() => null)) guard.fail(`${a.email} already exists - nothing written.`);
    }
    console.log(`  ${CRESCENT.companyName} (${ck.id}): ${Object.values(CRESCENT_ADMINS).map((a) => `${a.name} ${a.email}`).join("; ")}`);
    if (!args.apply) return console.log("Dry run - nothing written.");
    const pws = {};
    for (const [k, a] of Object.entries(CRESCENT_ADMINS)) {
      pws[k] = crypto.randomBytes(12).toString("base64url");
      const u = await admin.auth().createUser({ email: a.email, password: pws[k], emailVerified: true, displayName: a.name });
      await db.collection("users").doc(u.uid).set({
        role: "admin", companyId: ck.id, name: a.name, email: a.email, assignedSiteIds: a.sites.filter((x) => x !== "unassigned"),
        adminAccess: { level: "admin", sites: a.sites, permissions: a.permissions }, createdAt: FieldValue.serverTimestamp(), devSeed: "site-picker",
      });
      await writeRoleClaims(u.uid, { role: "admin", companyId: ck.id });
    }
    fs.appendFileSync(LOGINS_FILE, [
      "",
      `# DEV ONLY - Task 8 site picker logins in ${CRESCENT.companyName} (${ck.id}), scripts/devSeedSitePicker.js --crescent, ${new Date().toISOString().slice(0, 10)}.`,
      ...Object.entries(CRESCENT_ADMINS).map(([k, a]) => `${k} (${a.name}): email=${a.email} password=${pws[k]}`),
    ].join("\n") + "\n");
    return console.log(`Done. Logins written to ${path.basename(LOGINS_FILE)} (gitignored).`);
  }

  const companyRef = db.collection("companies").doc(COMPANY_ID);
  const company = await companyRef.get();
  if (!company.exists) guard.fail(`companies/${COMPANY_ID} not found - run devSeedSecurity.js first.`);
  const c = company.data();

  if (args.restore) {
    const r = c.sitePickerSeedRestore;
    if (!r) guard.fail("No sitePickerSeedRestore on the company - nothing to restore.");
    console.log(`  back to: overtimeEnabled=${r.overtimeEnabled} dailyOvertimeThreshold=${r.dailyOvertimeThreshold} automaticBreakMinutes=${r.automaticBreakMinutes} minimumShiftHours=${r.minimumShiftHours}`);
    if (!args.apply) return console.log("Dry run - nothing written.");
    await companyRef.update({
      overtimeEnabled: r.overtimeEnabled ?? FieldValue.delete(),
      dailyOvertimeThreshold: r.dailyOvertimeThreshold ?? FieldValue.delete(),
      "exportSettings.automaticBreakMinutes": r.automaticBreakMinutes ?? 0,
      "exportSettings.minimumShiftHours": r.minimumShiftHours ?? 0,
      sitePickerSeedRestore: FieldValue.delete(),
    });
    return console.log("Restored.");
  }

  if (c.sitePickerSeeded) guard.fail("Already seeded (sitePickerSeeded on the company) - nothing written.");
  for (const a of Object.values(ADMINS)) {
    if (await admin.auth().getUserByEmail(a.email).catch(() => null)) guard.fail(`${a.email} already exists - nothing written.`);
  }
  const ex = c.exportSettings ?? {};
  const restore = {
    overtimeEnabled: c.overtimeEnabled ?? null,
    dailyOvertimeThreshold: c.dailyOvertimeThreshold ?? null,
    automaticBreakMinutes: ex.automaticBreakMinutes ?? 0,
    minimumShiftHours: ex.minimumShiftHours ?? 0,
  };
  console.log(`  sites: ${NEW_SITES.map((s) => `${s.name}${s.active ? "" : " (inactive)"}`).join(", ")}`);
  console.log(`  ${JUAN.name}: ${SHIFTS.length} approved shifts Nov 16-20`);
  console.log(`  admins: ${Object.values(ADMINS).map((a) => `${a.name} ${a.email} [${a.sites.join(", ")}]`).join("; ")}`);
  console.log(`  settings now: ${JSON.stringify(restore)} -> Overtime ON, daily 8, Automatic Break 30 min / 6 h`);
  if (!args.apply) return console.log("Dry run - nothing written.");

  const now = FieldValue.serverTimestamp();
  const ownerUid = c.ownerUid;
  const ownerName = "Security Test Co Owner";

  await companyRef.update({
    overtimeEnabled: true,
    dailyOvertimeThreshold: 8,
    "exportSettings.automaticBreakMinutes": 30,
    "exportSettings.minimumShiftHours": 6,
    sitePickerSeedRestore: restore,
  });

  for (const s of NEW_SITES) {
    await companyRef.collection("jobSites").doc(s.id).set({
      name: s.name, address: "", active: s.active, requireGeofence: false, lat: null, lng: null, geocodedAddress: null, placeId: null,
      createdAt: now, createdByUid: ownerUid,
    });
  }

  const emp = db.batch();
  emp.set(companyRef.collection("employees").doc(JUAN.id), {
    name: JUAN.name, active: true, jobId: "laborer", jobTitle: "Laborer", hourlyRate: null, subcontractorId: null, subcontractorName: null,
    isAdmin: false, isSupervisor: false, pin: JUAN.pin, assignedSiteIds: ["site-a", "site-c"], createdAt: now, devSeed: "site-picker",
  });
  emp.set(companyRef.collection("employeePins").doc(JUAN.id), { pin: JUAN.pin, updatedAt: Timestamp.now() });
  emp.set(companyRef.collection("pins").doc(JUAN.pin), { employeeId: JUAN.id, updatedAt: Timestamp.now() });
  await emp.commit();

  const clockIns = [];
  for (const [day, from, to, siteId] of SHIFTS) {
    const base = {
      employeeId: JUAN.id, employeeName: JUAN.name, siteId, siteName: siteId ? SITE_NAMES[siteId] : "",
      subcontractorId: null, subcontractorName: null, source: "adminManual", createdByUid: ownerUid, authorizedById: ownerUid, authorizedByName: ownerName,
    };
    const inRef = companyRef.collection("clockEvents").doc();
    await inRef.set({ ...base, type: "in", timestamp: Timestamp.fromMillis(ct(day, from)), createdAt: Timestamp.fromMillis(ct(day, from)) });
    await companyRef.collection("clockEvents").add({ ...base, type: "out", timestamp: Timestamp.fromMillis(ct(day, to)), createdAt: Timestamp.fromMillis(ct(day, to)) });
    clockIns.push({ id: inRef.id, day, siteId });
  }
  console.log(`  ${clockIns.length * 2} clock events written. Approving (after the trigger's pending docs)...`);
  let direct = 0;
  for (const s of clockIns) {
    const ref = companyRef.collection("timesheetApprovals").doc(s.id);
    let snap = await ref.get();
    for (let t = 0; !snap.exists && t < 60; t++) {
      await new Promise((r) => setTimeout(r, 1000));
      snap = await ref.get();
    }
    if (!snap.exists) direct++;
    await ref.set({
      employeeId: JUAN.id, employeeName: JUAN.name, date: dateKey(s.day), siteId: s.siteId, siteName: s.siteId ? SITE_NAMES[s.siteId] : "",
      status: "approved", approvedByUid: ownerUid, approvedByName: ownerName, approvedAt: Timestamp.now(),
      jobId: "laborer", jobName: "Laborer",
      // Monday = the plan's split-shift example (no break); other days the
      // company's Automatic Break, frozen at approval as Approve Hours does.
      autoBreakMinutesApplied: s.day === 16 ? 0 : 30, autoBreakMinShiftHoursApplied: s.day === 16 ? 0 : 6,
    }, { merge: true });
  }
  console.log(`  ${clockIns.length} approved${direct ? ` (${direct} approval docs written directly)` : ""}.`);

  const passwords = {};
  for (const [k, a] of Object.entries(ADMINS)) {
    passwords[k] = crypto.randomBytes(12).toString("base64url");
    const u = await admin.auth().createUser({ email: a.email, password: passwords[k], emailVerified: true, displayName: a.name });
    await db.collection("users").doc(u.uid).set({
      role: "admin", companyId: COMPANY_ID, name: a.name, email: a.email, assignedSiteIds: a.sites.filter((x) => x !== "unassigned"),
      adminAccess: { level: "admin", sites: a.sites, permissions: a.permissions }, createdAt: now,
    });
    await writeRoleClaims(u.uid, { role: "admin", companyId: COMPANY_ID });
  }
  await companyRef.update({ sitePickerSeeded: Timestamp.now() });

  fs.appendFileSync(LOGINS_FILE, [
    "",
    `# DEV ONLY - Task 8 site picker seed (scripts/devSeedSitePicker.js), ${new Date().toISOString().slice(0, 10)}. Security Test Co (${COMPANY_ID}).`,
    ...Object.entries(ADMINS).map(([k, a]) => `${k} (${a.name}): email=${a.email} password=${passwords[k]} sites=${a.sites.join("+")}`),
  ].join("\n") + "\n");
  console.log(`Done. Logins written to ${path.basename(LOGINS_FILE)} (gitignored).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
