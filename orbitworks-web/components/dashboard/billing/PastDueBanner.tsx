"use client";

// Shown above the plan details whenever the last payment failed. unpaid
// (Phase B): Stripe's retries are exhausted - the rest of the website is
// locked and the account moves to Free on freeOn unless the card is updated
// (update-payment-method pays the open invoice, which unlocks it).
export function PastDueBanner({
  busy,
  onUpdatePaymentClick,
  unpaid = false,
  freeOn = null,
}: {
  busy: string | null;
  onUpdatePaymentClick: () => void;
  unpaid?: boolean;
  freeOn?: Date | null;
}) {
  const freeDate = freeOn?.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-6">
      <h2 className="text-base font-semibold text-red-900">
        {unpaid ? "Your account is locked for an unpaid bill" : "Your last payment failed"}
      </h2>
      <p className="mt-1.5 text-sm text-red-800">
        {unpaid
          ? `We couldn't charge your card after several tries. Update your payment method to pay the bill and unlock your account. Your employees can still clock in with the app.${
              freeDate ? ` Your account will be moved to Free on ${freeDate}.` : ""
            }`
          : "Update your payment method to keep adding employees and stay on your current plan."}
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
