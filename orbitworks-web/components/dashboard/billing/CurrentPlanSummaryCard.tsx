"use client";

import { getTierByKey, isProPlan } from "@/lib/stripe/tiers";
import type { CompanyBilling } from "@/lib/hooks/useBillingPage";

// Current plan for every company: Free / Core / Pro, and Custom
// (isCustomPlanCompany - pays by check, no Stripe subscription). Price comes
// from the company's own tier, so a grandfathered subscriber sees the old
// price they actually pay; a custom plan shows customPlan.monthlyPrice (set
// by hand in Firestore) or no price at all.

function sizeLine(company: CompanyBilling): string {
  const active = company.employeeCap === null ? "unlimited" : company.employeeCap;
  if (company.totalEmployeeCap == null) return `Up to ${active} active employees`;
  return `Up to ${active} active / ${company.totalEmployeeCap} total employees`;
}

function formatMonthly(amount: number): string {
  const digits = Number.isInteger(amount) ? 0 : 2;
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: 2 })}`;
}

function customMonthlyPrice(company: CompanyBilling): string | null {
  const v = company.customPlan?.monthlyPrice;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? formatMonthly(v) : null;
}

export function formatDate(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function statusInfo(status: string): { label: string; dot: string } {
  if (status === "active" || status === "trialing") return { label: "Active", dot: "bg-green-500" };
  if (status === "past_due") return { label: "Payment failed", dot: "bg-red-500" };
  const label = status ? status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ") : "Unknown";
  return { label, dot: "bg-gray-400" };
}

export function CurrentPlanSummaryCard({
  company,
  isFreePlan,
  isPastDue,
  isCustomPlan = false,
  busy = null,
  onCancelClick,
  onResumeClick,
}: {
  company: CompanyBilling;
  isFreePlan: boolean;
  isPastDue: boolean;
  isCustomPlan?: boolean;
  busy?: string | null;
  onCancelClick: () => void;
  onResumeClick?: () => void;
}) {
  const tier = getTierByKey(company.planTier);
  // Same rule as the feature gates (isProPlan): a custom plan on a pro_ key
  // gets Pro features, so it gets the Pro pill too.
  const isPro = isProPlan(company.planTier);
  const planName = isCustomPlan
    ? "Custom"
    : isFreePlan
    ? "Free"
    : isPro
    ? "Pro"
    : tier
    ? "Core"
    : company.planTier;
  const price = isCustomPlan
    ? customMonthlyPrice(company)
    : isFreePlan ? "$0" : tier ? tier.priceLabel.replace(/\/mo$/, "") : null;
  // Cancel at period end (Phase A): the plan runs until cancelAt.
  const isCancelPending = !isCustomPlan && !isFreePlan && company.cancelAtPeriodEnd === true;
  const endsOn = isCancelPending && company.cancelAt ? formatDate(company.cancelAt.toDate()) : null;
  const status = isCustomPlan
    ? { label: "Active", dot: "bg-green-500" }
    : isCancelPending
    ? { label: endsOn ? `Ends on ${endsOn}` : "Ending at the end of this billing period", dot: "bg-amber-500" }
    : statusInfo(company.subscriptionStatus);

  const cap = company.employeeCap;
  const used = company.activeEmployeeCount;
  const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  const over = cap !== null && used > cap;

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6">
      <p className="text-[11px] font-semibold tracking-wider text-gray-500">CURRENT PLAN</p>

      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-gray-950">{planName}</h2>
            {isPro && (
              <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
                Pro
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm text-gray-600">{sizeLine(company)}</p>
          <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-gray-700">
            <span className={`h-2 w-2 rounded-full ${status.dot}`} />
            {status.label}
          </p>
        </div>

        {price && (
          <p className="text-2xl font-semibold text-gray-950">
            {price}
            <span className="ml-0.5 text-sm font-normal text-gray-600">/mo</span>
          </p>
        )}
      </div>

      {cap !== null && (
        <div className="mt-5">
          <div className="flex items-center justify-between text-xs text-gray-600">
            <span>
              {used} of {cap} active employees
            </span>
            <span>{pct}%</span>
          </div>
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-gray-100">
            <div
              className={`h-full rounded-full ${over ? "bg-red-500" : "bg-accent"}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {isFreePlan && (
        <p className="mt-4 rounded-lg bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent">
          You&apos;re on the free plan. Pick a plan above once you need more than 8 employees.
        </p>
      )}
      {isCancelPending && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-50 px-3.5 py-3">
          <p className="text-sm text-amber-900">
            Your plan ends on {endsOn ?? "the last day of this billing period"}. You won&apos;t be
            charged again, and your company moves to the free plan then.
          </p>
          {onResumeClick && (
            <button
              type="button"
              disabled={busy === "resume"}
              onClick={onResumeClick}
              className="rounded-lg border border-accent bg-white px-4 py-2 text-sm font-medium text-accent transition-colors hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === "resume" ? "Loading..." : "Keep my subscription"}
            </button>
          )}
        </div>
      )}
      {!isFreePlan && !isPastDue && !isCustomPlan && !isCancelPending && (
        <button
          type="button"
          disabled={busy === "cancel-preview"}
          onClick={onCancelClick}
          className="mt-4 text-sm font-medium text-gray-600 hover:text-red-600 hover:underline disabled:opacity-60"
        >
          {busy === "cancel-preview" ? "Loading..." : "Cancel subscription and return to the free plan"}
        </button>
      )}
    </div>
  );
}
