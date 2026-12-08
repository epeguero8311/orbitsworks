# Custom card plans + cancel at period end

Plan agreed with Emilio on 2026-12-08. Two phases, two branches:

- **Phase A - cancel at period end** (Core/Pro): branch `cancel-at-period-end`,
  off `billing-tier-picker` (e7ecd6e). The old `cancel-at-period-end` branch
  had no commits of its own (only a plan from 12/07), so it was repointed.
- **Phase B - custom plans charged to a card**: branch `custom-card-plan`, off
  `cancel-at-period-end` once Phase A is OK'd.

Dev only while building: Firebase `orbitworks-dev-ew` + Stripe TEST mode,
tested on localhost with `stripe listen --forward-to localhost:3000/api/stripe/webhook`
running. Nothing merges or deploys to prod without Emilio's OK.

## Goal

Custom plans that charge a card on file monthly, for an amount Emilio sets per
company in the Firestore console. Check-pay custom plans (Crescent Krewe) keep
today's behavior. Cancels for every paid plan take effect at the end of the
paid period. Unpaid accounts lock the website (never the mobile apps).

## Decisions (12/08)

| # | Question | Decision |
|---|---|---|
| 1 | Branches | Phase A on its own branch first, Phase B on top. |
| 2 | Unpaid lock length | 14 days locked after `unpaid`, then a scheduled Cloud Function cancels the subscription -> existing `autoRevertToFree`. Billing + lock screen show "Your account will be moved to Free on {date}". |
| 3 | Activation | Company stays Free until the first successful payment; the webhook then applies `customPlan.product` + caps. |
| 4 | Price-change trigger | Firestore-triggered Cloud Function `onCustomPlanPriceChange`. Stripe secret via Secret Manager in Functions only (`defineSecret`), never client code. |
| 5 | Unpaid + employees | `unpaid` blocks adding employees + invites exactly like `past_due`. Punches/breaks/app use never blocked. |
| 6 | Card vs check marker | `customPlan.billing: "card" \| "check"` (missing = check). |

Also agreed: `invoice.payment_failed` writes the subscription's real status
(race fix - it hardcodes `past_due` today, which can overwrite `unpaid`);
`pendingPromotionCode` + `pendingPromotionCodeLabel` go on the rules denylist;
custom subscription idempotency key `custom-sub-{companyId}-{priceId}`; a
dev-only test-clock script.

## Recon findings that shaped this

- `isCustomPlanCompany` = paid planTier and no `stripeSubscriptionId`. A card
  custom plan HAS a subscription, so Phase B must key off `customPlan.billing`
  or the tier picker / create-subscription would let it switch to a tier
  (and the webhook would overwrite its caps).
- `customPlan.monthlyPrice` alone already means "display price" for check-pay
  (e7ecd6e), so it can't mean "charge a card".
- Web `isProPlan` looks keys up in tiers.ts, so a custom card plan's
  `planTier` must be a real hidden key (`pro_tier5` / `core2_tier5`), like
  Crescent Krewe, not an invented key.
- Webhook `syncSubscriptionToFirestore` only writes planTier/caps when the
  price is in tiers.ts - custom prices just get status + subscription id.
- Server `past_due` checks (company.ts, createEmployee.ts, employees.ts,
  updateEmployee.ts, employeeInviteChecks.ts, lib/employeeInvites/server.ts,
  useCompanySettings.ts) never look at `unpaid`.
- Stripe SDK v22 types: `current_period_end` lives on subscription items and
  the invoice preview call is `invoices.createPreview`; the API is pinned to
  `2024-06-20`, which returns `current_period_end` on the subscription. Read
  it with a type augmentation (top level, falling back to the item).
- firestore.rules guards server-written company fields with a denylist, so
  every new server field must be added there.
- The website lock can only be UI (app/dashboard/layout.tsx): web and apps
  share one Firestore, so a rules lock would lock the apps too.

---

## Phase A - cancel at period end (Core/Pro)

Behavior:
- Cancel sets `cancel_at_period_end: true` in Stripe. Plan, caps and Pro
  features stay until Stripe's `customer.subscription.deleted` at period end.
