#!/usr/bin/env node
// DEV ONLY - snapshot / compare / restore of the Crescent Krewe demo company
// (orbitworks-dev-ew) around the Task 8 g/h/k browser checks. Refuses every
// other project.
//
//   cd functions
//   node scripts/devCrescentSnapshot.js --project orbitworks-dev-ew --apply --save
//       writes scripts/.dev-restore-crescent.local (gitignored): the company
//       doc, every job site doc, every admin/owner users doc of the company
//       (role + adminAccess), and the approval docs below (+
//       the ids of their subcollection docs): Miguel Santos's two Fri Nov 27
//       2026 approvals (Le Bayou + Pier 424 - the split shift re-approved for g/h).
//   node scripts/devCrescentSnapshot.js --project orbitworks-dev-ew --compare
//       read-only: prints every difference between dev now and the file.
//   node scripts/devCrescentSnapshot.js --project orbitworks-dev-ew --apply --restore
//       writes the saved company doc, job sites and approval docs back
//       exactly (set, no merge), deletes approval subcollection docs created
//       after the save, then compares. Users docs are compared only (the
//       checks never change admin access).
//
// Credentials: Application Default Credentials for the dev project.

const fs = require("node:fs");
const path = require("node:path");
const guard = require("./lib/projectGuard");

const DEV = "orbitworks-dev-ew";
const args = guard.parseArgs(process.argv.slice(2), "devCrescentSnapshot.js", ["--save", "--compare", "--restore"]);
if (args.project !== DEV) guard.fail(`This script only runs with --project ${DEV}.`);
if ([args.save, args.compare, args.restore].filter(Boolean).length !== 1) guard.fail("Pick exactly one of --save, --compare, --restore.");
guard.lockProject(args.project);

const COMPANY_ID = "BR0gLl7a8LGjTCn9pxWS"; // Crescent Krewe Hospitality Group (dev)
const FILE = path.join(__dirname, ".dev-restore-crescent.local");

