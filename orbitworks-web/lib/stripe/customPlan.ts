// Custom plans (docs/custom-card-plan.md, Phase B). No secrets here - safe for
// client and server code.
//
// customPlan is set by hand in the Firestore console (Emilio), never by the
// app; firestore.rules keeps it server/console-write only because it now
// controls real charges:
//   billing: "card" | "check"   - missing = check (pays by check, no Stripe)
//   monthlyPrice: number        - dollars charged EACH interval (per year
//                                 when interval = "year"; the name predates
//                                 yearly billing and is kept so check-pay
//                                 companies need no change)
//   interval: "month" | "year"  - missing = month
//   product: "core" | "pro"
//   employeeCap, totalEmployeeCap (optional)
// Server-written: stripePriceId, stripePriceAmount (cents), stripePriceInterval.

export type CustomPlanInterval = "month" | "year";
export type CustomPlanProduct = "core" | "pro";

export type CustomPlanDoc = {
  billing?: "card" | "check" | null;
  monthlyPrice?: number | null;
  interval?: CustomPlanInterval | null;
  product?: CustomPlanProduct | null;
  employeeCap?: number | null;
  totalEmployeeCap?: number | null;
  stripePriceId?: string | null;
  stripePriceAmount?: number | null;
  stripePriceInterval?: CustomPlanInterval | null;
};

// Hidden real tier keys (lib/stripe/tiers.ts) so isProPlan / isCoreOrProPlan
// and every prefix check (Functions, rules, mobile app) treat a custom plan
// like any Core/Pro plan - same approach as Crescent Krewe (pro_tier5).
export const CUSTOM_PLAN_TIER_KEY: Record<CustomPlanProduct, string> = {
  pro: "pro_tier5",
  core: "core2_tier5",
};

export function isCardCustomPlan(company: { customPlan?: CustomPlanDoc | null } | null | undefined): boolean {
  return company?.customPlan?.billing === "card";
}

export function customPlanInterval(customPlan: CustomPlanDoc | null | undefined): CustomPlanInterval {
  return customPlan?.interval === "year" ? "year" : "month";
}

// "/mo" or "/yr" after a price.
export function intervalSuffix(interval: CustomPlanInterval): string {
  return interval === "year" ? "/yr" : "/mo";
}
