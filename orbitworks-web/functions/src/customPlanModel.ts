import { z } from "zod";

// Custom card plans (docs/custom-card-plan.md, Phase B). companies/{id}.
// customPlan is typed by hand in the Firestore console, so it is validated
// before anything is charged. Same limits as readCardCustomPlan in the
// website's lib/validators/billing.ts (separate deployable, kept in step).
//   billing "card" | "check" (missing = check), monthlyPrice = dollars charged
//   each interval, interval "month" | "year" (missing = month),
//   product "core" | "pro", employeeCap, totalEmployeeCap (optional).
export const MAX_CUSTOM_PLAN_PRICE = 100000;
const capSchema = z.number().int().positive().max(100000);

const customPlanSchema = z.object({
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
};

// A valid card custom plan, or null (not card, or not set up correctly).
export function readCardCustomPlan(raw: unknown): CardCustomPlan | null {
  if (!raw || typeof raw !== "object" || (raw as { billing?: unknown }).billing !== "card") return null;
  const parsed = customPlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  const amountCents = Math.round(parsed.data.monthlyPrice * 100);
  if (amountCents < 50) return null;
  return { amountCents, interval: parsed.data.interval === "year" ? "year" : "month", product: parsed.data.product };
}

// Only a change Emilio makes in the console counts: price, interval or
// billing. The server's own stripePrice* writes never re-trigger a change.
export function customPlanPriceChanged(before: unknown, after: unknown): boolean {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  return b.monthlyPrice !== a.monthlyPrice || (b.interval ?? "month") !== (a.interval ?? "month") || b.billing !== a.billing;
}
