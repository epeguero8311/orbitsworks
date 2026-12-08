import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";
import { canUseBilling } from "@/lib/stripe/billingAccess";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { stripe } from "@/lib/stripe/server";
import { getTierByKey, isCustomPlanCompany } from "@/lib/stripe/tiers";
import { toClientMessage } from "@/lib/stripe/errors";
import { planChangeKind, subscriptionUpdateSettings } from "@/lib/stripe/planChange";

type InvoiceWithPaymentIntent = Stripe.Invoice & {
  payment_intent: Stripe.PaymentIntent | string | null;
};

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

    const body = await request.json();
    const tierKey = typeof body?.tierKey === "string" ? body.tierKey : null;
    const tier = tierKey ? getTierByKey(tierKey) : null;

    if (!tier) {
      return NextResponse.json({ error: "Invalid tier." }, { status: 400 });
    }
    // Hidden tiers (grandfathered pricing) are resolvable for existing
    // subscribers' current state but can never be newly subscribed to -
    // PlansList already leaves them out of what's clickable, this is the
    // server-side backstop against a direct API call.
    if (tier.hidden) {
      return NextResponse.json({ error: "This plan is no longer available." }, { status: 400 });
    }

    const companyRef = adminDb.collection("companies").doc(companyId);
    const companySnap = await companyRef.get();
    if (!companySnap.exists) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }
    const company = companySnap.data() as {
      name?: string;
      planTier?: string | null;
      stripeCustomerId?: string | null;
      stripeSubscriptionId?: string | null;
      pendingPromotionCode?: string | null;
      totalEmployeeCount?: number;
    };

    // Custom plan (paid, no Stripe subscription, hand-set caps): Billing
    // hides the plan buttons; this is the server-side backstop, since a new
    // subscription would make the webhook overwrite the custom caps.
    if (isCustomPlanCompany(company)) {
      return NextResponse.json(
        { error: "Your company is on a custom plan. Contact info@orbitsworks.com to change it." },
        { status: 400 }
      );
    }

    // Server-side backstop matching useBillingPage.ts's proceedWithTierChange
    // guard - deactivating employees can't fix a total-record overage (only
    // deleting records can), so unlike the active-cap downgrade flow there's
    // no bulk-deactivate-then-retry path to fall back to here.
    if (tier.totalCap !== null && tier.totalCap < (company.totalEmployeeCount ?? 0)) {
      return NextResponse.json(
        {
          error: `This plan allows up to ${tier.totalCap} total employee records, but you have ${
            company.totalEmployeeCount ?? 0
          }. Delete some old employee records before switching.`,
        },
        { status: 400 }
      );
    }

    const pendingPromotionCode = company.pendingPromotionCode ?? null;

    async function clearPendingPromo() {
      if (pendingPromotionCode) {
        await companyRef.update({
          pendingPromotionCode: FieldValue.delete(),
          pendingPromotionCodeLabel: FieldValue.delete(),
        });
      }
    }

    // A stripeCustomerId can go stale the same way a subscription can -
    // deleted directly in Stripe, or a leftover from a test/live mode
    // mismatch. Verify it actually exists before trusting it; if not,
    // clear it and create a fresh customer. Same pattern already used
    // in create-setup-intent.
    let stripeCustomerId = company.stripeCustomerId ?? null;

    if (stripeCustomerId) {
      try {
        await stripe.customers.retrieve(stripeCustomerId);
      } catch (err: any) {
        if (err?.code === "resource_missing") {
          console.warn(
            `Stripe customer ${stripeCustomerId} not found for company ${companyId}. Creating a new one (likely test/live mode mismatch or deleted customer).`
          );
          stripeCustomerId = null;
        } else {
          throw err;
        }
      }
    }

    if (!stripeCustomerId) {
      const customer = await stripe.customers.create(
        {
          name: company.name || undefined,
          metadata: { companyId },
        },
        { idempotencyKey: `customer-create-${companyId}-${Math.floor(Date.now() / 60000)}` }
      );
      stripeCustomerId = customer.id;
      await companyRef.update({ stripeCustomerId });
    }

    // A stripeSubscriptionId can go stale the same way. Don't let a dead
    // reference crash checkout: if the retrieve fails with
    // resource_missing, clear the field and fall through to creating a
    // brand new subscription below.
    let existingSub: Stripe.Subscription | null = null;
    if (company.stripeSubscriptionId) {
      try {
        existingSub = await stripe.subscriptions.retrieve(company.stripeSubscriptionId);
      } catch (err: any) {
        if (err?.code === "resource_missing") {
          console.warn(
            `Stripe subscription ${company.stripeSubscriptionId} not found for company ${companyId}. Clearing stale reference and creating a new subscription.`
          );
          await companyRef.update({ stripeSubscriptionId: FieldValue.delete() });
          existingSub = null;
        } else {
          throw err;
        }
      }
    }

    if (existingSub && existingSub.status !== "canceled") {
      const itemId = existingSub.items.data[0]?.id;
      if (!itemId) {
        return NextResponse.json(
          { error: "Existing subscription has no items to update." },
          { status: 500 }
        );
      }

      // Upgrade (new price higher): charge the prorated difference now.
      // Downgrade / same price: credit on the next invoice, as before.
      // Decided from Stripe's real amounts, same as plan-change-preview,
      // so this matches what the confirm dialog told the customer.
      const currentAmount = existingSub.items.data[0]?.price?.unit_amount ?? null;
      const newPrice = await stripe.prices.retrieve(tier.priceId);
      if (newPrice.unit_amount === null) {
        return NextResponse.json({ error: "This plan has no price set." }, { status: 500 });
      }
      const kind = planChangeKind(currentAmount ?? 0, newPrice.unit_amount);
      const settings = subscriptionUpdateSettings(kind === "new" ? "upgrade" : kind);

      const updatedSub = await stripe.subscriptions.update(
        existingSub.id,
        {
          items: [{ id: itemId, price: tier.priceId }],
          proration_behavior: settings.proration_behavior,
          payment_behavior: settings.payment_behavior,
          // pending_if_incomplete (upgrades) rejects payment_settings.
          ...(settings.sendPaymentSettings
            ? { payment_settings: { payment_method_types: ["card"] as const } }
            : {}),
          expand: ["latest_invoice.payment_intent"],
          metadata: { companyId, tierKey: tier.key },
          ...(pendingPromotionCode
            ? { discounts: [{ promotion_code: pendingPromotionCode }] }
            : {}),
        },
        {
          idempotencyKey:
            "sub-update-" +
            existingSub.id +
            "-" +
            tier.key +
            "-" +
            Math.floor(Date.now() / 60000),
        }
      );

      await clearPendingPromo();

      // Cancel at period end (Phase A): picking a plan keeps the
      // subscription, so a pending cancel is removed. Separate call on
      // purpose - pending_if_incomplete (upgrades) only accepts a short
      // list of parameters. The webhook clears cancelAtPeriodEnd/cancelAt
      // from the subscription.updated this sends; the saved picks go now.
      if (existingSub.cancel_at_period_end) {
        await stripe.subscriptions.update(
          existingSub.id,
          { cancel_at_period_end: false },
          { idempotencyKey: `sub-resume-${existingSub.id}-${Math.floor(Date.now() / 60000)}` }
        );
      }
      await companyRef.update({ pendingCancel: FieldValue.delete() });

      const latestInvoice = updatedSub.latest_invoice as InvoiceWithPaymentIntent | string | null;
      const paymentIntent =
        typeof latestInvoice === "object" && latestInvoice?.payment_intent
          ? latestInvoice.payment_intent
          : null;
      const clientSecret =
        typeof paymentIntent === "object" && paymentIntent?.client_secret
          ? paymentIntent.client_secret
          : null;

      const piStatus =
        typeof paymentIntent === "object" && paymentIntent?.status
          ? paymentIntent.status
          : null;
      const needsConfirmation =
        piStatus === "requires_payment_method" ||
        piStatus === "requires_confirmation" ||
        piStatus === "requires_action";

      return NextResponse.json({
        clientSecret: needsConfirmation ? clientSecret : null,
        subscriptionId: updatedSub.id,
      });
    }

    const subscription = await stripe.subscriptions.create(
      {
        customer: stripeCustomerId,
        items: [{ price: tier.priceId }],
        payment_behavior: "default_incomplete",
        payment_settings: {
          save_default_payment_method: "on_subscription",
          payment_method_types: ["card"],
        },
        expand: ["latest_invoice.payment_intent"],
        metadata: { companyId, tierKey: tier.key },
        ...(pendingPromotionCode
          ? { discounts: [{ promotion_code: pendingPromotionCode }] }
          : {}),
      },
      { idempotencyKey: `sub-create-${companyId}-${Math.floor(Date.now() / 60000)}` }
    );

    await companyRef.update({ stripeSubscriptionId: subscription.id });
    await clearPendingPromo();

    const latestInvoice = subscription.latest_invoice as InvoiceWithPaymentIntent | string | null;
    const paymentIntent =
      typeof latestInvoice === "object" && latestInvoice?.payment_intent
        ? latestInvoice.payment_intent
        : null;
    const clientSecret =
      typeof paymentIntent === "object" && paymentIntent?.client_secret
        ? paymentIntent.client_secret
        : null;

    return NextResponse.json({ clientSecret, subscriptionId: subscription.id });
  } catch (err: any) {
    const { message, status } = toClientMessage(err, "create-subscription");
    return NextResponse.json({ error: message }, { status });
  }
}
