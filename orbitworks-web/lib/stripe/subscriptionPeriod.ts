import type Stripe from "stripe";

// The installed SDK (v22) types put current_period_end on subscription
// items only; our pinned API version (2024-06-20, lib/stripe/server.ts)
// returns it on the subscription itself. Read the top level first, then
// fall back to the first item, so this keeps working after the API pin is
// lifted. Returns epoch milliseconds, or null.
export function subscriptionPeriodEndMs(sub: Stripe.Subscription): number | null {
  const top = (sub as unknown as { current_period_end?: number | null }).current_period_end;
  const item = sub.items?.data?.[0] as unknown as { current_period_end?: number | null } | undefined;
  const seconds = top ?? item?.current_period_end ?? null;
  return typeof seconds === "number" ? seconds * 1000 : null;
}

// Statuses where "cancel at period end" makes sense (a paid period is
// running). Anything else (incomplete, incomplete_expired, unpaid,
// canceled) is canceled immediately, as before Phase A.
export function canCancelAtPeriodEnd(status: Stripe.Subscription.Status): boolean {
  return status === "active" || status === "trialing" || status === "past_due";
}
