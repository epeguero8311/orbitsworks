export type PlanProduct = "core" | "pro";

export interface PriceTier {
  key: string;
  product: PlanProduct;
  label: string;
  employeeCap: number;
  // Total employee *records* (active + inactive) the company may have at
  // once - a separate, looser limit than employeeCap (active only). null
  // means no total limit, which is what every grandfathered tier below
  // keeps (hidden: true) so existing subscribers are never newly
  // constrained by a dimension their plan never had.
  totalCap: number | null;
  priceId: string;
  priceLabel: string;
  // True for a tier that must stay resolvable (existing subscribers'
  // planTier still points at it, Stripe subscriptions still reference its
  // priceId) but must never be offered again - getTiersByProduct leaves it
  // out of the selectable list, getTierByKey/getTierByPriceId still find it.
  hidden?: boolean;
}

function requirePriceId(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `Missing required env var ${name}. Set it in .env.local for local dev and in apphosting.yaml for production.`
    );
  }
  return value;
}

// Original Core tiers. Keys, env vars, and prices here must never change -
// existing subscribers have these exact keys stored as `planTier` in
// Firestore and Stripe subscriptions still reference these priceIds. Frozen
// as of the 2026 Core/Pro repricing (see CORE_TIERS_V2 below): hidden from
// the Plans page so no one can newly pick them, but still fully resolvable
// so current subscribers keep their original price and (uncapped) total
// forever, unless they actively switch plans.
const CORE_TIERS: PriceTier[] = [
  {
    key: "tier1",
    product: "core",
    label: "Up to 15 employees",
    employeeCap: 15,
    totalCap: null,
    hidden: true,
    priceId: requirePriceId(
      "NEXT_PUBLIC_STRIPE_PRICE_TIER1",
      process.env.NEXT_PUBLIC_STRIPE_PRICE_TIER1
    ),
    priceLabel: "$29/mo",
  },
  {
    key: "tier2",
    product: "core",
    label: "Up to 25 employees",
    employeeCap: 25,
    totalCap: null,
    hidden: true,
    priceId: requirePriceId(
      "NEXT_PUBLIC_STRIPE_PRICE_TIER2",
      process.env.NEXT_PUBLIC_STRIPE_PRICE_TIER2
    ),
    priceLabel: "$49/mo",
  },
  {
    key: "tier3",
    product: "core",
    label: "Up to 50 employees",
    employeeCap: 50,
    totalCap: null,
    hidden: true,
    priceId: requirePriceId(
      "NEXT_PUBLIC_STRIPE_PRICE_TIER3",
      process.env.NEXT_PUBLIC_STRIPE_PRICE_TIER3
    ),
    priceLabel: "$79/mo",
  },
  {
    key: "tier4",
    product: "core",
    label: "Up to 75 employees",
    employeeCap: 75,
    totalCap: null,
    hidden: true,
    priceId: requirePriceId(
      "NEXT_PUBLIC_STRIPE_PRICE_TIER4",
      process.env.NEXT_PUBLIC_STRIPE_PRICE_TIER4
    ),
    priceLabel: "$99/mo",
  },
  {
    key: "tier5",
    product: "core",
    label: "Up to 100 employees",
    employeeCap: 100,
    totalCap: null,
    hidden: true,
    priceId: requirePriceId(
      "NEXT_PUBLIC_STRIPE_PRICE_TIER5",
      process.env.NEXT_PUBLIC_STRIPE_PRICE_TIER5
    ),
    priceLabel: "$129/mo",
  },
];

function optionalTierV2(params: {
  key: string;
  product: PlanProduct;
  employeeCap: number;
  totalCap: number;
  priceId: string | undefined;
  priceLabel: string;
  hidden?: boolean;
}): PriceTier | null {
  if (!params.priceId) return null;
  return {
    key: params.key,
    product: params.product,
    label: `Up to ${params.employeeCap} active / ${params.totalCap} total employees`,
    employeeCap: params.employeeCap,
    totalCap: params.totalCap,
    priceId: params.priceId,
    priceLabel: params.priceLabel,
    ...(params.hidden ? { hidden: true } : {}),
  };
}

