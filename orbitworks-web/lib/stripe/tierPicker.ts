import {
  getTierByKey,
  getTiersByProduct,
  PRO_PLAN_ENABLED,
  type PlanProduct,
  type PriceTier,
} from "@/lib/stripe/tiers";

// ---------------------------------------------------------------------------
// Size picker helpers. Sizes come from the offered (non-hidden) tiers'
// employeeCap, so nothing here hardcodes a number.
// ---------------------------------------------------------------------------

// "custom" = the 100+ option (contact us, no Stripe price).
export type SizeChoice = number | "custom";

export function offeredTiers(product: PlanProduct): PriceTier[] {
  return getTiersByProduct(product).filter((t) => !t.hidden);
}

export function offeredSizes(): number[] {
  const products: PlanProduct[] = PRO_PLAN_ENABLED ? ["core", "pro"] : ["core"];
  const caps = new Set<number>();
  for (const p of products) for (const t of offeredTiers(p)) caps.add(t.employeeCap);
  return [...caps].sort((a, b) => a - b);
}

// Current paid tier's size (legacy tiers share the same caps); otherwise
// the smallest size that fits the active count, or 100+ if none does.
export function defaultSize(sizes: number[], currentPlanTier: string, activeCount: number): SizeChoice {
  const current = getTierByKey(currentPlanTier);
  if (current && sizes.includes(current.employeeCap)) return current.employeeCap;
  return sizes.find((s) => s >= activeCount) ?? "custom";
}

// The tier a card shows for a size: the company's own current tier when it
// is this product + size (so a grandfathered price still reads "Current
// plan"), otherwise the offered tier at that size.
export function tierForCard(product: PlanProduct, size: number, currentPlanTier: string): PriceTier | null {
  const current = getTierByKey(currentPlanTier);
  if (current && current.product === product && current.employeeCap === size) return current;
  return offeredTiers(product).find((t) => t.employeeCap === size) ?? null;
}

export function capsLine(tier: PriceTier): string {
  const total = tier.totalCap === null ? "unlimited" : tier.totalCap;
  return `Up to ${tier.employeeCap} active / ${total} total employees`;
}

export function splitPrice(priceLabel: string): string {
  return priceLabel.replace(/\/mo$/, "");
}

// Button wording only - the click still goes through onTierClick, so the
// confirm, preview, downgrade picker and checkout flow are unchanged.
export function ctaLabel(tier: PriceTier, currentPlanTier: string): string {
  const current = getTierByKey(currentPlanTier);
  if (!current) return "Upgrade";
  const rank = (p: PlanProduct) => (p === "pro" ? 1 : 0);
  const dp = rank(tier.product) - rank(current.product);
  const dc = tier.employeeCap - current.employeeCap;
  if (dp >= 0 && dc >= 0 && (dp > 0 || dc > 0)) return "Upgrade";
  if (dp <= 0 && dc <= 0 && (dp < 0 || dc < 0)) return "Downgrade";
  return "Switch plan";
}
