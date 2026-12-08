// Subscription states that pause adding / reactivating employees and email
// invites: a failed payment (past_due) or Stripe's retries exhausted
// (unpaid - docs/custom-card-plan.md, Phase B). Punches, breaks and app use
// are never gated on billing. Same list as notPastDue in firestore.rules and
// lib/stripe/billingStatus.ts on the website.
export const BILLING_BLOCKED_STATUSES = ["past_due", "unpaid"] as const;

export function isBillingBlocked(status: unknown): boolean {
  return status === "past_due" || status === "unpaid";
}
