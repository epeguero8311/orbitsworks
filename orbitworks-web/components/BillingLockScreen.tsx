"use client";

import { Lock } from "lucide-react";

// docs/custom-card-plan.md Phase B: shown instead of every dashboard page
// while the company's subscription is unpaid, to people who can't use
// Billing (they can't fix it). Owners / Full access / Billing permission are
// sent to Billing instead (app/dashboard/layout.tsx). The mobile apps keep
// working - this is the website only.
export function BillingLockScreen({ freeOn }: { freeOn: Date | null }) {
  const freeDate = freeOn?.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-gray-200 bg-white p-8 text-center">
      <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-red-50">
        <Lock className="h-5 w-5 text-red-600" />
      </span>
      <h1 className="mt-4 text-base font-semibold text-gray-950">Something&apos;s wrong with billing</h1>
      <p className="mt-2 text-sm text-gray-600">
        Contact your account owner. Your employees can still clock in with the app.
      </p>
      {freeDate && (
        <p className="mt-3 text-sm font-medium text-red-700">Your account will be moved to Free on {freeDate}.</p>
      )}
    </div>
  );
}
