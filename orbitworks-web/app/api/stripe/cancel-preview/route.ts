import { NextRequest, NextResponse } from "next/server";
import { canUseBilling } from "@/lib/stripe/billingAccess";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { stripe } from "@/lib/stripe/server";
import { toClientMessage } from "@/lib/stripe/errors";
import { canCancelAtPeriodEnd, subscriptionPeriodEndMs } from "@/lib/stripe/subscriptionPeriod";

// Read-only (docs/custom-card-plan.md, Phase A): when a cancel would take
// effect, for the Cancel dialogs. Changes nothing in Stripe or Firestore.
// periodEndMs null + immediate true = no paid period running, so a cancel
// would end the subscription right away (see cancel-subscription).
export async function GET(request: NextRequest) {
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

    const companySnap = await adminDb.collection("companies").doc(companyId).get();
    if (!companySnap.exists) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }
    const company = companySnap.data() as { stripeSubscriptionId?: string | null };
    if (!company.stripeSubscriptionId) {
      return NextResponse.json({ error: "No active subscription to cancel." }, { status: 400 });
    }

    const sub = await stripe.subscriptions.retrieve(company.stripeSubscriptionId);
    const immediate = !canCancelAtPeriodEnd(sub.status);
    return NextResponse.json({
      immediate,
      periodEndMs: immediate ? null : subscriptionPeriodEndMs(sub),
    });
  } catch (err: unknown) {
    const { message, status } = toClientMessage(err, "cancel-preview");
    return NextResponse.json({ error: message }, { status });
  }
}
