/* eslint-disable @typescript-eslint/no-require-imports -- plain Node CommonJS script (like scripts/backfill-shift-match-dev.js) */
// Custom card plans (docs/custom-card-plan.md, Phase B) - DEV ONLY test helper.
// Gives a dev test company a Stripe TEST-mode customer on a test clock, so a
// month or a year of billing (renewals, failed retries, period end) can be
// played forward in minutes. Nothing here ships: routes and functions never
// know about test clocks.
//
// Refuses to run unless FIREBASE_ADMIN_PROJECT_ID is orbitworks-dev-ew and
// STRIPE_SECRET_KEY is an sk_test_ key, and only touches companies marked
// customCardPlanFixture: true (setup --mark-fixture adds the mark; it refuses
// ShipMate and Crescent Krewe by name).
//
// Needs `npm run build` in functions/ first (set-price / cancel-unpaid run
// the same compiled code as the deployed functions), dev Admin credentials in
// .env.local and the TEST Stripe key in .env.development.local.
//
// Usage (from orbitworks-web/):
//   node scripts/dev-test-clock-customer.js setup --company <id> [--mark-fixture]
//        [--price 1250] [--interval month|year] [--product pro|core] [--cap 325] [--total 325]
//      New test clock (frozen at now) + customer on it; writes the company's
//      stripeCustomerId and customPlan (billing "card"). Then use Billing >
//      "Add card to start" on localhost.
//   node scripts/dev-test-clock-customer.js advance --company <id> (--days N | --to 2027-01-09T12:00:00Z)
//   node scripts/dev-test-clock-customer.js status --company <id>
//   node scripts/dev-test-clock-customer.js set-price --company <id> --price 1500 [--interval year]
//      Plays Emilio's console edit: writes customPlan.monthlyPrice / interval,
//      then runs the onCustomPlanPriceChange code (functions/lib/
//      customPlanPriceCore.js) - functions aren't deployed while testing.
//   node scripts/dev-test-clock-customer.js cancel-unpaid --company <id> [--days-from-now 15]
//      Runs the cancelLongUnpaid code (functions/lib/unpaidCancelCore.js)
//      for this company with "now" moved forward.

const fs = require("fs");
const path = require("path");

const DEV_PROJECT = "orbitworks-dev-ew";
const ROOT = path.join(__dirname, "..");

