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

// Custom card plans (docs/custom-card-plan.md, Phase B). The company's
// customPlan map is typed by hand in the Firestore console, so the server
// never trusts it as-is: this is the one reader every server path uses
// before charging anything. Same limits as functions/src/customPlanModel.ts.
export const MAX_CUSTOM_PLAN_PRICE = 100000; // dollars per interval
const capSchema = z.number().int().positive().max(100000);

export const customPlanSchema = z.object({
  billing: z.enum(["card", "check"]).nullish(),
  monthlyPrice: z.number().finite().positive().max(MAX_CUSTOM_PLAN_PRICE),
  interval: z.enum(["month", "year"]).nullish(),
  product: z.enum(["core", "pro"]),
  employeeCap: capSchema,
  totalEmployeeCap: capSchema.nullish(),
});

export type CardCustomPlan = {
  amountCents: number;
  interval: "month" | "year";
  product: "core" | "pro";
  employeeCap: number;
  totalEmployeeCap: number | null;
};

// A valid card custom plan, or why not (null when billing isn't "card").
export function readCardCustomPlan(raw: unknown): { ok: true; plan: CardCustomPlan } | { ok: false; error: string } | null {
  if (!raw || typeof raw !== "object" || (raw as { billing?: unknown }).billing !== "card") return null;
  const parsed = customPlanSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "This custom plan isn't set up correctly. Contact info@orbitsworks.com." };
  const p = parsed.data;
  const amountCents = Math.round(p.monthlyPrice * 100);
  // Stripe's smallest USD charge.
  if (amountCents < 50) return { ok: false, error: "This custom plan isn't set up correctly. Contact info@orbitsworks.com." };
  return {
    ok: true,
    plan: {
      amountCents,
      interval: p.interval === "year" ? "year" : "month",
      product: p.product,
      employeeCap: p.employeeCap,
      totalEmployeeCap: p.totalEmployeeCap ?? null,
    },
  };
}
