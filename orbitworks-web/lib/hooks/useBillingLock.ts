"use client";

import { unpaidFreeDate } from "@/lib/stripe/billingStatus";

// docs/custom-card-plan.md Phase B: while the subscription is unpaid
// (Stripe's retries exhausted) the website is locked except Billing. People
// who can use Billing (owner, Full access, Billing permission) are sent
// there; everyone else sees BillingLockScreen. The mobile apps are never
// locked (this is UI only - web and apps share one Firestore, so the lock
// can't live in the rules).
export function useBillingLock(params: {
  subscriptionStatus: string | null;
  unpaidSinceMs: number | null;
  canUseBilling: boolean;
  pathname: string;
}): { locked: boolean; sendToBilling: boolean; showLockScreen: boolean; freeOn: Date | null } {
  const locked = params.subscriptionStatus === "unpaid";
  const onBilling = params.pathname.startsWith("/dashboard/billing");
  return {
    locked,
    sendToBilling: locked && params.canUseBilling && !onBilling,
    showLockScreen: locked && !params.canUseBilling,
    freeOn: locked ? unpaidFreeDate(params.unpaidSinceMs) : null,
  };
}
