// Creates the Dec 2026 Stripe prices (core2_dec26_tier1-5, pro_dec26_tier1-5)
// and archives the old prices listed in the env file. Safe to rerun: a tier
// that already has an active price with the same tierKey and amount is reused,
// and an old price that is already archived is skipped.
//
// Usage (from orbitworks-web):
//   node scripts/setup-stripe-prices.js <env-file> [--dry-run] [--live] [--no-archive]
//
//   <env-file>    file holding STRIPE_SECRET_KEY and the current
//                 NEXT_PUBLIC_STRIPE_PRICE_* vars, e.g. .env.local
//   --dry-run     print what would be created/archived; no Stripe calls
//   --live        required when the key is a LIVE key (sk_live_/rk_live_);
//                 refused with a test key so a mix-up can't go unnoticed
//   --no-archive  create/reuse the new prices only
//
// Archiving (active=false) never touches existing subscriptions: they keep
// renewing on their current price. Nothing here edits or deletes a price -
// Stripe prices are immutable.
//
// tier1-5 (legacy Core, incl. tier2) and the 2026 core2_tier* / pro_tier*
// keys stay in lib/stripe/tiers.ts as hidden tiers, so the webhook still
// recognises those subscriptions after their prices are archived here.

const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const positional = args.filter((a) => !a.startsWith("--"));
const KNOWN = new Set(["--dry-run", "--live", "--no-archive"]);
for (const f of flags) {
  if (!KNOWN.has(f)) fail(`Unknown flag ${f}`);
}
if (positional.length !== 1) {
  fail("Usage: node scripts/setup-stripe-prices.js <env-file> [--dry-run] [--live] [--no-archive]");
}
const DRY_RUN = flags.has("--dry-run");
const LIVE = flags.has("--live");
const ARCHIVE = !flags.has("--no-archive");

function fail(msg) {
  console.error("Error: " + msg);
  process.exit(1);
}

function readEnvFile(file) {
  const envPath = path.resolve(process.cwd(), file);
  if (!fs.existsSync(envPath)) fail(`Env file not found: ${envPath}`);
  const vars = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    vars[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim().replace(/^"(.*)"$/, "$1");
  }
  return { envPath, vars };
}

const { envPath, vars } = readEnvFile(positional[0]);
const key = vars.STRIPE_SECRET_KEY;
if (!key) fail(`STRIPE_SECRET_KEY is not set in ${envPath}`);
const keyIsLive = /^(sk|rk)_live_/.test(key);
const keyIsTest = /^(sk|rk)_test_/.test(key);
if (!keyIsLive && !keyIsTest) fail("STRIPE_SECRET_KEY is neither a test nor a live key");
if (keyIsLive && !LIVE) fail("This is a LIVE Stripe key. Rerun with --live if you really mean live mode.");
if (keyIsTest && LIVE) fail("--live was given but this is a TEST Stripe key. Check the env file.");
const MODE = keyIsLive ? "LIVE" : "TEST";

const PRODUCT_MARKER = "orbitworks_subscription_v1";

// Dec 2026 pricing (Core $3.30 / Pro $5.30 per active employee, table
// amounts used exactly). Caps unchanged from the 2026 tiers.
const TIERS = [
  { key: "core2_dec26_tier1", product: "Core", amount: 4999, employeeCap: 15, totalCap: 20 },
  { key: "core2_dec26_tier2", product: "Core", amount: 8199, employeeCap: 25, totalCap: 30 },
  { key: "core2_dec26_tier3", product: "Core", amount: 16499, employeeCap: 50, totalCap: 60 },
  { key: "core2_dec26_tier4", product: "Core", amount: 24699, employeeCap: 75, totalCap: 85 },
  { key: "core2_dec26_tier5", product: "Core", amount: 32999, employeeCap: 100, totalCap: 115 },
  { key: "pro_dec26_tier1", product: "Pro", amount: 7999, employeeCap: 15, totalCap: 20 },
  { key: "pro_dec26_tier2", product: "Pro", amount: 13199, employeeCap: 25, totalCap: 30 },
  { key: "pro_dec26_tier3", product: "Pro", amount: 26499, employeeCap: 50, totalCap: 60 },
  { key: "pro_dec26_tier4", product: "Pro", amount: 39699, employeeCap: 75, totalCap: 85 },
  { key: "pro_dec26_tier5", product: "Pro", amount: 52999, employeeCap: 100, totalCap: 115 },
];
const envName = (tierKey) => `NEXT_PUBLIC_STRIPE_PRICE_${tierKey.toUpperCase()}`;
const NEW_ENV_NAMES = new Set(TIERS.map((t) => envName(t.key)));
const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
const nickname = (t) => `${t.product}: ${t.employeeCap} active / ${t.totalCap} total employees (Dec 2026)`;

