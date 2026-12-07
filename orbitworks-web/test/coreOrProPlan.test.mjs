// isCoreOrProPlan (lib/stripe/tiers.ts) - gates the Employee App invite
// buttons on the Employees page (Phase 3B). Must match the server rule.
// Run via: node --test test/coreOrProPlan.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

// tiers.ts reads the Stripe price ids at load; dummy values are enough here.
for (const t of ["TIER1", "TIER2", "TIER3", "TIER4", "TIER5"]) {
  for (const p of ["", "CORE2_", "PRO_", "CORE2_DEC26_", "PRO_DEC26_"]) process.env[`NEXT_PUBLIC_STRIPE_PRICE_${p}${t}`] ??= `price_test_${p}${t}`;
}
process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_TIER ??= "price_test_PRO";
const { isCoreOrProPlan, isProPlan, getTiersByProduct, getTierByKey, getTierByPriceId, PRO_PLAN_ENABLED, isCustomPlanCompany } =
  await import("../lib/stripe/tiers.ts");

test("Core and Pro tiers can send invites", () => {
  for (const key of ["tier1", "tier5", "core2_tier1", "core2_tier5", "pro_tier1", "pro_tier5", "core2_dec26_tier1", "core2_dec26_tier5", "pro_dec26_tier1", "pro_dec26_tier5"]) assert.equal(isCoreOrProPlan(key), true, key);
});

test("free, custom, unknown and missing plans cannot", () => {
  for (const key of ["free", "custom", "bogus", "", undefined, null]) assert.equal(isCoreOrProPlan(key), false, String(key));
});

// Dec 2026 repricing: only the dec26 tiers are offered; every older tier is
// hidden but still resolvable (by key and by Stripe price id) so existing
// subscriptions keep syncing through the webhook.
test("Plans page offers only the Dec 2026 tiers, at the new prices", () => {
  const core = getTiersByProduct("core").map((t) => [t.key, t.priceLabel, t.label]);
  assert.deepEqual(core, [
    ["core2_dec26_tier1", "$49.99/mo", "Up to 15 active / 20 total employees"],
    ["core2_dec26_tier2", "$81.99/mo", "Up to 25 active / 30 total employees"],
    ["core2_dec26_tier3", "$164.99/mo", "Up to 50 active / 60 total employees"],
    ["core2_dec26_tier4", "$246.99/mo", "Up to 75 active / 85 total employees"],
    ["core2_dec26_tier5", "$329.99/mo", "Up to 100 active / 115 total employees"],
  ]);
  const pro = getTiersByProduct("pro").map((t) => [t.key, t.priceLabel]);
  assert.deepEqual(pro, [
    ["pro_dec26_tier1", "$79.99/mo"],
    ["pro_dec26_tier2", "$131.99/mo"],
    ["pro_dec26_tier3", "$264.99/mo"],
    ["pro_dec26_tier4", "$396.99/mo"],
    ["pro_dec26_tier5", "$529.99/mo"],
  ]);
  assert.equal(PRO_PLAN_ENABLED, true);
});

test("legacy tiers stay resolvable with unchanged caps, shown only to their own subscriber", () => {
  const t2 = getTierByKey("tier2");
  assert.equal(t2.hidden, true);
  assert.equal(t2.priceLabel, "$49/mo");
  assert.equal(t2.employeeCap, 25);
  assert.equal(t2.totalCap, null);
  assert.equal(getTierByPriceId("price_test_TIER2")?.key, "tier2");
  for (const key of ["core2_tier1", "core2_tier5", "pro_tier1", "pro_tier2", "pro_tier5"]) {
    assert.equal(getTierByKey(key)?.hidden, true, key);
  }
  assert.equal(getTierByPriceId("price_test_PRO_TIER2")?.key, "pro_tier2");
  assert.equal(getTierByKey("pro_tier2").employeeCap, 25);
  assert.equal(getTierByKey("pro_tier2").totalCap, 30);
  // A legacy subscriber sees their own (hidden) tier as "Current plan", nothing else hidden.
  assert.deepEqual(getTiersByProduct("pro", "pro_tier2").map((t) => t.key), [
    "pro_tier2", "pro_dec26_tier1", "pro_dec26_tier2", "pro_dec26_tier3", "pro_dec26_tier4", "pro_dec26_tier5",
  ]);
});

test("dec26 keys keep the prefixes Functions/rules/app rely on", () => {
  for (let i = 1; i <= 5; i++) {
    assert.equal(isProPlan(`pro_dec26_tier${i}`), true);
    assert.equal(isProPlan(`core2_dec26_tier${i}`), false);
    assert.ok(`pro_dec26_tier${i}`.startsWith("pro_"));
    assert.ok(`core2_dec26_tier${i}`.startsWith("core2_"));
  }
});

// Custom plans (paid planTier, no Stripe subscription - e.g. Crescent Krewe on
// pro_tier5 with hand-set 325/325 caps): Billing hides plan buttons + cancel
// and create-subscription refuses, so the webhook can never overwrite caps.
test("custom plan = paid planTier with no Stripe subscription", () => {
  assert.equal(isCustomPlanCompany({ planTier: "pro_tier5", stripeSubscriptionId: null }), true);
  assert.equal(isCustomPlanCompany({ planTier: "pro_tier5" }), true);
  assert.equal(isCustomPlanCompany({ planTier: "custom" }), true);
  assert.equal(isCustomPlanCompany({ planTier: "core2_dec26_tier2", stripeSubscriptionId: "" }), true);
  // Stripe-billed companies (legacy tier2, ShipMate pro_tier2, new tiers) are not custom.
  assert.equal(isCustomPlanCompany({ planTier: "tier2", stripeSubscriptionId: "sub_123" }), false);
  assert.equal(isCustomPlanCompany({ planTier: "pro_tier2", stripeSubscriptionId: "sub_456" }), false);
  assert.equal(isCustomPlanCompany({ planTier: "pro_dec26_tier1", stripeSubscriptionId: "sub_789" }), false);
  // Free (with or without a leftover subscription id) and missing data are not custom.
  assert.equal(isCustomPlanCompany({ planTier: "free" }), false);
  assert.equal(isCustomPlanCompany({ planTier: "free", stripeSubscriptionId: "sub_old" }), false);
  for (const c of [null, undefined, {}, { planTier: "" }]) assert.equal(isCustomPlanCompany(c), false);
});

test("Billing UI and create-subscription gate on the custom-plan check", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (f) => readFile(new URL("../" + f, import.meta.url), "utf8");
  const plans = await read("components/dashboard/billing/PlansList.tsx");
  assert.match(plans, /\{!isCustomPlan && \(\s*<button/, "Choose plan buttons hidden for custom plans");
  const card = await read("components/dashboard/billing/CurrentPlanCard.tsx");
  assert.match(card, /!isFreePlan && !isPastDue && !isCustomPlan/, "cancel link hidden for custom plans");
  assert.match(card, /Custom plan - contact/);
  assert.match(card, /mailto:info@orbitsworks\.com/);
  const route = await read("app/api/stripe/create-subscription/route.ts");
  assert.match(route, /if \(isCustomPlanCompany\(company\)\)/, "server refuses custom plans");
});
