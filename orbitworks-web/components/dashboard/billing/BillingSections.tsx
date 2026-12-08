"use client";

import { formatTierLabel, type useBillingPage } from "@/lib/hooks/useBillingPage";
import PaymentMethodCard from "@/components/dashboard/billing/PaymentMethodCard";
import PromoCodeCard from "@/components/dashboard/billing/PromoCodeCard";
import { CurrentPlanCard, PastDueBanner } from "@/components/dashboard/billing/CurrentPlanCard";
import { CurrentPlanSummaryCard } from "@/components/dashboard/billing/CurrentPlanSummaryCard";
import { PlansList } from "@/components/dashboard/billing/PlansList";

type Billing = ReturnType<typeof useBillingPage>;
type CompanyLoaded = Billing & { company: NonNullable<Billing["company"]> };

// Free / Core / Pro: Plans first, then current plan, payment, promo.
export function StandardBillingSections({ b }: { b: CompanyLoaded }) {
  return (
    <div className="mx-auto mt-8 max-w-5xl space-y-6">
      {b.isPastDue && (
        <PastDueBanner busy={b.busy} onUpdatePaymentClick={b.handleUpdatePaymentClick} />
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
        onCancelClick={b.handleCancelClick}
      />

      {/* Free companies have no subscription to bill, so no payment card. */}
      {!b.isFreePlan && (
        <PaymentMethodCard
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

// Custom plans: the layout they had before the Billing redesign, unchanged.
export function CustomPlanBillingSections({ b }: { b: CompanyLoaded }) {
  return (
    <>
      <div className="mx-auto mt-8 max-w-2xl space-y-6">
        <CurrentPlanCard
          company={b.company}
          isFreePlan={b.isFreePlan}
          isPastDue={b.isPastDue}
          isCustomPlan={b.isCustomPlan}
          planLabel={formatTierLabel(b.company.planTier)}
          busy={b.busy}
          onUpdatePaymentClick={b.handleUpdatePaymentClick}
          onCancelClick={b.handleCancelClick}
        />

        <PaymentMethodCard
          paymentMethod={b.paymentMethod}
          loading={b.paymentMethodLoading}
          error={b.paymentMethodError}
          busy={b.busy === "update-payment"}
          onUpdateClick={b.handleUpdatePaymentClick}
        />
      </div>

      <div className="mx-auto mt-6 max-w-2xl">
        <PlansList
          currentPlanTier={b.company.planTier}
          activeEmployeeCount={b.company.activeEmployeeCount}
          isCustomPlan
          busy={b.busy}
          onTierClick={b.handleTierClick}
        />
      </div>
    </>
  );
}