// The old prices = every other NEXT_PUBLIC_STRIPE_PRICE_* value in the env
// file (TIER1-5, CORE2_TIER1-5, PRO_TIER1-5), deduplicated.
const oldPrices = [];
for (const [name, value] of Object.entries(vars)) {
  if (!name.startsWith("NEXT_PUBLIC_STRIPE_PRICE_") || NEW_ENV_NAMES.has(name)) continue;
  if (!value) continue;
  if (!oldPrices.some((p) => p.id === value)) oldPrices.push({ name, id: value });
}

async function main() {
  console.log(`Mode: ${MODE}${DRY_RUN ? " (dry run - no Stripe calls)" : ""}`);
  console.log(`Env file: ${envPath}\n`);

  if (DRY_RUN) {
    console.log("Would create (or reuse an active price with the same tierKey + amount):");
    for (const t of TIERS) console.log(`  ${t.key.padEnd(18)} ${dollars(t.amount).padStart(8)}/mo  ${nickname(t)}`);
    console.log(ARCHIVE ? "\nWould archive (active=false):" : "\nArchiving skipped (--no-archive).");
    if (ARCHIVE) for (const p of oldPrices) console.log(`  ${p.id}  (${p.name})`);
    return;
  }

  const Stripe = require("stripe");
  const stripe = new Stripe(key, { apiVersion: "2024-06-20" });

  const found = await stripe.products.search({ query: `metadata['marker']:'${PRODUCT_MARKER}'` });
  let product = found.data[0];
  if (product) {
    console.log("Using product:", product.id);
  } else {
    product = await stripe.products.create({ name: "Orbitsworks Subscription", metadata: { marker: PRODUCT_MARKER } });
    console.log("Created product:", product.id);
  }

  const active = await stripe.prices.list({ product: product.id, active: true, limit: 100 });
  const results = [];
  for (const t of TIERS) {
    const existing = active.data.find(
      (p) => p.metadata?.tierKey === t.key && p.unit_amount === t.amount && p.recurring?.interval === "month"
    );
    if (existing) {
      console.log(`Reusing ${t.key}: ${existing.id} (${dollars(t.amount)}/mo)`);
      results.push({ ...t, priceId: existing.id });
      continue;
    }
    const price = await stripe.prices.create({
      product: product.id,
      unit_amount: t.amount,
      currency: "usd",
      recurring: { interval: "month" },
      nickname: nickname(t),
      metadata: {
        tierKey: t.key,
        employeeCap: String(t.employeeCap),
        totalCap: String(t.totalCap),
        pricingVersion: "dec26",
      },
    });
    console.log(`Created ${t.key}: ${price.id} (${dollars(t.amount)}/mo)`);
    results.push({ ...t, priceId: price.id });
  }

  if (ARCHIVE) {
    const newIds = new Set(results.map((r) => r.priceId));
    console.log("\nArchiving old prices:");
    for (const p of oldPrices) {
      if (newIds.has(p.id)) continue;
      try {
        const cur = await stripe.prices.retrieve(p.id);
        if (!cur.active) {
          console.log(`  already archived ${p.id} (${p.name})`);
          continue;
        }
        await stripe.prices.update(p.id, { active: false });
        console.log(`  archived ${p.id} (${p.name}, ${dollars(cur.unit_amount)})`);
      } catch (err) {
        // A price from the other Stripe account/mode isn't found here -
        // report it and keep going rather than stopping half way.
        console.log(`  could not archive ${p.id} (${p.name}): ${err.message}`);
      }
    }
  }

  console.log(`\n--- ${MODE} env vars (.env files: NAME=value) ---\n`);
  for (const r of results) console.log(`${envName(r.key)}=${r.priceId}`);

  console.log(`\n--- ${MODE} apphosting yaml entries ---\n`);
  for (const r of results) {
    console.log(`  - variable: ${envName(r.key)}\n    value: "${r.priceId}"\n    availability:\n      - BUILD\n      - RUNTIME`);
  }
}

main().catch((err) => fail(err.message));
