"use client";

import { useEffect, useState } from "react";
import {
  doc,
  getDoc,
  collection,
  query,
  where,
  orderBy,
  getDocs,
  type Timestamp,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, auth, functions } from "@/lib/firebase";
import { authedFetch } from "@/lib/authedFetch";
import { useAuth } from "@/lib/AuthContext";
import { PRICE_TIERS, getTierByKey, isCustomPlanCompany } from "@/lib/stripe/tiers";
import { isCardCustomPlan, customPlanInterval, type CustomPlanDoc } from "@/lib/stripe/customPlan";
import { unpaidFreeDate } from "@/lib/stripe/billingStatus";
import { usePaymentMethod } from "@/lib/hooks/usePaymentMethod";
import type { PlanChangeKind } from "@/lib/stripe/planChange";
import { ToastVariant } from "@/components/Toast";
import { BulkPartialError, realFailures } from "@/lib/bulkResult";

const FREE_CAP = 8;

export type CompanyBilling = {
  planTier: string;
  employeeCap: number | null;
  activeEmployeeCount: number;
  totalEmployeeCap: number | null;
  totalEmployeeCount: number;
  subscriptionStatus: string;
  stripeSubscriptionId?: string | null;
  pendingPromotionCodeLabel?: string | null;
  // Custom plans (lib/stripe/customPlan.ts): set by hand in the Firestore
  // console, never written by the app. billing "card" = charged to a card
  // on file (Phase B); missing / "check" = pays by check.
  customPlan?: CustomPlanDoc | null;
  // Next charge (all paid plans, server-only - Stripe webhook).
  currentPeriodEnd?: Timestamp | null;
  nextChargeAt?: Timestamp | null;
  nextChargeAmount?: number | null; // cents
  // When Stripe marked the subscription unpaid (server-only). The account
  // moves to Free 14 days later (functions cancelLongUnpaid).
  unpaidSince?: Timestamp | null;
  stripeCustomerId?: string | null;
  // Cancel at period end (server-only, written by the Stripe webhook and the
  // cancel/resume routes). cancelAt = when the plan ends (Stripe cancel_at).
  cancelAtPeriodEnd?: boolean;
  cancelAt?: Timestamp | null;
  pendingCancel?: { deactivateEmployeeIds?: string[] } | null;
};

type EmployeeLite = {
  id: string;
  name: string;
  isSupervisor?: boolean;
  isAdmin?: boolean;
  appAccess?: boolean;
  active?: boolean;
};

type PendingDowngrade = {
  action: "tier" | "cancel";
  tierKey: string | null;
  requiredCount: number;
  employees: EmployeeLite[];
};

type PendingDeletion = {
  tierKey: string;
  requiredCount: number;
  employees: EmployeeLite[];
};

type ConfirmAction =
  | { type: "tier"; tierKey: string }
  | { type: "cancel" }
  | null;

export function formatTierLabel(planTier: string): string {
  if (planTier === "free") return "Free plan (up to 8 employees)";
  if (planTier === "custom") return "Custom plan";
  const tier = getTierByKey(planTier);
  if (!tier) return planTier;
  const productLabel = tier.product === "pro" ? "Pro" : "Core";
  return `${productLabel} - ${tier.label}`;
}

// A plan change has landed once the webhook wrote the new planTier and (Phase
// A) cleared any pending cancel - a plan change always keeps the subscription.
function planChangeLanded(c: CompanyBilling, tierKey: string): boolean {
  return c.planTier === tierKey && c.cancelAtPeriodEnd !== true;
}