- If the company has more active employees than the Free cap (8), the admin
  picks who to deactivate at click time (DowngradeModal in "apply at period
  end" mode). Nothing is deactivated then; the ids are saved.
- At period end the webhook (`autoRevertToFree`) deactivates the saved ids
  still active (at most as many as needed), then auto-trims anyone added since
  (non-supervisors first, existing logic). `planCanceledAt` = the real end.
- Billing shows "Your plan ends on {date}" + "Keep my subscription"
  (resume). The Cancel link is hidden while a cancel is pending.
- Any plan change (tier switch) clears a pending cancel.
- Cancel dialogs reworded for period-end behavior.

New company fields (server-only, on the rules denylist):
- `cancelAtPeriodEnd: boolean` - mirrors Stripe.
- `cancelAt: Timestamp | null` - Stripe `cancel_at` (when the plan ends).
- `pendingCancel: { deactivateEmployeeIds: string[], requestedAt: Timestamp, requestedByUid: string } | null`.

Build order:
1. Types: `CompanyBilling` gets the three fields.
2. Validators: `lib/validators/billing.ts` - zod for the cancel body
   (`deactivateEmployeeIds`, max 500 ids).
3. Rules: add `cancelAtPeriodEnd`, `cancelAt`, `pendingCancel` to the company
   update denylist + rules test.
4. Functions: none in Phase A (functions build must still pass).
5. Routes:
   - `cancel-subscription`: zod body, checks the ids are active non-kiosk
     employees of the company, sets `cancel_at_period_end: true`, saves
     `pendingCancel`.
   - new `resume-subscription`: `cancel_at_period_end: false`, deletes
     `pendingCancel`.
   - new `cancel-preview` (read-only): the period end date for the dialog.
   - `create-subscription` (existing-subscription update): sends
     `cancel_at_period_end: false` and deletes `pendingCancel`.
   - webhook: sync writes `cancelAtPeriodEnd` + `cancelAt`; clears
     `pendingCancel` when Stripe says not canceling and the event is newer
     than the request (Stripe events can arrive out of order);
     `autoRevertToFree` applies the saved ids, then auto-trims, and clears
     the cancel fields.
6. Hooks: `useBillingPage` - cancel flow = preview date -> confirm x2 ->
   picker (only if over 8) -> cancel-subscription; `handleResume`.
7. Components: DowngradeModal `mode="periodEnd"` wording;
   CurrentPlanSummaryCard ends-on line + Keep my subscription.
8. Page: reworded cancel dialogs; tier-change dialog mentions a pending cancel
   is removed.

Phase A tests (localhost, dev db, Stripe TEST, a Core/Pro test company):
- A1 Cancel with <= 8 active: no picker; Stripe sub shows cancel at period
  end; Billing shows "Your plan ends on {date}", no Cancel link; plan/caps
  unchanged.
- A2 Keep my subscription: pending cancel cleared in Stripe + Firestore.
- A3 Cancel with > 8 active: picker in period-end mode; nobody deactivated
  now; ids saved.
- A4 Period end (cancel the test sub now with the Stripe CLI - same
  `subscription.deleted` path): Free, saved ids deactivated, nobody else
  beyond the cap, fields cleared.
- A5 Tier change while cancel pending clears it.
- A6 Rules: an admin client can't write the three fields.
- A7 `npm run build` (web + functions) passes.

---

## Phase B - custom plans charged to a card

Setup (Emilio, by hand in the Firestore console, dev first):
```
customPlan: {
  billing: "card",          // "check" or missing = check-pay (today)
  monthlyPrice: 1250,       // dollars, number > 0
  product: "pro",           // "core" | "pro"
  employeeCap: 325,
  totalEmployeeCap: 325     // optional
}
```
Server-written (never by hand): `customPlan.stripePriceId`,
`customPlan.stripePriceAmount` (cents), plus the next-charge fields.

Flow:
- Billing (card custom, no subscription yet): Custom card "Custom - $X/mo" +
  "Add card to start" -> new route `create-custom-subscription` reads the
  price ONLY from Firestore, creates/reuses the company's monthly Price on the
  "OrbitsWorks Custom plan" product (`STRIPE_CUSTOM_PRODUCT_ID`, server-only
  env), creates the subscription (`payment_behavior: default_incomplete`,
  `metadata.planKind = "custom"`, idempotency `custom-sub-{companyId}-{priceId}`)
  and returns the client secret -> embedded Payment Element (CheckoutModal).
  Charged when the card is added; the billing day = that day.
- First successful payment: webhook sees `metadata.planKind === "custom"`,
  writes planTier = hidden real key for `customPlan.product`
  (`pro_tier5` / `core2_tier5`), `employeeCap`/`totalEmployeeCap` from
  customPlan, status, subscription id.
- Price change: `onCustomPlanPriceChange` (functions, Firestore
  onDocumentUpdated on companies/{id}, returns at once unless
  `customPlan.monthlyPrice` changed and billing = card with a subscription):
  new Price, `subscriptions.update` with `proration_behavior: "none"` (applies
  from the next charge), archive the old Price, store id + amount.
  `STRIPE_SECRET_KEY` via `defineSecret` (dev + prod Secret Manager).
- Next charge (all paid plans): webhook stores `currentPeriodEnd`,
  `nextChargeAt` (null when canceling) and `nextChargeAmount`
  (invoices.createPreview - verify it works with the pinned API version on dev;
  fallback = price x quantity minus active coupon). Refresh on
  `invoice.paid`. Billing payment card shows "Next charge: $X on {date}".
- Failed payments (all paid plans):
  - first failure -> `past_due` -> existing red banner, nothing locked.
  - retries exhausted -> Stripe marks `unpaid` -> webhook writes it +
    `unpaidSince`. Website locked except Billing: users with billing access
    (owner, Full access, Billing permission) are redirected to Billing;
    everyone else sees "Something's wrong with billing. Contact your account
    owner." Both show "Your account will be moved to Free on {unpaidSince + 14
    days}". Mobile apps keep working.
  - `unpaid` blocks adding employees + invites like `past_due` (functions +
    web checks).
  - paid (card updated via existing update-payment-method, which pays the open
    invoice) -> `active` -> unlocks automatically.
  - 14 days unpaid -> scheduled function `cancelLongUnpaid` (daily) cancels
    the subscription -> `subscription.deleted` -> `autoRevertToFree`.
- Cancel: same as Phase A (period end + picker).
- `invoice.payment_failed` writes `subscription.status`, not `past_due`.

Build order:
1. Types: `customPlan` shape, next-charge + `unpaidSince` fields
   (`lib/hooks/useBillingPage.ts`, `lib/stripe/customPlan.ts`).
2. Validators (`lib/validators/billing.ts`): route bodies + a zod reader for
   `customPlan` (price > 0, max 100000, to cents).
3. Rules: denylist `customPlan`, `currentPeriodEnd`, `nextChargeAt`,
   `nextChargeAmount`, `unpaidSince`, `pendingPromotionCode`,
   `pendingPromotionCodeLabel` + rules tests.
4. Functions: `onCustomPlanPriceChange`, `cancelLongUnpaid` (scheduled),
   `unpaid` added to every `past_due` check; `stripe` dependency +
   `STRIPE_SECRET_KEY` secret.
5. Routes: `create-custom-subscription` (new); webhook (custom recognition +
   activation, next charge, `unpaid`/`unpaidSince`, real status on failure,
   `invoice.paid`); `create-subscription` + `plan-change-preview` block card
   custom; `lib/stripe/tiers.ts` `isCustomPlanCompany` uses `customPlan`.
6. Hooks: `useBillingPage` (custom start flow, next charge), new
   `useBillingLock`.
7. Components: CurrentPlanSummaryCard ("Add card to start"), PaymentMethodCard
   (next charge), CheckoutModal label, BillingSections (card custom section),
   new `components/BillingLockScreen.tsx`, PastDueBanner text for unpaid.
8. Page: `app/dashboard/layout.tsx` lock gate; billing page dialogs.

Files (Phase B):
- New: `lib/stripe/customPlan.ts`, `app/api/stripe/create-custom-subscription/route.ts`,
  `functions/src/customPlanPrice.ts`, `functions/src/unpaidCancel.ts`,
  `components/BillingLockScreen.tsx`, `lib/hooks/useBillingLock.ts`,
  `scripts/dev-test-clock-customer.js`.
- Changed: `lib/validators/billing.ts`, `lib/stripe/tiers.ts`,
  `lib/hooks/useBillingPage.ts`, `lib/hooks/useCompanySettings.ts`,
  `lib/employeeInvites/server.ts`, `firestore.rules` + tests,
  `functions/src/index.ts`, `functions/package.json`, `functions/src/company.ts`,
  `functions/src/createEmployee.ts`, `functions/src/employees.ts`,
  `functions/src/updateEmployee.ts`, `functions/src/lib/employeeInviteChecks.ts`,
  `app/api/stripe/webhook/route.ts`, `create-subscription`, `plan-change-preview`,
  billing components, `app/dashboard/layout.tsx`, `components/PastDueBanner.tsx`,
  `apphosting.yaml` + `apphosting.orbitworks_dev.yaml` (`STRIPE_CUSTOM_PRODUCT_ID`).

## Stripe Dashboard settings (TEST first, then LIVE at release)

- Settings -> Billing -> Revenue recovery -> Retries: Smart Retries, 1 week.
  "If all retries for a payment fail": subscription -> **Mark the
  subscription as unpaid**; invoice -> **Leave the invoice past due** (so
  updating the card pays it and unlocks).
- Webhook endpoints (test + live): add `invoice.paid`.
- Product "OrbitsWorks Custom plan" in test + live -> `STRIPE_CUSTOM_PRODUCT_ID`.
- Note: switching to "mark as unpaid" changes retry exhaustion for ALL plans
  (today it cancels -> immediate Free). With Phase B that becomes 14 days
  locked, then Free.

## Phase B test plan (dev + Stripe TEST only)

1. `scripts/dev-test-clock-customer.js`: a test-clock customer on a dev card
   custom company (writes `stripeCustomerId`). Add card 4242 -> charged today,
   Custom features appear. Advance the clock 1 month -> charged again same
   day of month.
2. Edit `monthlyPrice` in the console -> next charge shows the new amount, no
   proration. Advance -> new amount charged.
3. Card 4000000000000341, advance through retries: first failure -> red banner
   only; after retries -> `unpaid` -> website locked (owner redirected to
   Billing, admin without billing sees the lock screen, both see the Free
   date); apps still punch; adding an employee refused. Update card to 4242 ->
   invoice paid -> unlocked. Repeat and advance 14 days -> scheduled function
   cancels -> Free.
4. Cancel -> "ends on {date}"; advance past period end -> Free with picked
   employees deactivated.
5. Crescent Krewe (check-pay) and a normal Core/Pro company unchanged
   (picker, upgrade/downgrade, next charge, lock flow).
