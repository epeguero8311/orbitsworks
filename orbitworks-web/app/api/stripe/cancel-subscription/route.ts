import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { canUseBilling } from "@/lib/stripe/billingAccess";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { stripe } from "@/lib/stripe/server";
import { toClientMessage } from "@/lib/stripe/errors";
import { canCancelAtPeriodEnd } from "@/lib/stripe/subscriptionPeriod";
import { cancelSubscriptionBodySchema } from "@/lib/validators/billing";

// Cancel at period end (docs/custom-card-plan.md, Phase A): the plan, caps
// and features stay until Stripe ends the subscription at the end of the
// paid period (customer.subscription.deleted -> webhook autoRevertToFree,
// which deactivates pendingCancel.deactivateEmployeeIds then). Nothing is
// deactivated here. Firestore's cancelAtPeriodEnd/cancelAt come from the
// webhook, which stays the source of truth for the subscription itself.
export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (!idToken) {
      return NextResponse.json({ error: "Missing auth token." }, { status: 401 });
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const companyId = decoded.companyId as string | undefined;

    // Task 4: owner, Full access, or the Billing permission.
    if (!companyId || !(await canUseBilling(decoded))) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = cancelSubscriptionBodySchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }
    const deactivateEmployeeIds = [...new Set(parsed.data.deactivateEmployeeIds)];

    const companyRef = adminDb.collection("companies").doc(companyId);
    const companySnap = await companyRef.get();
    if (!companySnap.exists) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }
    const company = companySnap.data() as { stripeSubscriptionId?: string | null };

    if (!company.stripeSubscriptionId) {
      return NextResponse.json({ error: "No active subscription to cancel." }, { status: 400 });
    }

    // Every picked id must be an active, non-kiosk employee of this company
    // (kiosk records never count toward a cap - Task 5 K8).
    if (deactivateEmployeeIds.length > 0) {
      const employeesRef = companyRef.collection("employees");
      const snaps = await adminDb.getAll(...deactivateEmployeeIds.map((id) => employeesRef.doc(id)));
      const bad = snaps.some((s) => !s.exists || s.get("active") !== true || s.get("kiosk") === true);
      if (bad) {
        return NextResponse.json(
          { error: "Your employee list changed. Reload the page and try again." },
          { status: 400 }
        );
      }
    }

    const sub = await stripe.subscriptions.retrieve(company.stripeSubscriptionId);

    if (!canCancelAtPeriodEnd(sub.status)) {
      // No paid period running (e.g. a checkout that never completed):
      // nothing to keep, so end it now, as before. The webhook's
      // customer.subscription.deleted reverts the company to Free.
      await stripe.subscriptions.cancel(sub.id);
      return NextResponse.json({ success: true, immediate: true });
    }

    // Custom card plan with an interval switch waiting at period end (a
    // subscription schedule, functions customPlanPriceCore.ts): a schedule
    // controls the subscription's end, so release it first. The pending
    // switch is dropped - the plan ends at the end of this period anyway.
    if (sub.schedule) {
      const scheduleId = typeof sub.schedule === "string" ? sub.schedule : sub.schedule.id;
      await stripe.subscriptionSchedules.release(scheduleId);
    }

    await stripe.subscriptions.update(
      sub.id,
      { cancel_at_period_end: true },
      { idempotencyKey: `sub-cancel-${sub.id}-${Math.floor(Date.now() / 60000)}` }
    );

    // Saved after Stripe accepted the cancel. requestedAt lets the webhook
    // tell a stale "not canceling" event (sent before this) from a real
    // resume, since Stripe events can arrive out of order.
    await companyRef.update({
      pendingCancel: {
        deactivateEmployeeIds,
        requestedAt: FieldValue.serverTimestamp(),
        requestedByUid: decoded.uid,
      },
    });

    return NextResponse.json({ success: true, immediate: false });
  } catch (err: unknown) {
    const { message, status } = toClientMessage(err, "cancel-subscription");
    return NextResponse.json({ error: message }, { status });
  }
}
