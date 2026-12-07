// How a plan switch is billed (lib/stripe/planChange.ts) - upgrades charge the
// prorated difference now, downgrades credit it on the next invoice - and the
// Billing confirm text for each case.
// Run via: node --test test/planChange.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { planChangeKind, subscriptionUpdateSettings, planChangeConfirmMessage, formatMonthly } = await import(
  "../lib/stripe/planChange.ts"
);
const read = (f) => readFile(new URL("../" + f, import.meta.url), "utf8");

test("kind comes from the real Stripe amounts", () => {
  assert.equal(planChangeKind(null, 4999), "new");
  assert.equal(planChangeKind(4900, 8199), "upgrade"); // legacy tier2 $49 -> Core 25 $81.99
  assert.equal(planChangeKind(4900, 4999), "upgrade"); // legacy $49 -> Core 15 $49.99 (1 cent more is still an upgrade)
  assert.equal(planChangeKind(13199, 7999), "downgrade"); // Pro 25 -> Pro 15
  assert.equal(planChangeKind(11900, 8199), "downgrade"); // legacy Pro $119 -> Core 25 $81.99
  assert.equal(planChangeKind(7999, 7999), "same");
});

test("upgrade charges now: always_invoice + pending_if_incomplete, no payment_settings", () => {
  assert.deepEqual(subscriptionUpdateSettings("upgrade"), {
    proration_behavior: "always_invoice",
    payment_behavior: "pending_if_incomplete",
    sendPaymentSettings: false,
  });
});

test("downgrade and same price keep the old behaviour (create_prorations, credited later)", () => {
  for (const kind of ["downgrade", "same"]) {
    assert.deepEqual(subscriptionUpdateSettings(kind), {
      proration_behavior: "create_prorations",
      payment_behavior: "default_incomplete",
      sendPaymentSettings: true,
    }, kind);
  }
});

test("confirm text matches each case exactly", () => {
  const label = "Up to 25 active / 30 total employees";
  assert.equal(formatMonthly(13199), "$131.99/mo");
  assert.equal(
    planChangeConfirmMessage("upgrade", label, 13199),
    "This will switch you to Up to 25 active / 30 total employees ($131.99/mo) right away. Your card will be charged the prorated difference for the rest of this billing period now, then $131.99/mo every month."
  );
  assert.equal(
    planChangeConfirmMessage("downgrade", label, 8199),
    "This will switch you to Up to 25 active / 30 total employees ($81.99/mo) right away. Nothing is charged now: the unused part of your current plan is credited on your next invoice, then $81.99/mo every month."
  );
  assert.equal(
    planChangeConfirmMessage("new", label, 8199),
    "This will start your subscription to Up to 25 active / 30 total employees ($81.99/mo) right away. Your card will be charged $81.99/mo now, then every month."
  );
  assert.equal(
    planChangeConfirmMessage("same", label, 7999),
    "This will switch you to Up to 25 active / 30 total employees right away. The price stays $79.99/mo, so nothing is charged now."
  );
  // Only upgrade/new mention a charge now; only downgrade mentions a credit.
  assert.match(planChangeConfirmMessage("upgrade", label, 1), /charged .* now/);
  assert.doesNotMatch(planChangeConfirmMessage("downgrade", label, 1), /charged the/);
  assert.match(planChangeConfirmMessage("downgrade", label, 1), /credited on your next invoice/);
});

test("create-subscription sends the per-kind settings, never a hardcoded proration", async () => {
  const route = await read("app/api/stripe/create-subscription/route.ts");
  assert.match(route, /proration_behavior: settings\.proration_behavior/);
  assert.match(route, /payment_behavior: settings\.payment_behavior/);
  assert.match(route, /settings\.sendPaymentSettings/);
  assert.doesNotMatch(route, /proration_behavior: "create_prorations"/);
  assert.match(route, /planChangeKind\(/);
});

test("plan-change-preview is read-only and guarded like create-subscription", async () => {
  const route = await read("app/api/stripe/plan-change-preview/route.ts");
  const helper = await read("app/api/stripe/plan-change-preview/currentAmount.ts");
  for (const src of [route, helper]) {
    assert.doesNotMatch(src, /\.(update|create|cancel|del)\(/, "no Stripe/Firestore writes");
  }
  assert.match(route, /canUseBilling\(decoded\)/);
  assert.match(route, /tier\.hidden/);
  assert.match(route, /isCustomPlanCompany\(company\)/);
  assert.match(route, /planChangeKind\(/);
});

test("Billing dialog uses the preview for its step-2 wording", async () => {
  const page = await read("app/dashboard/billing/page.tsx");
  assert.match(page, /planChangeConfirmMessage\(b\.confirmPreview\.kind/);
  assert.doesNotMatch(page, /charged or credited the prorated difference/);
  const hook = await read("lib/hooks/useBillingPage.ts");
  assert.match(hook, /\/api\/stripe\/plan-change-preview/);
});
