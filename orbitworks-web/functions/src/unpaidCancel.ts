import { onSchedule } from "firebase-functions/v2/scheduler";
import { db } from "./shared";
import { cancelLongUnpaidRun } from "./unpaidCancelCore";
import { STRIPE_SECRET_KEY, getStripe } from "./lib/stripeClient";

// Daily: cancels subscriptions unpaid for 14+ days (unpaidCancelCore.ts).
export const cancelLongUnpaid = onSchedule(
  { schedule: "every 24 hours", secrets: [STRIPE_SECRET_KEY], timeoutSeconds: 300 },
  async () => {
    const result = await cancelLongUnpaidRun({ db, stripe: getStripe(), nowMs: Date.now() });
    console.log("cancelLongUnpaid", result);
  }
);