async function main() {
  const admin = require("firebase-admin");
  admin.initializeApp({ projectId: DEV });
  guard.assertResolvedProject(admin, args.project);
  const db = admin.firestore();
  const { Timestamp } = admin.firestore;
  const company = db.collection("companies").doc(COMPANY_ID);

  const enc = (v) => {
    if (v instanceof Timestamp) return { __ts: [v.seconds, v.nanoseconds] };
    if (Array.isArray(v)) return v.map(enc);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
    return v;
  };
  const dec = (v) => {
    if (v && typeof v === "object" && !Array.isArray(v) && Array.isArray(v.__ts) && Object.keys(v).length === 1) return new Timestamp(v.__ts[0], v.__ts[1]);
    if (Array.isArray(v)) return v.map(dec);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]));
    return v;
  };

  async function approvalIds() {
    // Miguel's two Nov 27 approvals, found by employee + date (ids differ per company).
    const snap = await company.collection("timesheetApprovals").where("employeeId", "==", "eshACNfPh72OMNYByU1V").get();
    return snap.docs.filter((d) => d.get("date") === "2026-11-27").map((d) => d.id).sort();
  }

  async function capture() {
    const c = await company.get();
    if (!c.exists) guard.fail(`companies/${COMPANY_ID} not found.`);
    const sites = {};
    for (const d of (await company.collection("jobSites").get()).docs) sites[d.id] = enc(d.data());
    const users = {};
    for (const d of (await db.collection("users").where("companyId", "==", COMPANY_ID).get()).docs) {
      const role = d.get("role");
      if (role === "admin" || role === "owner") users[d.id] = enc({ role, adminAccess: d.get("adminAccess") ?? null });
    }
    const approvals = {};
    for (const id of await approvalIds()) {
      const ref = company.collection("timesheetApprovals").doc(id);
      const snap = await ref.get();
      const subs = {};
      for (const col of await ref.listCollections()) subs[col.id] = (await col.get()).docs.map((d) => d.id).sort();
      approvals[id] = { data: enc(snap.data() ?? null), subs };
    }
    return { company: enc(c.data()), sites, users, approvals };
  }

  const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
  function diff(saved, now) {
    const out = [];
    const keys = new Set([...Object.keys(saved.company), ...Object.keys(now.company)]);
    for (const k of keys) if (stable(saved.company[k]) !== stable(now.company[k])) out.push(`company.${k}: ${stable(saved.company[k])} -> ${stable(now.company[k])}`);
    for (const id of new Set([...Object.keys(saved.sites), ...Object.keys(now.sites)])) {
      if (stable(saved.sites[id]) !== stable(now.sites[id])) out.push(`jobSites/${id} (${saved.sites[id]?.name ?? now.sites[id]?.name}): active ${saved.sites[id]?.active} -> ${now.sites[id]?.active}${stable({ ...saved.sites[id], active: 0 }) !== stable({ ...now.sites[id], active: 0 }) ? " (+ other fields)" : ""}`);
    }
    for (const id of new Set([...Object.keys(saved.users), ...Object.keys(now.users)])) if (stable(saved.users[id]) !== stable(now.users[id])) out.push(`users/${id}: access changed`);
    for (const id of new Set([...Object.keys(saved.approvals), ...Object.keys(now.approvals)])) {
      const a = saved.approvals[id], b = now.approvals[id];
      if (stable(a?.data) !== stable(b?.data)) out.push(`timesheetApprovals/${id}: fields differ`);
      if (stable(a?.subs) !== stable(b?.subs)) out.push(`timesheetApprovals/${id}: subcollection docs differ ${stable(a?.subs)} -> ${stable(b?.subs)}`);
    }
    return out;
  }

  if (args.save) {
    if (!args.apply) guard.fail("--save writes a local file; add --apply.");
    if (fs.existsSync(FILE)) guard.fail(`${path.basename(FILE)} already exists - not overwritten.`);
    const snap = await capture();
    fs.writeFileSync(FILE, JSON.stringify({ savedAt: new Date().toISOString(), project: DEV, companyId: COMPANY_ID, ...snap }, null, 1));
    const c = snap.company;
    console.log(`Saved ${path.basename(FILE)}: company (overtimeEnabled=${c.overtimeEnabled}, daily=${c.dailyOvertimeThreshold}, weekly=${c.weeklyOvertimeThreshold}, autoBreak=${c.exportSettings?.automaticBreakMinutes}/${c.exportSettings?.minimumShiftHours}h), ${Object.keys(snap.sites).length} sites (${Object.values(snap.sites).map((s) => `${s.name}=${s.active ? "active" : "inactive"}`).join(", ")}), ${Object.keys(snap.users).length} owner/admin users, ${Object.keys(snap.approvals).length} approvals (${Object.keys(snap.approvals).join(", ")}).`);
    return;
  }
  if (!fs.existsSync(FILE)) guard.fail(`${path.basename(FILE)} not found - run --save first.`);
  const saved = JSON.parse(fs.readFileSync(FILE, "utf8"));
  if (saved.project !== DEV || saved.companyId !== COMPANY_ID) guard.fail("Snapshot is for another project/company.");

  if (args.restore) {
    if (!args.apply) {
      console.log("Dry run - would restore:");
      diff(saved, await capture()).forEach((d) => console.log("  " + d));
      return;
    }
    await company.set(dec(saved.company));
    for (const [id, data] of Object.entries(saved.sites)) await company.collection("jobSites").doc(id).set(dec(data));
    for (const [id, a] of Object.entries(saved.approvals)) {
      const ref = company.collection("timesheetApprovals").doc(id);
      if (a.data) await ref.set(dec(a.data));
      for (const col of await ref.listCollections()) {
        const keep = new Set(a.subs[col.id] ?? []);
        for (const d of (await col.get()).docs) if (!keep.has(d.id)) await d.ref.delete();
      }
    }
    console.log("Restored company doc, job sites and approvals.");
  }
  const d = diff(saved, await capture());
  console.log(d.length ? `DIFFERENCES vs ${path.basename(FILE)} (${d.length}):\n  ${d.join("\n  ")}` : `MATCHES ${path.basename(FILE)} (saved ${saved.savedAt}).`);
  if (d.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
