import "server-only";

import { stripe } from "@/lib/stripe/server";

// Monthly amount (cents) of the company's live subscription price, or null
// when there's nothing to change (no id, canceled, or gone from Stripe) - in
// which case create-subscription starts a brand-new subscription. Mirrors
// how create-subscription treats the same cases.
export async function currentSubscriptionAmount(
  subscriptionId: string | null | undefined
): Promise<number | null> {
  if (!subscriptionId) return null;
  try {
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    if (sub.status === "canceled") return null;
    return sub.items.data[0]?.price?.unit_amount ?? null;
  } catch (err: unknown) {
    if ((err as { code?: string } | null)?.code === "resource_missing") return null;
    throw err;
  }
}