// 2026 Core repricing. New keys/new Stripe prices so CORE_TIERS above (and
// its existing subscribers' price/cap) never changes. Each tier only
// appears once its Stripe Price ID env var is set, same reasoning as
// PRO_TIERS below - lets this module deploy before that env var exists
// without crashing every page that imports it.
//
// Hidden since the Dec 2026 repricing (CORE_TIERS_DEC26): kept resolvable
// for anyone still subscribed on these prices (none on prod as of
// 2026-12-06), never offered again.
const CORE_TIERS_V2: PriceTier[] = [
  optionalTierV2({
    key: "core2_tier1",
    hidden: true,
    product: "core",
    employeeCap: 15,
    totalCap: 20,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_TIER1,
    priceLabel: "$49/mo",
  }),
  optionalTierV2({
    key: "core2_tier2",
    hidden: true,
    product: "core",
    employeeCap: 25,
    totalCap: 30,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_TIER2,
    priceLabel: "$79/mo",
  }),
  optionalTierV2({
    key: "core2_tier3",
    hidden: true,
    product: "core",
    employeeCap: 50,
    totalCap: 60,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_TIER3,
    priceLabel: "$129/mo",
  }),
  optionalTierV2({
    key: "core2_tier4",
    hidden: true,
    product: "core",
    employeeCap: 75,
    totalCap: 85,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_TIER4,
    priceLabel: "$159/mo",
  }),
  optionalTierV2({
    key: "core2_tier5",
    hidden: true,
    product: "core",
    employeeCap: 100,
    totalCap: 115,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_TIER5,
    priceLabel: "$199/mo",
  }),
].filter((t): t is PriceTier => t !== null);

// 2026 Pro tiers. Hidden since the Dec 2026 repricing (PRO_TIERS_DEC26):
// prod companies subscribe on these (ShipMate pro_tier2), so they must stay
// resolvable by the webhook, but are never offered again. Do not repoint
// these env vars - existing subscriptions reference their price ids.
//
// Original note: Pro hadn't launched (no one has ever subscribed - see
// PRO_PLAN_ENABLED, which in production today is false because every
// NEXT_PUBLIC_STRIPE_PRICE_PRO_TIER* env var is still unset), so unlike
// Core there's no grandfathered set to preserve: these keys/env vars are
// simply repointed at new Stripe prices with the new amounts and total
// caps. Each tier only appears once its env var is set, so this module
// (bundled client-side via PlansList) doesn't crash every page that
// imports it before that's done.
//
// Lookups below use static `process.env.NEXT_PUBLIC_*` member expressions
// (not a dynamic key) on purpose: Next.js only inlines NEXT_PUBLIC_ vars
// into the client bundle when it can statically see the literal name.
const PRO_TIERS: PriceTier[] = [
  optionalTierV2({
    key: "pro_tier1",
    hidden: true,
    product: "pro",
    employeeCap: 15,
    totalCap: 20,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_TIER1,
    priceLabel: "$79/mo",
  }),
  optionalTierV2({
    key: "pro_tier2",
    hidden: true,
    product: "pro",
    employeeCap: 25,
    totalCap: 30,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_TIER2,
    priceLabel: "$119/mo",
  }),
  optionalTierV2({
    key: "pro_tier3",
    hidden: true,
    product: "pro",
    employeeCap: 50,
    totalCap: 60,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_TIER3,
    priceLabel: "$199/mo",
  }),
  optionalTierV2({
    key: "pro_tier4",
    hidden: true,
    product: "pro",
    employeeCap: 75,
    totalCap: 85,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_TIER4,
    priceLabel: "$249/mo",
  }),
  optionalTierV2({
    key: "pro_tier5",
    hidden: true,
    product: "pro",
    employeeCap: 100,
    totalCap: 115,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_TIER5,
    priceLabel: "$299/mo",
  }),
].filter((t): t is PriceTier => t !== null);

// Dec 2026 repricing (Core $3.30 / Pro $5.30 per active employee, rounded
// to .99), the only tiers offered on the Plans page. Same caps and label
// as the 2026 tiers. New keys keep the "core2_" / "pro_" prefixes on
// purpose: Cloud Functions, firestore.rules and the mobile app decide Core
// vs Pro by prefix (isCorePlan in functions/src/lib/signupShared.ts,
// planTier.startsWith("pro_") / matches('^pro_.*') elsewhere), so these
// keys need no Functions, rules or app release. Each tier only appears
// once its env var is set (scripts/setup-stripe-prices.js prints them).
const CORE_TIERS_DEC26: PriceTier[] = [
  optionalTierV2({
    key: "core2_dec26_tier1",
    product: "core",
    employeeCap: 15,
    totalCap: 20,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_DEC26_TIER1,
    priceLabel: "$49.99/mo",
  }),
  optionalTierV2({
    key: "core2_dec26_tier2",
    product: "core",
    employeeCap: 25,
    totalCap: 30,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_DEC26_TIER2,
    priceLabel: "$81.99/mo",
  }),
  optionalTierV2({
    key: "core2_dec26_tier3",
    product: "core",
    employeeCap: 50,
    totalCap: 60,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_DEC26_TIER3,
    priceLabel: "$164.99/mo",
  }),
  optionalTierV2({
    key: "core2_dec26_tier4",
    product: "core",
    employeeCap: 75,
    totalCap: 85,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_DEC26_TIER4,
    priceLabel: "$246.99/mo",
  }),
  optionalTierV2({
    key: "core2_dec26_tier5",
    product: "core",
    employeeCap: 100,
    totalCap: 115,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_CORE2_DEC26_TIER5,
    priceLabel: "$329.99/mo",
  }),
].filter((t): t is PriceTier => t !== null);

