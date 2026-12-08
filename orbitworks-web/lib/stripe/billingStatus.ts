// Subscription states that pause adding / reactivating employees and email
// invites: a failed payment (past_due) or Stripe's retries exhausted
// (unpaid - docs/custom-card-plan.md, Phase B). Punches, breaks and app use
// are never gated on billing. Same rule as functions/src/lib/billingStatus.ts
// and notPastDue in firestore.rules.
export function isBillingBlocked(status: unknown): boolean {
  return status === "past_due" || status === "unpaid";
}

// The website (everything but Billing) is locked while unpaid.
export const UNPAID_GRACE_DAYS = 14;
export function unpaidFreeDate(unpaidSinceMs: number | null): Date | null {
  return unpaidSinceMs === null ? null : new Date(unpaidSinceMs + UNPAID_GRACE_DAYS * 24 * 60 * 60 * 1000);
}
