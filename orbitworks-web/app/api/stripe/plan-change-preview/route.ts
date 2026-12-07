import { NextRequest, NextResponse } from "next/server";
import { canUseBilling } from "@/lib/stripe/billingAccess";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { stripe } from "@/lib/stripe/server";
import { getTierByKey, isCustomPlanCompany } from "@/lib/stripe/tiers";
import { planChangeKind } from "@/lib/stripe/planChange";
import { currentSubscriptionAmount } from "@/app/api/stripe/plan-change-preview/currentAmount";
import { toClientMessage } from "@/lib/stripe/errors";

// Read-only: tells Billing's confirm dialog whether switching to tierKey is
// a new subscription, an upgrade (charged now), a downgrade (credited on the
// next invoice) or the same price - from the real Stripe amounts, the same
// way create-subscription decides it. Changes nothing in Stripe or Firestore.
export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (!idToken) {
      return NextResponse.json({ error: "Missing auth token." }, { status: 401 });
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const companyId = decoded.companyId as string | undefined;
    if (!companyId || !(await canUseBilling(decoded))) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    const body = await request.json();
    const tierKey = typeof body?.tierKey === "string" ? body.tierKey : null;
    const tier = tierKey ? getTierByKey(tierKey) : null;
    if (!tier) {
      return NextResponse.json({ error: "Invalid tier." }, { status: 400 });
    }
    if (tier.hidden) {
      return NextResponse.json({ error: "This plan is no longer available." }, { status: 400 });
    }

    const companySnap = await adminDb.collection("companies").doc(companyId).get();
    if (!companySnap.exists) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }
    const company = companySnap.data() as { planTier?: string | null; stripeSubscriptionId?: string | null };
    if (isCustomPlanCompany(company)) {
      return NextResponse.json(
        { error: "Your company is on a custom plan. Contact info@orbitsworks.com to change it." },
        { status: 400 }
      );
    }

    const [currentAmount, newPrice] = await Promise.all([
      currentSubscriptionAmount(company.stripeSubscriptionId),
      stripe.prices.retrieve(tier.priceId),
    ]);
    if (newPrice.unit_amount === null) {
      return NextResponse.json({ error: "This plan has no price set." }, { status: 500 });
    }

    return NextResponse.json({
      kind: planChangeKind(currentAmount, newPrice.unit_amount),
      currentAmount,
      newAmount: newPrice.unit_amount,
    });
  } catch (err: unknown) {
    const { message, status } = toClientMessage(err, "plan-change-preview");
    return NextResponse.json({ error: message }, { status });
  }
}