const PRO_TIERS_DEC26: PriceTier[] = [
  optionalTierV2({
    key: "pro_dec26_tier1",
    product: "pro",
    employeeCap: 15,
    totalCap: 20,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_DEC26_TIER1,
    priceLabel: "$79.99/mo",
  }),
  optionalTierV2({
    key: "pro_dec26_tier2",
    product: "pro",
    employeeCap: 25,
    totalCap: 30,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_DEC26_TIER2,
    priceLabel: "$131.99/mo",
  }),
  optionalTierV2({
    key: "pro_dec26_tier3",
    product: "pro",
    employeeCap: 50,
    totalCap: 60,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_DEC26_TIER3,
    priceLabel: "$264.99/mo",
  }),
  optionalTierV2({
    key: "pro_dec26_tier4",
    product: "pro",
    employeeCap: 75,
    totalCap: 85,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_DEC26_TIER4,
    priceLabel: "$396.99/mo",
  }),
  optionalTierV2({
    key: "pro_dec26_tier5",
    product: "pro",
    employeeCap: 100,
    totalCap: 115,
    priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_DEC26_TIER5,
    priceLabel: "$529.99/mo",
  }),
].filter((t): t is PriceTier => t !== null);

export const PRICE_TIERS: PriceTier[] = [
  ...CORE_TIERS,
  ...CORE_TIERS_V2,
  ...CORE_TIERS_DEC26,
  ...PRO_TIERS,
  ...PRO_TIERS_DEC26,
];

// Pro toggle on the Plans page: only when a Pro tier can actually be chosen
// (the older pro_tier* are all hidden now).
export const PRO_PLAN_ENABLED = PRO_TIERS_DEC26.length > 0;

export function getTierByKey(key: string): PriceTier | null {
  return PRICE_TIERS.find((t) => t.key === key) ?? null;
}

export function getTierByPriceId(priceId: string): PriceTier | null {
  return PRICE_TIERS.find((t) => t.priceId === priceId) ?? null;
}

// Selectable tiers, plus the caller's own current tier even if it's hidden
// (grandfathered) - so a legacy subscriber's Plans list still shows which
// tier they're on (PlansList's isCurrent/disabled "Current plan" button),
// without making any OTHER hidden tier newly choosable. currentPlanTier is
// optional only so existing non-billing callers don't need it.
export function getTiersByProduct(product: PlanProduct, currentPlanTier?: string): PriceTier[] {
  return PRICE_TIERS.filter(
    (t) => t.product === product && (!t.hidden || t.key === currentPlanTier)
  );
}

// Central check for gating a Pro-only feature. "free" and "custom" plans
// (and any unrecognized/missing planTier) are never Pro.
export function isProPlan(planTier: string | undefined | null): boolean {
  if (!planTier) return false;
  return getTierByKey(planTier)?.product === "pro";
}

// Core or Pro (Employee App email invites, Phase 3B). Same rule as
// isCoreOrProPlan in functions/src/lib/signupShared.ts.
export function isCoreOrProPlan(planTier: string | undefined | null): boolean {
  if (!planTier) return false;
  const product = getTierByKey(planTier)?.product;
  return product === "pro" || product === "core";
}

// Custom plan: Billing must not offer self-serve tier changes to these -
// picking a tier would start (or switch) a Stripe subscription and the
// webhook would overwrite the custom caps. Two kinds:
// - card (customPlan.billing === "card", docs/custom-card-plan.md Phase B):
//   charged monthly/yearly to a card for the price set in the console. Has a
//   Stripe subscription, so it is recognized by customPlan, not by a
//   missing subscription - even while still on Free before the first charge.
// - check: a paid plan with no Stripe subscription behind it - caps set by
//   hand (e.g. Crescent Krewe - pro_tier5 key, 325/325 caps) or planTier
//   "custom". Every Stripe-billed paid company has stripeSubscriptionId (the
//   webhook writes it together with planTier).
export function isCustomPlanCompany(
  company:
    | { planTier?: string | null; stripeSubscriptionId?: string | null; customPlan?: { billing?: string | null } | null }
    | null
    | undefined
): boolean {
  if (company?.customPlan?.billing === "card") return true;
  if (!company?.planTier || company.planTier === "free") return false;
  return !company.stripeSubscriptionId;
}
