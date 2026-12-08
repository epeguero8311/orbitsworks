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
        busy={b.busy}
        onCancelClick={b.handleCancelClick}
        onResumeClick={b.handleResume}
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

// Custom plans (pay by check): only the current plan card - no plan picker,
// plan buttons, Cancel, payment method or promo code.
export function CustomPlanBillingSections({ b }: { b: CompanyLoaded }) {
  return (
    <div className="mx-auto mt-8 max-w-5xl space-y-6">
      <CurrentPlanSummaryCard
        company={b.company}
        isFreePlan={false}
        isPastDue={false}
        isCustomPlan
        onCancelClick={b.handleCancelClick}
      />
    </div>
  );
}