export function useBillingPage() {
  const { userData } = useAuth();
  const [loading, setLoading] = useState(true);
  const [company, setCompany] = useState<CompanyBilling | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [setupClientSecret, setSetupClientSecret] = useState<string | null>(null);
  const [pendingDowngrade, setPendingDowngrade] = useState<PendingDowngrade | null>(null);
  const [isDeactivating, setIsDeactivating] = useState(false);
  const [pendingDeletion, setPendingDeletion] = useState<PendingDeletion | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmStep, setConfirmStep] = useState<0 | 1 | 2>(0);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  // From /api/stripe/plan-change-preview between the two confirm steps, so
  // step 2 says exactly how this switch is billed (charged now vs credited).
  const [confirmPreview, setConfirmPreview] = useState<{ kind: PlanChangeKind; newAmount: number } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  // From /api/stripe/cancel-preview when Cancel is clicked: when the plan
  // would end (periodEndMs), or immediate when no paid period is running.
  const [cancelPreview, setCancelPreview] = useState<{ immediate: boolean; periodEndMs: number | null } | null>(null);
  const [toast, setToast] = useState<{ message: string; variant: ToastVariant } | null>(null);
  // Drives the full-screen dimmed overlay shown while a plan change is
  // actually being committed (Stripe call + the webhook-driven Firestore
  // update that follows it) - not shown while a modal needs the admin's
  // input (picking who to deactivate/delete), only during the "just wait"
  // stretches either side of that.
  const [overlayMessage, setOverlayMessage] = useState<string | null>(null);

  function showToast(message: string, variant: ToastVariant = "error") {
    setToast({ message, variant });
  }

  function dismissToast() {
    setToast(null);
  }

  const {
    paymentMethod,
    loading: paymentMethodLoading,
    error: paymentMethodError,
    reload: reloadPaymentMethod,
  } = usePaymentMethod(userData?.companyId);

  async function loadCompany(): Promise<CompanyBilling | null> {
    if (!userData?.companyId) return null;
    try {
      const snap = await getDoc(doc(db, "companies", userData.companyId));
      if (snap.exists()) {
        const data = snap.data() as CompanyBilling;
        setCompany(data);
        return data;
      }
      return null;
    } catch (err) {
      console.error("Load billing error:", err);
      setLoadError("Couldn't load billing info.");
      return null;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loadCompany only sets state after await getDoc, never synchronously.
    loadCompany();
  }, [userData?.companyId]);

  // Fire-and-forget refresh for things with no specific predicate to wait
  // on (e.g. payment method changes) - unlike waitForCompanyUpdate below,
  // nothing blocks on this finishing.
  function pollForUpdate() {
    let attempts = 0;
    const maxAttempts = 6;
    const poll = setInterval(async () => {
      attempts++;
      await loadCompany();
      if (attempts >= maxAttempts) clearInterval(poll);
    }, 1500);
  }

  // Stripe's subscription webhook lands asynchronously after the API call
  // that triggers it returns, so the Firestore doc doesn't reflect a plan
  // change the instant checkout/cancel succeeds. This polls until the
  // predicate is true (or gives up after ~30s) so the loading overlay
  // stays up for exactly as long as that real wait takes, instead of the
  // UI flashing stale plan data while a fixed-delay poll catches up.
  // Returns whether the predicate was actually satisfied - callers must
  // check this instead of assuming success, since Stripe's webhook not
  // landing (wrong API key mode, misconfigured endpoint, etc.) looks
  // identical to "still processing" until this gives up.
  async function waitForCompanyUpdate(
    predicate: (c: CompanyBilling) => boolean,
    maxAttempts = 15,
    intervalMs = 2000
  ): Promise<boolean> {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const data = await loadCompany();
      if (data && predicate(data)) return true;
      if (attempt < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    }
    return false;
  }

  async function startCheckout(tierKey: string) {
    if (!auth.currentUser) return;
    setBusy(tierKey);
    setOverlayMessage("Updating your plan...");

    try {
      const res = await authedFetch("/api/stripe/create-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tierKey }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Something went wrong.");
      }

      if (data.clientSecret) {
        // Hands off to CheckoutModal's own UI (3D Secure confirmation) -
        // busy stays set (cleared by handleCheckoutClose/Success) so the
        // plan button stays disabled while that modal is open.
        setOverlayMessage(null);
        setClientSecret(data.clientSecret);
      } else {
        const landed = await waitForCompanyUpdate((c) => planChangeLanded(c, tierKey));
        reloadPaymentMethod();
        setBusy(null);
        setOverlayMessage(null);
        if (landed) {
          showToast("Plan updated.", "success");
        } else {
          showToast(
            "Your plan change is still processing. Refresh in a moment to confirm it went through.",
            "error"
          );
        }
      }
    } catch (err) {
      console.error("Checkout error:", err);
      showToast((err as { message?: string } | null)?.message || "Couldn't start checkout. Try again.", "error");
      setBusy(null);
      setOverlayMessage(null);
    }
  }

  // Cancel at period end (docs/custom-card-plan.md, Phase A): Stripe keeps
  // the plan until the paid period ends; deactivateEmployeeIds are saved
  // and applied by the webhook then. immediate = no paid period running
  // (the route cancels right away, as before).
  async function startCancel(deactivateEmployeeIds: string[]) {
    if (!auth.currentUser) return;
    setBusy("cancel");
    setOverlayMessage("Canceling your subscription...");

    try {
      const res = await authedFetch("/api/stripe/cancel-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deactivateEmployeeIds }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Something went wrong.");
      }
      const immediate = data.immediate === true;
      const landed = await waitForCompanyUpdate((c) =>
        immediate ? c.planTier === "free" : c.cancelAtPeriodEnd === true
      );
      setBusy(null);
      setOverlayMessage(null);
      if (landed) {
        showToast(
          immediate ? "Subscription canceled." : "Canceled. You keep your plan until the end of this billing period.",
          "success"
        );
      } else {
        showToast(
          "Your cancellation is still processing. Refresh in a moment to confirm it went through.",
          "error"
        );
      }
    } catch (err) {
      console.error("Cancel error:", err);
      showToast((err as { message?: string } | null)?.message || "Couldn't cancel your subscription. Try again.", "error");
      setBusy(null);
      setOverlayMessage(null);
    }
  }

  async function loadEmployeesForDowngrade(): Promise<EmployeeLite[]> {
    if (!userData?.companyId) return [];
    const employeesRef = collection(db, "companies", userData.companyId, "employees");
    const q = query(employeesRef, where("active", "==", true), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    // Task 5 (K8): kiosk records never count toward a cap, so they are never
    // offered for deactivation/deletion to fit one.
    return snap.docs.filter((d) => d.get("kiosk") !== true).map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: (data.name as string) ?? "Unnamed",
        isSupervisor: !!data.isSupervisor,
        isAdmin: !!data.isAdmin,
        appAccess: data.appAccess === true,
        active: true,
      };
    });
  }

  // Deletion is always the last step, after any deactivation already ran -
  // restricted to inactive records only, since by this point whichever
  // employees needed deactivating to fix the active-cap overage already
  // are inactive and are fair game to delete to fix the total-cap overage.
  async function loadEmployeesForDeletion(): Promise<EmployeeLite[]> {
    if (!userData?.companyId) return [];
    const employeesRef = collection(db, "companies", userData.companyId, "employees");
    const q = query(employeesRef, where("active", "==", false), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    // Task 5 (K8): kiosk records never count toward a cap, so they are never
    // offered for deactivation/deletion to fit one.
    return snap.docs.filter((d) => d.get("kiosk") !== true).map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: (data.name as string) ?? "Unnamed",
        isSupervisor: !!data.isSupervisor,
        isAdmin: !!data.isAdmin,
        appAccess: data.appAccess === true,
        active: false,
      };
    });
  }

  // Second gate, run once the active-cap dimension (if any) is already
  // satisfied - deactivating never changes totalEmployeeCount, so this
  // only ever needs to ask the admin to delete records, never deactivate.
  async function checkTotalCapAndProceed(
    tierKey: string,
    tier: ReturnType<typeof PRICE_TIERS.find>,
    totalCount: number
  ) {
    if (tier && tier.totalCap !== null && tier.totalCap < totalCount) {
      const totalCap = tier.totalCap;
      setOverlayMessage("Checking your employee records...");
      try {
        const employees = await loadEmployeesForDeletion();
        setPendingDeletion({
          tierKey,
          requiredCount: totalCount - totalCap,
          employees,
        });
      } catch (err) {
        console.error("Load employees for deletion error:", err);
        showToast("Couldn't load your employee list. Try again.", "error");
      } finally {
        setOverlayMessage(null);
      }
      return;
    }

    await startCheckout(tierKey);
  }

  // First gate: active-cap overage, fixed by deactivating employees. Runs
  // before checkTotalCapAndProceed since deactivating can free up records
  // for the delete step to target (deactivated employees becoming
  // eligible to delete), not the other way around.
  async function checkActiveCapAndProceed(
    tierKey: string,
    tier: ReturnType<typeof PRICE_TIERS.find>,
    activeCount: number
  ) {
    const isDowngradeBelowCap =
      tier && tier.employeeCap !== null && tier.employeeCap < activeCount;

    if (isDowngradeBelowCap && tier) {
      setOverlayMessage("Checking your employees...");
      try {
        const employees = await loadEmployeesForDowngrade();
        setPendingDowngrade({
          action: "tier",
          tierKey,
          requiredCount: activeCount - tier.employeeCap,
          employees,
        });
      } catch (err) {
        console.error("Load employees for downgrade error:", err);
        showToast("Couldn't load your employee list. Try again.", "error");
      } finally {
        setOverlayMessage(null);
      }
      return;
    }

    await checkTotalCapAndProceed(tierKey, tier, company?.totalEmployeeCount ?? 0);
  }

  async function proceedWithTierChange(tierKey: string) {
    if (!company) return;
    const tier = PRICE_TIERS.find((t) => t.key === tierKey);
    await checkActiveCapAndProceed(tierKey, tier, company.activeEmployeeCount);
  }

  // Over the free cap: the admin picks who to deactivate when the plan ends
  // (DowngradeModal in period-end mode - nothing is deactivated now).
  async function proceedWithCancel() {
    if (!company) return;
    if (cancelPreview?.immediate || company.activeEmployeeCount <= FREE_CAP) {
      await startCancel([]);
      return;
    }
    setOverlayMessage("Checking your employees...");
    let employees: EmployeeLite[];
    try {
      employees = await loadEmployeesForDowngrade();
    } catch (err) {
      console.error("Load employees for cancel error:", err);
      showToast("Couldn't load your employee list. Try again.", "error");
      setOverlayMessage(null);
      return;
    }
    setOverlayMessage(null);
    // Kiosk records never count toward a cap (loadEmployeesForDowngrade
    // already leaves them out), so the count comes from the real list.
    const requiredCount = employees.length - FREE_CAP;
    if (requiredCount <= 0) {
      await startCancel([]);
      return;
    }
    setPendingDowngrade({ action: "cancel", tierKey: null, requiredCount, employees });
  }

  // "Keep my subscription": undoes a pending cancel at period end.
  async function handleResume() {
    if (!auth.currentUser) return;
    setBusy("resume");
    setOverlayMessage("Keeping your subscription...");
    try {
      const res = await authedFetch("/api/stripe/resume-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      const landed = await waitForCompanyUpdate((c) => c.cancelAtPeriodEnd !== true && !c.pendingCancel);
      if (landed) {
        showToast("Your subscription will continue.", "success");
      } else {
        showToast("Still processing. Refresh in a moment to confirm it went through.", "error");
      }
    } catch (err) {
      console.error("Resume error:", err);
      showToast((err as { message?: string } | null)?.message || "Couldn't keep your subscription. Try again.", "error");
    } finally {
      setBusy(null);
      setOverlayMessage(null);
    }
  }

  function handleTierClick(tierKey: string) {
    setConfirmPreview(null);
    setConfirmAction({ type: "tier", tierKey });
    setConfirmStep(1);
  }

  async function handleCancelClick() {
    if (!auth.currentUser || busy) return;
    setBusy("cancel-preview");
    try {
      const res = await authedFetch("/api/stripe/cancel-preview");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      setCancelPreview({
        immediate: data.immediate === true,
        periodEndMs: typeof data.periodEndMs === "number" ? data.periodEndMs : null,
      });
      setConfirmAction({ type: "cancel" });
      setConfirmStep(1);
    } catch (err) {
      console.error("Cancel preview error:", err);
      showToast((err as { message?: string } | null)?.message || "Couldn't check your billing period. Try again.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmStep1() {
    if (confirmAction?.type !== "tier") {
      setConfirmStep(2);
      return;
    }
    if (previewLoading) return;
    setPreviewLoading(true);
    try {
      const res = await authedFetch("/api/stripe/plan-change-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tierKey: confirmAction.tierKey }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      setConfirmPreview({ kind: data.kind, newAmount: data.newAmount });
      setConfirmStep(2);
    } catch (err) {
      console.error("Plan change preview error:", err);
      showToast((err as { message?: string } | null)?.message || "Couldn't check this plan's price. Try again.", "error");
      setConfirmStep(0);
      setConfirmAction(null);
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleConfirmStep2() {
    const action = confirmAction;
    setConfirmStep(0);
    setConfirmAction(null);
    setConfirmPreview(null);
    if (!action) return;

    if (action.type === "tier") {
      await proceedWithTierChange(action.tierKey);
    } else {
      await proceedWithCancel();
    }
  }

  function handleCancelConfirm() {
    setConfirmStep(0);
    setConfirmAction(null);
    setConfirmPreview(null);
  }

  async function handleConfirmDowngrade(selectedIds: string[]) {
    if (!pendingDowngrade || !userData?.companyId) return;

    // Cancel at period end: the picks are saved with the cancel and applied
    // when the plan ends - nobody is deactivated now.
    if (pendingDowngrade.action === "cancel") {
      setPendingDowngrade(null);
      await startCancel(selectedIds);
      return;
    }

    setIsDeactivating(true);

    try {
      const deactivateEmployeesBulk = httpsCallable(functions, "deactivateEmployeesBulk");
      const res = await deactivateEmployeesBulk({ employeeIds: selectedIds });
      // Audit 12/02: a row that failed stops the plan change (the count
      // the plan checks would still be too high).
      const failed = realFailures(res.data);
      if (failed.length > 0) throw new BulkPartialError(failed);

      const { action, tierKey } = pendingDowngrade;
      setPendingDowngrade(null);

      if (action === "tier" && tierKey) {
        const tier = PRICE_TIERS.find((t) => t.key === tierKey);
        await checkTotalCapAndProceed(tierKey, tier, company?.totalEmployeeCount ?? 0);
      }
    } catch (err) {
      console.error("Deactivate employees error:", err);
      showToast("Couldn't update employees. Try again.", "error");
    } finally {
      setIsDeactivating(false);
    }
  }

  function handleCancelDowngrade() {
    setPendingDowngrade(null);
  }

  async function handleConfirmDeletion(selectedIds: string[]) {
    if (!pendingDeletion) return;
    setIsDeleting(true);

    try {
      const deleteEmployeesBulk = httpsCallable(functions, "deleteEmployeesBulk");
      const res = await deleteEmployeesBulk({ employeeIds: selectedIds });
      const failed = realFailures(res.data);
      if (failed.length > 0) throw new BulkPartialError(failed);

      const { tierKey } = pendingDeletion;
      setPendingDeletion(null);

      // deleteEmployeesBulk only deletes the docs - totalEmployeeCount is
      // decremented by the separate onEmployeeWrite trigger, which can lag
      // behind. Wait for it to land before checkout, otherwise
      // create-subscription's server-side totalCap backstop can read the
      // pre-delete count and reject a switch that should now be valid.
      const tier = PRICE_TIERS.find((t) => t.key === tierKey);
      if (tier && tier.totalCap !== null) {
        const totalCap = tier.totalCap;
        setOverlayMessage("Finishing up...");
        await waitForCompanyUpdate((c) => c.totalEmployeeCount <= totalCap, 10, 1000);
      }

      await startCheckout(tierKey);
    } catch (err) {
      console.error("Delete employees error:", err);
      showToast("Couldn't delete employee records. Try again.", "error");
    } finally {
      setIsDeleting(false);
    }
  }

  function handleCancelDeletion() {
    setPendingDeletion(null);
  }

  // Custom card plan (Phase B): "Add card to start" - the route reads the
  // price from Firestore only; the card form charges it (CheckoutModal).
  async function handleStartCustom() {
    if (!auth.currentUser || busy) return;
    setBusy("custom-start");
    try {
      const res = await authedFetch("/api/stripe/create-custom-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      if (!data.clientSecret) throw new Error("Couldn't start the card form. Try again.");
      // busy stays "custom-start" while the card form is open.
      setClientSecret(data.clientSecret);
    } catch (err) {
      console.error("Start custom plan error:", err);
      showToast((err as { message?: string } | null)?.message || "Couldn't start your plan. Try again.", "error");
      setBusy(null);
    }
  }

  function handleCheckoutClose() {
    setClientSecret(null);
    setBusy(null);
  }

  async function handleCheckoutSuccess() {
    const tierKey = busy;
    setClientSecret(null);
    // The card used at checkout is now on file - show it without a reload.
    reloadPaymentMethod();
    if (tierKey === "custom-start") {
      setOverlayMessage("Starting your plan...");
      const started = await waitForCompanyUpdate((c) => c.planTier !== "free" && c.subscriptionStatus === "active");
      setBusy(null);
      setOverlayMessage(null);
      showToast(
        started ? "Your custom plan is active." : "Your payment is still processing. Refresh in a moment to confirm it went through.",
        started ? "success" : "error"
      );
      return;
    }
    setOverlayMessage("Updating your plan...");
    const landed = tierKey
      ? await waitForCompanyUpdate((c) => planChangeLanded(c, tierKey))
      : true;
    setBusy(null);
    setOverlayMessage(null);
    if (landed) {
      showToast("Plan updated.", "success");
    } else {
      showToast(
        "Your plan change is still processing. Refresh in a moment to confirm it went through.",
        "error"
      );
    }
  }

  async function handleUpdatePaymentClick() {
    if (!auth.currentUser) return;
    setBusy("update-payment");

    try {
      const res = await authedFetch("/api/stripe/create-setup-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Something went wrong.");
      }
      setSetupClientSecret(data.clientSecret);
    } catch (err) {
      console.error("Create setup intent error:", err);
      showToast((err as { message?: string } | null)?.message || "Couldn't start payment update. Try again.", "error");
    } finally {
      setBusy(null);
    }
  }

  function handleUpdatePaymentClose() {
    setSetupClientSecret(null);
  }

  function handleUpdatePaymentSuccess() {
    setSetupClientSecret(null);
    showToast("Payment method updated.", "success");
    pollForUpdate();
    reloadPaymentMethod();
  }

  async function handleApplyPromo(code: string) {
    if (!auth.currentUser) throw new Error("Not signed in.");
    const res = await authedFetch("/api/stripe/apply-promo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Something went wrong.");
    }
    await loadCompany();
  }

  const isFreePlan = company?.planTier === "free";
  const isPastDue = company?.subscriptionStatus === "past_due";
  // Phase B: retries exhausted. The rest of the website is locked; the
  // account moves to Free on freeOn.
  const isUnpaid = company?.subscriptionStatus === "unpaid";
  const freeOn = isUnpaid ? unpaidFreeDate(company?.unpaidSince?.toMillis() ?? null) : null;
  const isCustomPlan = isCustomPlanCompany(company);
  const isCardCustom = isCardCustomPlan(company);
  // A card custom plan runs once its first payment landed (planTier set by
  // the webhook); before that the company is still Free.
  const customStarted = isCardCustom && !!company && company.planTier !== "free" && !!company.stripeSubscriptionId;
  const nextCharge =
    company?.nextChargeAt && typeof company.nextChargeAmount === "number"
      ? { at: company.nextChargeAt.toDate(), amountCents: company.nextChargeAmount }
      : null;
  const confirmTier =
    confirmAction?.type === "tier"
      ? PRICE_TIERS.find((t) => t.key === confirmAction.tierKey)
      : null;

  return {
    loading,
    company,
    loadError,
    busy,
    clientSecret,
    setupClientSecret,
    pendingDowngrade,
    isDeactivating,
    pendingDeletion,
    isDeleting,
    overlayMessage,
    confirmStep,
    confirmAction,
    confirmTier,
    confirmPreview,
    previewLoading,
    cancelPreview,
    isCancelPending: company?.cancelAtPeriodEnd === true,
    toast,
    dismissToast,
    paymentMethod,
    paymentMethodLoading,
    paymentMethodError,
    isFreePlan,
    isPastDue,
    isCustomPlan,
    isCardCustom,
    customStarted,
    customInterval: customPlanInterval(company?.customPlan),
    isUnpaid,
    freeOn,
    nextCharge,
    freeCap: FREE_CAP,
    handleTierClick,
    handleCancelClick,
    handleResume,
    handleStartCustom,
    handleConfirmStep1,
    handleConfirmStep2,
    handleCancelConfirm,
    handleConfirmDowngrade,
    handleCancelDowngrade,
    handleConfirmDeletion,
    handleCancelDeletion,
    handleCheckoutClose,
    handleCheckoutSuccess,
    handleUpdatePaymentClick,
    handleUpdatePaymentClose,
    handleUpdatePaymentSuccess,
    handleApplyPromo,
  };
}
