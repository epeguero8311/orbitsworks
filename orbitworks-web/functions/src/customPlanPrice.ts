import { onDocumentUpdated } from "firebase-functions/v2/firestore";
import { db } from "./shared";
import { customPlanPriceChanged } from "./customPlanModel";
import { applyCustomPlanPriceChange } from "./customPlanPriceCore";
import { STRIPE_SECRET_KEY, getStripe } from "./lib/stripeClient";

// Custom card plans (docs/custom-card-plan.md, Phase B, decision 4): a new
// customPlan.monthlyPrice or customPlan.interval typed in the Firestore
// console applies from the next charge (customPlanPriceCore.ts). Returns at
// once for every other company write, including its own stripePrice* write.
export const onCustomPlanPriceChange = onDocumentUpdated(
  { document: "companies/{companyId}", secrets: [STRIPE_SECRET_KEY], retry: true },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;
    if (after.customPlan?.billing !== "card") return;
    if (!customPlanPriceChanged(before.customPlan, after.customPlan)) return;

    const companyId = event.params.companyId;
    const result = await applyCustomPlanPriceChange({
      db,
      stripe: getStripe(),
      companyId,
      company: after,
      eventId: event.id,
    });
    console.log("onCustomPlanPriceChange", { companyId, ...result });
  }
);
