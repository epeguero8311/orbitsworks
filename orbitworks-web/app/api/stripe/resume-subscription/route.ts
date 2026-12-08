import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { canUseBilling } from "@/lib/stripe/billingAccess";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { stripe } from "@/lib/stripe/server";
import { toClientMessage } from "@/lib/stripe/errors";
import { emptyBodySchema } from "@/lib/validators/billing";

// "Keep my subscription" (docs/custom-card-plan.md, Phase A): undoes a
// pending cancel at period end. Billing goes on as before; the webhook
// clears cancelAtPeriodEnd/cancelAt from Stripe's customer.subscription.updated.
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
    if (!emptyBodySchema.safeParse(rawBody ?? {}).success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    const companyRef = adminDb.collection("companies").doc(companyId);
    const companySnap = await companyRef.get();
    if (!companySnap.exists) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }
    const company = companySnap.data() as { stripeSubscriptionId?: string | null };
    if (!company.stripeSubscriptionId) {
      return NextResponse.json({ error: "No subscription to keep." }, { status: 400 });
    }

    const sub = await stripe.subscriptions.retrieve(company.stripeSubscriptionId);
    if (sub.status === "canceled") {
      return NextResponse.json(
        { error: "This subscription has already ended. Pick a plan to start a new one." },
        { status: 400 }
      );
    }

    if (sub.cancel_at_period_end) {
      await stripe.subscriptions.update(
        sub.id,
        { cancel_at_period_end: false },
        { idempotencyKey: `sub-resume-${sub.id}-${Math.floor(Date.now() / 60000)}` }
      );
    }

    await companyRef.update({ pendingCancel: FieldValue.delete() });

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const { message, status } = toClientMessage(err, "resume-subscription");
    return NextResponse.json({ error: message }, { status });
  }
}
