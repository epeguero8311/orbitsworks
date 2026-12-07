// How a plan switch is billed, decided from the real Stripe amounts (cents/
// month) of the current subscription price and the new tier's price. Shared
// by create-subscription (which Stripe settings to send), plan-change-preview
// (what the confirm dialog says) and the confirm dialog itself, so the
// wording always matches what Stripe is actually told to do.
//
// Pure module: no Stripe client, no secrets - safe to import client-side.

export type PlanChangeKind = "new" | "upgrade" | "downgrade" | "same";

// currentAmount is null when there's no live subscription to change (free
// plan, or a canceled/missing subscription): a brand-new subscription.
export function planChangeKind(currentAmount: number | null, newAmount: number): PlanChangeKind {
  if (currentAmount === null) return "new";
  if (newAmount > currentAmount) return "upgrade";
  if (newAmount < currentAmount) return "downgrade";
  return "same";
}

// Stripe settings for updating an existing subscription.
//
// Upgrade: always_invoice bills the prorated difference on a new invoice
// right away. pending_if_incomplete makes Stripe charge the saved card at
// once and apply the new price only if that payment succeeds (a decline or
// 3-D Secure leaves a pending update the CheckoutModal can finish). It must
// NOT be default_incomplete: with always_invoice that puts the subscription
// into past_due without even trying the card. pending_if_incomplete doesn't
// accept payment_settings, so upgrades leave that out.
//
// Downgrade / same price: unchanged behaviour - create_prorations puts the
// credit (or zero difference) on the next regular invoice, nothing is
// charged now.
export function subscriptionUpdateSettings(kind: Exclude<PlanChangeKind, "new">):
  | { proration_behavior: "always_invoice"; payment_behavior: "pending_if_incomplete"; sendPaymentSettings: false }
  | { proration_behavior: "create_prorations"; payment_behavior: "default_incomplete"; sendPaymentSettings: true } {
  if (kind === "upgrade") {
    return { proration_behavior: "always_invoice", payment_behavior: "pending_if_incomplete", sendPaymentSettings: false };
  }
  return { proration_behavior: "create_prorations", payment_behavior: "default_incomplete", sendPaymentSettings: true };
}

export function formatMonthly(cents: number): string {
  return `$${(cents / 100).toFixed(2)}/mo`;
}

// Second confirm step of a plan switch on Billing. Each sentence states what
// Stripe does for that kind (see subscriptionUpdateSettings above, and the
// create path in create-subscription for "new").
export function planChangeConfirmMessage(kind: PlanChangeKind, tierLabel: string, newAmount: number): string {
  const price = formatMonthly(newAmount);
  switch (kind) {
    case "new":
      return `This will start your subscription to ${tierLabel} (${price}) right away. Your card will be charged ${price} now, then every month.`;
    case "upgrade":
      return `This will switch you to ${tierLabel} (${price}) right away. Your card will be charged the prorated difference for the rest of this billing period now, then ${price} every month.`;
    case "downgrade":
      return `This will switch you to ${tierLabel} (${price}) right away. Nothing is charged now: the unused part of your current plan is credited on your next invoice, then ${price} every month.`;
    case "same":
      return `This will switch you to ${tierLabel} right away. The price stays ${price}, so nothing is charged now.`;
  }
}