function loadEnv(file) {
  const envPath = path.join(ROOT, file);
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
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
const flag = (name) => process.argv.includes(name);

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

async function main() {
  // Dev values first: .env.development.local holds the TEST Stripe key.
  loadEnv(".env.development.local");
  loadEnv(".env.local");
  if (process.env.FIREBASE_ADMIN_PROJECT_ID !== DEV_PROJECT) {
    fail(`Refusing: FIREBASE_ADMIN_PROJECT_ID is "${process.env.FIREBASE_ADMIN_PROJECT_ID}", only ${DEV_PROJECT}.`);
  }
  const key = process.env.STRIPE_SECRET_KEY || "";
  if (!key.startsWith("sk_test_")) fail("Refusing: STRIPE_SECRET_KEY is not a Stripe TEST key.");

  const cmd = process.argv[2];
  const companyId = arg("--company");
  if (!cmd || !companyId) fail("Usage: setup|advance|status|set-price|cancel-unpaid --company <id> (see the header).");

  const admin = require(path.join(ROOT, "functions", "node_modules", "firebase-admin"));
  admin.initializeApp({
    projectId: DEV_PROJECT,
    credential: admin.credential.cert({
      projectId: DEV_PROJECT,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: (process.env.FIREBASE_ADMIN_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
    }),
  });
  const db = admin.firestore();
  const Stripe = require(path.join(ROOT, "functions", "node_modules", "stripe"));
  const stripe = new Stripe(key, { apiVersion: "2024-06-20" });

  const ref = db.collection("companies").doc(companyId);
  const snap = await ref.get();
  if (!snap.exists) fail("No such company.");
  const company = snap.data();
  if (/shipmate|crescent/i.test(String(company.name || ""))) fail(`Refusing: "${company.name}" is real dev data.`);
  if (company.customCardPlanFixture !== true && !(cmd === "setup" && flag("--mark-fixture"))) {
    fail("Refusing: company is not marked customCardPlanFixture (run setup with --mark-fixture on a test company).");
  }

  async function clockOf() {
    if (!company.stripeCustomerId) fail("Company has no stripeCustomerId - run setup first.");
    const customer = await stripe.customers.retrieve(company.stripeCustomerId);
    const clockId = typeof customer.test_clock === "string" ? customer.test_clock : customer.test_clock?.id;
    if (!clockId) fail("This customer is not on a test clock - run setup.");
    return stripe.testHelpers.testClocks.retrieve(clockId);
  }

  if (cmd === "setup") {
    const price = Number(arg("--price") || 1250);
    const interval = arg("--interval") === "year" ? "year" : "month";
    const product = arg("--product") === "core" ? "core" : "pro";
    const cap = Number(arg("--cap") || 325);
    const total = arg("--total") ? Number(arg("--total")) : cap;
    if (company.stripeSubscriptionId) {
      const s = await stripe.subscriptions.retrieve(company.stripeSubscriptionId).catch(() => null);
      if (s && !["canceled", "incomplete_expired"].includes(s.status)) fail(`Company has a live subscription (${s.status}) - end it first.`);
    }
    const clock = await stripe.testHelpers.testClocks.create({
      frozen_time: Math.floor(Date.now() / 1000),
      name: `dev custom card plan ${companyId}`.slice(0, 300),
    });
    const customer = await stripe.customers.create({
      name: `${company.name || companyId} (test clock)`,
      test_clock: clock.id,
      metadata: { companyId, devTestClock: "true" },
    });
    await ref.update({
      customCardPlanFixture: true,
      stripeCustomerId: customer.id,
      stripeSubscriptionId: admin.firestore.FieldValue.delete(),
      customPlan: { billing: "card", monthlyPrice: price, interval, product, employeeCap: cap, totalEmployeeCap: total },
    });
    console.log(JSON.stringify({ clock: clock.id, frozenTime: new Date(clock.frozen_time * 1000).toISOString(), customer: customer.id, customPlan: { price, interval, product, cap, total } }));
    return;
  }

  if (cmd === "advance") {
    const clock = await clockOf();
    const to = arg("--to")
      ? Math.floor(Date.parse(arg("--to")) / 1000)
      : clock.frozen_time + Math.round(Number(arg("--days")) * 86400);
    if (!Number.isFinite(to) || to <= clock.frozen_time) fail("Bad --days / --to (must move forward).");
    await stripe.testHelpers.testClocks.advance(clock.id, { frozen_time: to });
    for (let i = 0; i < 120; i++) {
      const c = await stripe.testHelpers.testClocks.retrieve(clock.id);
      if (c.status === "ready") {
        console.log(JSON.stringify({ clock: c.id, frozenTime: new Date(c.frozen_time * 1000).toISOString(), status: c.status }));
        return;
      }
      if (c.status === "internal_failure") fail("Test clock failed.");
      await new Promise((r) => setTimeout(r, 2000));
    }
    fail("Test clock still advancing after 4 minutes.");
  }

  if (cmd === "status") {
    const clock = await clockOf();
    const out = { clockTime: new Date(clock.frozen_time * 1000).toISOString(), clockStatus: clock.status };
    if (company.stripeSubscriptionId) {
      const s = await stripe.subscriptions.retrieve(company.stripeSubscriptionId);
      const item = s.items.data[0];
      out.subscription = {
        id: s.id,
        status: s.status,
        price: item?.price?.id,
        amount: item?.price?.unit_amount,
        interval: item?.price?.recurring?.interval,
        periodEnd: s.current_period_end ? new Date(s.current_period_end * 1000).toISOString() : null,
        cancelAtPeriodEnd: s.cancel_at_period_end,
        schedule: typeof s.schedule === "string" ? s.schedule : s.schedule?.id ?? null,
      };
      const inv = await stripe.invoices.list({ subscription: s.id, limit: 10 });
      out.invoices = inv.data.map((i) => ({
        id: i.id,
        status: i.status,
        amountDue: i.amount_due,
        amountPaid: i.amount_paid,
        created: new Date(i.created * 1000).toISOString(),
        attempts: i.attempt_count,
        reason: i.billing_reason,
      }));
    }
    const fresh = (await ref.get()).data();
    const ts = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : v ?? null);
    out.company = {
      planTier: fresh.planTier,
      employeeCap: fresh.employeeCap,
      totalEmployeeCap: fresh.totalEmployeeCap ?? null,
      subscriptionStatus: fresh.subscriptionStatus,
      stripeSubscriptionId: fresh.stripeSubscriptionId ?? null,
      customPlan: fresh.customPlan,
      currentPeriodEnd: ts(fresh.currentPeriodEnd),
      nextChargeAt: ts(fresh.nextChargeAt),
      nextChargeAmount: fresh.nextChargeAmount ?? null,
      unpaidSince: ts(fresh.unpaidSince),
      cancelAtPeriodEnd: fresh.cancelAtPeriodEnd ?? null,
      cancelAt: ts(fresh.cancelAt),
      pendingCancel: fresh.pendingCancel ?? null,
      activeEmployeeCount: fresh.activeEmployeeCount,
    };
    console.log(JSON.stringify(out, null, 1));
    return;
  }

  if (cmd === "set-price") {
    const price = Number(arg("--price"));
    if (!(price > 0)) fail("Missing --price <dollars>.");
    const patch = { "customPlan.monthlyPrice": price };
    if (arg("--interval")) patch["customPlan.interval"] = arg("--interval") === "year" ? "year" : "month";
    await ref.update(patch);
    const { applyCustomPlanPriceChange } = require(path.join(ROOT, "functions", "lib", "customPlanPriceCore.js"));
    const after = (await ref.get()).data();
    const result = await applyCustomPlanPriceChange({ db, stripe, companyId, company: after, eventId: `dev-${companyId}-${Date.now()}` });
    console.log(JSON.stringify(result));
    return;
  }

  if (cmd === "cancel-unpaid") {
    const days = Number(arg("--days-from-now") || 15);
    const { cancelLongUnpaidRun } = require(path.join(ROOT, "functions", "lib", "unpaidCancelCore.js"));
    const result = await cancelLongUnpaidRun({ db, stripe, nowMs: Date.now() + days * 86400000, onlyCompanyId: companyId });
    console.log(JSON.stringify(result));
    return;
  }

  fail(`Unknown command "${cmd}".`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
