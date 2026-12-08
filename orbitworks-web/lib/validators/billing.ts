import { z } from "zod";

// Cancel at period end (docs/custom-card-plan.md, Phase A). Body of
// POST /api/stripe/cancel-subscription: the employees the admin picked to
// deactivate when the plan ends (empty when the company already fits the
// free plan). The route also checks each id is an active, non-kiosk
// employee of the caller's company.
export const MAX_CANCEL_DEACTIVATE_IDS = 500;

export const cancelSubscriptionBodySchema = z
  .object({
    deactivateEmployeeIds: z
      .array(z.string().trim().min(1).max(128))
      .max(MAX_CANCEL_DEACTIVATE_IDS)
      .default([]),
  })
  .strict();

export type CancelSubscriptionBody = z.infer<typeof cancelSubscriptionBodySchema>;

// resume-subscription and cancel-preview take no input.
export const emptyBodySchema = z.object({}).strict();
