"use client";

import { useBillingPage } from "@/lib/hooks/useBillingPage";
import CheckoutModal from "@/components/dashboard/billing/CheckoutModal";
import DowngradeModal from "@/components/dashboard/billing/DowngradeModal";
import DeleteModal from "@/components/dashboard/billing/DeleteModal";
import { LoadingOverlay } from "@/components/dashboard/billing/LoadingOverlay";
import ConfirmModal from "@/components/dashboard/billing/ConfirmModal";
import UpdatePaymentModal from "@/components/dashboard/billing/UpdatePaymentModal";
import {
  CardCustomPlanBillingSections,
  CustomPlanBillingSections,
  StandardBillingSections,
} from "@/components/dashboard/billing/BillingSections";
import { Toast } from "@/components/Toast";
import { planChangeConfirmMessage } from "@/lib/stripe/planChange";
import { cancelStep1Message, cancelStep2Message, endsOnLabel } from "@/lib/stripe/cancelMessages";

export default function BillingPage() {
  const b = useBillingPage();

  return (
    <div>
      <h1 className="text-2xl font-semibold text-gray-950">Billing</h1>
      <p className="mt-1.5 text-sm text-gray-600">
        Manage your subscription and employee limits.
      </p>

      {b.loading ? (
        <p className="mt-8 text-sm text-gray-600">Loading...</p>
      ) : !b.company ? (
        <p className="mt-8 text-sm text-gray-600">
          {b.loadError || "Couldn't load billing info."}
        </p>
      ) : b.isCardCustom ? (
        <CardCustomPlanBillingSections b={{ ...b, company: b.company }} />
      ) : b.isCustomPlan ? (
        <CustomPlanBillingSections b={{ ...b, company: b.company }} />
      ) : (
        <StandardBillingSections b={{ ...b, company: b.company }} />
      )}

      {b.confirmStep === 1 && b.confirmAction?.type === "tier" && b.confirmTier && (
        <ConfirmModal
          title={`Switch to ${b.confirmTier.label}?`}
          message={
            b.isCancelPending
              ? "Your billing will change to this plan, and your pending cancellation will be removed. This is not final yet - you'll get one more chance to confirm."
              : "Your billing will change to this plan. This is not final yet - you'll get one more chance to confirm."
          }
          confirmLabel={b.previewLoading ? "Checking price..." : "Continue"}
          onCancel={b.handleCancelConfirm}
          onConfirm={b.handleConfirmStep1}
        />
      )}
      {b.confirmStep === 2 && b.confirmAction?.type === "tier" && b.confirmTier && b.confirmPreview && (
        <ConfirmModal
          title="Are you sure?"
          message={planChangeConfirmMessage(b.confirmPreview.kind, b.confirmTier.label, b.confirmPreview.newAmount)}
          confirmLabel="Yes, change my plan"
          isDanger
          onCancel={b.handleCancelConfirm}
          onConfirm={b.handleConfirmStep2}
        />
      )}

      {b.confirmStep === 1 && b.confirmAction?.type === "cancel" && (
        <ConfirmModal
          title="Cancel your subscription?"
          message={cancelStep1Message(b.cancelPreview)}
          confirmLabel="Continue"
          onCancel={b.handleCancelConfirm}
          onConfirm={b.handleConfirmStep1}
        />
      )}
      {b.confirmStep === 2 && b.confirmAction?.type === "cancel" && (
        <ConfirmModal
          title="Are you sure?"
          message={cancelStep2Message(b.cancelPreview, b.company?.activeEmployeeCount ?? 0)}
          confirmLabel={b.cancelPreview?.immediate ? "Yes, cancel my plan" : "Yes, cancel at the end of this period"}
          isDanger
          onCancel={b.handleCancelConfirm}
          onConfirm={b.handleConfirmStep2}
        />
      )}

      {b.clientSecret && (
        <CheckoutModal
          clientSecret={b.clientSecret}
          onClose={b.handleCheckoutClose}
          onSuccess={b.handleCheckoutSuccess}
          {...(b.busy === "custom-start"
            ? { title: "Start your custom plan", submitLabel: "Add card and pay" }
            : {})}
        />
      )}

      {b.setupClientSecret && (
        <UpdatePaymentModal
          clientSecret={b.setupClientSecret}
          onClose={b.handleUpdatePaymentClose}
          onSuccess={b.handleUpdatePaymentSuccess}
        />
      )}

      {b.pendingDowngrade && (
        <DowngradeModal
          requiredCount={b.pendingDowngrade.requiredCount}
          employees={b.pendingDowngrade.employees}
          isSubmitting={b.isDeactivating}
          mode={b.pendingDowngrade.action === "cancel" ? "periodEnd" : "now"}
          endsOnLabel={endsOnLabel(b.cancelPreview?.periodEndMs ?? null)}
          onCancel={b.handleCancelDowngrade}
          onConfirm={b.handleConfirmDowngrade}
        />
      )}

      {b.pendingDeletion && (
        <DeleteModal
          requiredCount={b.pendingDeletion.requiredCount}
          employees={b.pendingDeletion.employees}
          isSubmitting={b.isDeleting}
          onCancel={b.handleCancelDeletion}
          onConfirm={b.handleConfirmDeletion}
        />
      )}

      {b.overlayMessage && <LoadingOverlay message={b.overlayMessage} />}

      <Toast
        visible={!!b.toast}
        message={b.toast?.message ?? ""}
        variant={b.toast?.variant ?? "error"}
        onClose={b.dismissToast}
      />
    </div>
  );
}
