import type Stripe from "stripe";
import type { Firestore } from "firebase-admin/firestore";
import { readCardCustomPlan } from "./customPlanModel";

// Custom card plans (docs/custom-card-plan.md, Phase B): Emilio changed
// customPlan.monthlyPrice or customPlan.interval in the Firestore console on a
// card-paying company with a subscription. The new amount (or interval)
// applies from the NEXT charge - never a proration, never an extra charge now:
// - same interval: the subscription item moves to a new Price with
//   proration_behavior "none"; Stripe bills it at the next renewal. The old
//   Price is archived.
// - new interval: Stripe would bill a new interval immediately, so a
//   subscription schedule keeps the current Price until the end of the paid
//   period, then switches (and is released back to a plain subscription).
//   The old Price stays active until that switch (phase 1 still uses it).
// A pending switch from an earlier change is replaced (the latest console
// value wins). Kept free of firebase-functions so a dev-only script can run
// the same code (scripts/dev-test-clock-customer.js).

export type PriceChangeResult =
  | { action: "skipped"; reason: string }
  | { action: "updated"; mode: "price" | "schedule"; priceId: string };

type CompanyDoc = {
  customPlan?: Record<string, unknown> | null;
  stripeSubscriptionId?: string | null;
};

function addInterval(epochSec: number, interval: "month" | "year"): number {
  const d = new Date(epochSec * 1000);
  if (interval === "year") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return Math.floor(d.getTime() / 1000);
}

// eventId: the Firestore trigger's event id - makes every Stripe write
// idempotent per console change (a retried event repeats nothing).
export async function applyCustomPlanPriceChange(params: {
  db: Firestore;
  stripe: Stripe;
  companyId: string;
  company: CompanyDoc;
  eventId: string;
}): Promise<PriceChangeResult> {
  const { db, stripe, companyId, company, eventId } = params;
  const plan = readCardCustomPlan(company.customPlan);
  if (!plan) return { action: "skipped", reason: "not a valid card custom plan" };
  const subId = company.stripeSubscriptionId;
  if (!subId) return { action: "skipped", reason: "no subscription yet (the start route uses the current price)" };
  const cp = company.customPlan ?? {};
  if (cp.stripePriceAmount === plan.amountCents && (cp.stripePriceInterval ?? "month") === plan.interval) {
    return { action: "skipped", reason: "already applied" };
  }

  const sub = await stripe.subscriptions.retrieve(subId);
  if (sub.metadata?.planKind !== "custom") return { action: "skipped", reason: "subscription is not a custom plan" };
  if (!["active", "trialing", "past_due", "unpaid"].includes(sub.status)) {
    return { action: "skipped", reason: `subscription is ${sub.status}` };
  }
  const item = sub.items.data[0];
  if (!item) return { action: "skipped", reason: "subscription has no items" };
  const oldPrice = item.price;
  const product = typeof oldPrice.product === "string" ? oldPrice.product : oldPrice.product.id;
  const quantity = item.quantity ?? 1;

  let newPrice = await stripe.prices.create(
    {
      product,
      currency: oldPrice.currency || "usd",
      unit_amount: plan.amountCents,
      recurring: { interval: plan.interval },
      metadata: { companyId, planKind: "custom" },
    },
    { idempotencyKey: `custom-price-${eventId}` }
  );
  if (!newPrice.active) newPrice = await stripe.prices.update(newPrice.id, { active: true });

  // The latest console value wins over a switch still waiting at period end.
  if (sub.schedule) {
    const scheduleId = typeof sub.schedule === "string" ? sub.schedule : sub.schedule.id;
    await stripe.subscriptionSchedules.release(scheduleId, {}, { idempotencyKey: `custom-sched-release-${eventId}` });
  }

  let mode: "price" | "schedule";
  if (oldPrice.recurring?.interval === plan.interval) {
    await stripe.subscriptions.update(
      sub.id,
      { items: [{ id: item.id, price: newPrice.id }], proration_behavior: "none" },
      { idempotencyKey: `custom-price-change-${eventId}` }
    );
    if (oldPrice.id !== newPrice.id && oldPrice.metadata?.planKind === "custom") {
      await stripe.prices.update(oldPrice.id, { active: false });
    }
    mode = "price";
  } else {
    const schedule = await stripe.subscriptionSchedules.create(
      { from_subscription: sub.id },
      { idempotencyKey: `custom-sched-create-${eventId}` }
    );
    const current = schedule.phases[0];
    await stripe.subscriptionSchedules.update(
      schedule.id,
      {
        end_behavior: "release",
        phases: [
          {
            items: [{ price: oldPrice.id, quantity }],
            start_date: current.start_date,
            end_date: current.end_date,
            proration_behavior: "none",
          },
          {
            items: [{ price: newPrice.id, quantity }],
            start_date: current.end_date,
            end_date: addInterval(current.end_date, plan.interval),
            proration_behavior: "none",
          },
        ],
      },
      { idempotencyKey: `custom-sched-update-${eventId}` }
    );
    mode = "schedule";
  }

  await db.collection("companies").doc(companyId).update({
    "customPlan.stripePriceId": newPrice.id,
    "customPlan.stripePriceAmount": plan.amountCents,
    "customPlan.stripePriceInterval": plan.interval,
  });
  return { action: "updated", mode, priceId: newPrice.id };
}
