import type Stripe from "stripe";
import type { Firestore, Timestamp } from "firebase-admin/firestore";

// docs/custom-card-plan.md decision 2: an unpaid account (Stripe's retries
// exhausted) stays locked for 14 days, then its subscription is canceled ->
// customer.subscription.deleted -> the website webhook's autoRevertToFree
// (Free, employees over 8 deactivated). Same for monthly and yearly plans.
// Kept free of firebase-functions so a dev-only script can run it with a
// simulated "now" (scripts/dev-test-clock-customer.js).
export const UNPAID_GRACE_MS = 14 * 24 * 60 * 60 * 1000;

export type UnpaidCancelResult = { checked: number; canceled: string[]; skipped: Array<{ companyId: string; reason: string }> };

export async function cancelLongUnpaidRun(params: { db: Firestore; stripe: Stripe; nowMs: number; onlyCompanyId?: string }): Promise<UnpaidCancelResult> {
  const { db, stripe, nowMs, onlyCompanyId } = params;
  // Equality only (no composite index): few companies are ever unpaid.
  const snap = await db.collection("companies").where("subscriptionStatus", "==", "unpaid").get();
  const result: UnpaidCancelResult = { checked: 0, canceled: [], skipped: [] };
  for (const doc of snap.docs) {
    if (onlyCompanyId && doc.id !== onlyCompanyId) continue;
    result.checked++;
    const since = doc.get("unpaidSince") as Timestamp | undefined;
    const subId = doc.get("stripeSubscriptionId") as string | undefined;
    if (!since || typeof since.toMillis !== "function") {
      result.skipped.push({ companyId: doc.id, reason: "no unpaidSince" });
      continue;
    }
    if (nowMs - since.toMillis() < UNPAID_GRACE_MS) {
      result.skipped.push({ companyId: doc.id, reason: "under 14 days" });
      continue;
    }
    if (!subId) {
      result.skipped.push({ companyId: doc.id, reason: "no subscription" });
      continue;
    }
    try {
      const sub = await stripe.subscriptions.retrieve(subId);
      // Paid in the meantime (webhook not landed yet) or already gone.
      if (sub.status !== "unpaid") {
        result.skipped.push({ companyId: doc.id, reason: `subscription is ${sub.status}` });
        continue;
      }
      await stripe.subscriptions.cancel(subId, {}, { idempotencyKey: `unpaid-cancel-${subId}` });
      result.canceled.push(doc.id);
    } catch (err) {
      console.error("cancelLongUnpaid failed", { companyId: doc.id, error: String(err) });
      result.skipped.push({ companyId: doc.id, reason: "error" });
    }
  }
  return result;
}
