"use client";

// Shown above the plan details whenever the last payment failed.
export function PastDueBanner({
  busy,
  onUpdatePaymentClick,
}: {
  busy: string | null;
  onUpdatePaymentClick: () => void;
}) {
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-6">
      <h2 className="text-base font-semibold text-red-900">
        Your last payment failed
      </h2>
      <p className="mt-1.5 text-sm text-red-800">
        Update your payment method to keep adding employees and stay
        on your current plan.
      </p>
      <button
        type="button"
        disabled={busy === "update-payment"}
        onClick={onUpdatePaymentClick}
        className="mt-4 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-60"
      >
        {busy === "update-payment" ? "Loading..." : "Update payment method"}
      </button>
    </div>
  );
}
