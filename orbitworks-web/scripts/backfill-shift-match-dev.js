/* eslint-disable @typescript-eslint/no-require-imports -- plain Node CommonJS script (like scripts/migrate-owner-role.js) */
// Scheduling V1 Step 6 - ONE-OFF backfill, DEV ONLY (orbitworks-dev-ew).
// Matches one company's PENDING clock-ins (made before the Step 6 functions
// were deployed) to their shifts, with exactly the deployed code
// (functions/lib/shiftJobMatch.js rematchClockIn): approved sessions are
// skipped and nothing is written when nothing changes. Run by hand; not a
// deployed function. NEVER run against prod - it refuses any project other
// than orbitworks-dev-ew.
//
// Needs: `npm run build` in functions/ first (uses functions/lib), and the
// dev Admin credentials in .env.local (FIREBASE_ADMIN_*).
//
// Usage (from orbitworks-web/):
//   node scripts/backfill-shift-match-dev.js --company <companyId> --from 2026-11-23            (dry run)
//   node scripts/backfill-shift-match-dev.js --company <companyId> --from 2026-11-23 --apply    (writes)
// --from: first day (YYYY-MM-DD, by the clock-in's raw timestamp, UTC midnight); default 14 days ago.

const fs = require("fs");
const path = require("path");

const DEV_PROJECT = "orbitworks-dev-ew";

function loadEnvLocal() {
  const envPath = path.join(__dirname, "..", ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const key = t.slice(0, eq).trim();
    let value = t.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!(key in process.env)) process.env[key] = value;
  }
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  loadEnvLocal();
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
  if (projectId !== DEV_PROJECT) {
    console.error(`Refusing to run: FIREBASE_ADMIN_PROJECT_ID is "${projectId}", this script only runs on ${DEV_PROJECT}.`);
    process.exit(1);
  }
  const companyId = arg("--company");
  if (!companyId) {
    console.error("Missing --company <companyId>.");
    process.exit(1);
  }
  const fromArg = arg("--from");
  const fromMs = fromArg ? Date.parse(`${fromArg}T00:00:00Z`) : Date.now() - 14 * 86_400_000;
  if (!Number.isFinite(fromMs)) {
    console.error("Bad --from (use YYYY-MM-DD).");
    process.exit(1);
  }
  const apply = process.argv.includes("--apply");

  // The functions code's own firebase-admin, initialized with the dev
  // credentials; shared.ts's bare initializeApp() then reuses this app.
  const admin = require(path.join(__dirname, "..", "functions", "node_modules", "firebase-admin"));
  admin.initializeApp({
    projectId,
    credential: admin.credential.cert({
      projectId,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: (process.env.FIREBASE_ADMIN_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
    }),
  });
  const realInit = admin.initializeApp;
  admin.initializeApp = () => admin.app();
  const sjm = require(path.join(__dirname, "..", "functions", "lib", "shiftJobMatch.js"));
  const { db } = require(path.join(__dirname, "..", "functions", "lib", "shared.js"));
  admin.initializeApp = realInit;
  const { zonedDayKey, shiftAddDays } = require(path.join(__dirname, "..", "functions", "lib", "shiftTimeModel.js"));

  const companySnap = await db.collection("companies").doc(companyId).get();
  if (!companySnap.exists) {
    console.error(`Company ${companyId} not found on ${projectId}.`);
    process.exit(1);
  }
  const timeZone = await sjm.companyTimeZone(companyId);
  const snap = await db
    .collection("companies")
    .doc(companyId)
    .collection("clockEvents")
    .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(fromMs))
    .get();
  const ins = snap.docs.filter((d) => d.data().type === "in");
  console.log(`${projectId} / ${companySnap.data().name ?? companyId}: ${ins.length} clock-ins since ${new Date(fromMs).toISOString().slice(0, 10)} (${apply ? "APPLY" : "dry run"})`);

  const counts = { updated: 0, wouldUpdate: 0, unchanged: 0, approved: 0, skipped: 0, failed: 0 };
  for (const d of ins) {
    const approval = (await db.collection("companies").doc(companyId).collection("timesheetApprovals").doc(d.id).get()).data();
    if (approval && approval.status === "approved") {
      counts.approved++;
      continue;
    }
    if (!apply) {
      // Same pick as rematchClockIn, without writing.
      const data = d.data();
      const ts = data.adjustedTimestamp ?? data.timestamp;
      const day = zonedDayKey(ts.toMillis(), timeZone);
      const shifts = await sjm.employeeShiftsQuery(companyId, data.employeeId, shiftAddDays(day, -1), shiftAddDays(day, 1)).get();
      const next = sjm.pickShift(
        { employeeId: data.employeeId, siteId: data.siteId || null, ms: ts.toMillis() },
        shifts.docs.map((s) => ({ id: s.id, data: s.data() })),
        timeZone
      );
      const same = (data.shiftId ?? null) === next.shiftId && (data.scheduledJobId ?? null) === next.scheduledJobId;
      if (same) counts.unchanged++;
      else {
        counts.wouldUpdate++;
        console.log(`  would set ${d.id} (${data.employeeName ?? data.employeeId}, ${ts.toDate().toISOString()}): shiftId=${next.shiftId} scheduledJobId=${next.scheduledJobId}`);
      }
      continue;
    }
    const r = await sjm.rematchClockInSafe(companyId, d.id, { timeZone });
    counts[r] = (counts[r] ?? 0) + 1;
    if (r === "updated") {
      const after = (await d.ref.get()).data();
      console.log(`  set ${d.id} (${after.employeeName ?? after.employeeId}): shiftId=${after.shiftId} scheduledJobId=${after.scheduledJobId}`);
    }
  }
  console.log(JSON.stringify(counts));
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
