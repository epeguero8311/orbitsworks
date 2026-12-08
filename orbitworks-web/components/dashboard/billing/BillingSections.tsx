"use client";

import type { useBillingPage } from "@/lib/hooks/useBillingPage";
import PaymentMethodCard from "@/components/dashboard/billing/PaymentMethodCard";
import PromoCodeCard from "@/components/dashboard/billing/PromoCodeCard";
import { PastDueBanner } from "@/components/dashboard/billing/PastDueBanner";
import { CurrentPlanSummaryCard } from "@/components/dashboard/billing/CurrentPlanSummaryCard";
import { PlansList } from "@/components/dashboard/billing/PlansList";

type Billing = ReturnType<typeof useBillingPage>;
type CompanyLoaded = Billing & { company: NonNullable<Billing["company"]> };

// Free / Core / Pro: Plans first, then current plan, payment, promo.
export function StandardBillingSections({ b }: { b: CompanyLoaded }) {
  return (
    <div className="mx-auto mt-8 max-w-5xl space-y-6">
      {(b.isPastDue || b.isUnpaid) && (
        <PastDueBanner
          busy={b.busy}
          onUpdatePaymentClick={b.handleUpdatePaymentClick}
          unpaid={b.isUnpaid}
          freeOn={b.freeOn}
        />
      )}

      <PlansList
        currentPlanTier={b.company.planTier}
        activeEmployeeCount={b.company.activeEmployeeCount}
        busy={b.busy}
        onTierClick={b.handleTierClick}
      />

      <CurrentPlanSummaryCard
        company={b.company}
        isFreePlan={b.isFreePlan}
        isPastDue={b.isPastDue}
        busy={b.busy}
        onCancelClick={b.handleCancelClick}
        onResumeClick={b.handleResume}
      />

      {/* Free companies have no subscription to bill, so no payment card. */}
      {!b.isFreePlan && (
        <PaymentMethodCard
          nextCharge={b.nextCharge}
          paymentMethod={b.paymentMethod}
          loading={b.paymentMethodLoading}
          error={b.paymentMethodError}
          busy={b.busy === "update-payment"}
          onUpdateClick={b.handleUpdatePaymentClick}
        />
      )}

      <PromoCodeCard
        pendingLabel={b.company.pendingPromotionCodeLabel}
        onApply={b.handleApplyPromo}
      />
    </div>
  );
}

// Custom plan charged to a card (docs/custom-card-plan.md, Phase B): no plan
// picker or promo code (the price is set per company). Before the first
// payment the card shows "Add card to start"; after it, the payment card
// (next charge), Cancel at period end and the failed-payment banner work
// like Core/Pro.
export function CardCustomPlanBillingSections({ b }: { b: CompanyLoaded }) {
  return (
    <div className="mx-auto mt-8 max-w-5xl space-y-6">
      {b.customStarted && (b.isPastDue || b.isUnpaid) && (
        <PastDueBanner
          busy={b.busy}
          onUpdatePaymentClick={b.handleUpdatePaymentClick}
          unpaid={b.isUnpaid}
          freeOn={b.freeOn}
        />
      )}

      <CurrentPlanSummaryCard
        company={b.company}
        isFreePlan={false}
        isPastDue={b.isPastDue}
        isCustomPlan
        isCardCustom
        customStarted={b.customStarted}
        customInterval={b.customInterval}
        busy={b.busy}
        onCancelClick={b.handleCancelClick}
        onResumeClick={b.handleResume}
        onStartClick={b.handleStartCustom}
      />

      {b.customStarted && (
        <PaymentMethodCard
          nextCharge={b.nextCharge}
          paymentMethod={b.paymentMethod}
          loading={b.paymentMethodLoading}
          error={b.paymentMethodError}
          busy={b.busy === "update-payment"}
          onUpdateClick={b.handleUpdatePaymentClick}
        />
      )}
    </div>
  );
}

// Custom plans paid by check: only the current plan card - no plan picker,
// plan buttons, Cancel, payment method or promo code.
export function CustomPlanBillingSections({ b }: { b: CompanyLoaded }) {
  return (
    <div className="mx-auto mt-8 max-w-5xl space-y-6">
      <CurrentPlanSummaryCard
        company={b.company}
        isFreePlan={false}
        isPastDue={false}
        isCustomPlan
        customInterval={b.customInterval}
        onCancelClick={b.handleCancelClick}
      />
    </div>
  );
}
