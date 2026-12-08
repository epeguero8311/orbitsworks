import "server-only";

import type Stripe from "stripe";
import { stripe } from "@/lib/stripe/server";

// Next charge (docs/custom-card-plan.md, Phase B - all paid plans): what the
// next invoice will charge, in cents. Asks Stripe for the real upcoming
// invoice (discounts, credits from a downgrade, a price change waiting for
// the next cycle); if that fails, falls back to price x quantity minus the
// subscription's coupon.
export async function nextChargeAmountCents(sub: Stripe.Subscription): Promise<number | null> {
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  try {
    const preview = await stripe.invoices.createPreview({ customer, subscription: sub.id });
    return preview.amount_due;
  } catch (err) {
    console.warn("nextChargeAmountCents: invoice preview failed, using the price", {
      subscription: sub.id,
      error: (err as { message?: string } | null)?.message,
    });
  }
  const item = sub.items.data[0];
  const unit = item?.price?.unit_amount;
  if (typeof unit !== "number") return null;
  let amount = unit * (item.quantity ?? 1);
  const coupon = (sub as Stripe.Subscription & { discount?: { coupon?: Stripe.Coupon } | null }).discount?.coupon;
  if (coupon?.percent_off) amount = Math.round(amount * (1 - coupon.percent_off / 100));
  else if (coupon?.amount_off) amount = Math.max(0, amount - coupon.amount_off);
  return amount;
}
