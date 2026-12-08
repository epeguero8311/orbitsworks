"use client";

import { getTierByKey } from "@/lib/stripe/tiers";
import type { CompanyBilling } from "@/lib/hooks/useBillingPage";

// Current plan for a Free / Core / Pro company (custom plans keep
// CurrentPlanCard). Price comes from the company's own tier, so a
// grandfathered subscriber sees the old price they actually pay.

function sizeLine(company: CompanyBilling): string {
  const active = company.employeeCap === null ? "unlimited" : company.employeeCap;
  if (company.totalEmployeeCap == null) return `Up to ${active} active employees`;
  return `Up to ${active} active / ${company.totalEmployeeCap} total employees`;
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
  onCancelClick,
}: {
  company: CompanyBilling;
  isFreePlan: boolean;
  isPastDue: boolean;
  onCancelClick: () => void;
}) {
  const tier = getTierByKey(company.planTier);
  const isPro = tier?.product === "pro";
  const planName = isFreePlan ? "Free" : isPro ? "Pro" : tier ? "Core" : company.planTier;
  const price = isFreePlan ? "$0" : tier ? tier.priceLabel.replace(/\/mo$/, "") : null;
  const status = statusInfo(company.subscriptionStatus);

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
      {!isFreePlan && !isPastDue && (
        <button
          type="button"
          onClick={onCancelClick}
          className="mt-4 text-sm font-medium text-gray-600 hover:text-red-600 hover:underline"
        >
          Cancel subscription and return to the free plan
        </button>
      )}
    </div>
  );
}
