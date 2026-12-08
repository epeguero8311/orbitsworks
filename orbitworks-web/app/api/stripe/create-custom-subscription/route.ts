import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";
import { canUseBilling } from "@/lib/stripe/billingAccess";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { stripe } from "@/lib/stripe/server";
import { toClientMessage } from "@/lib/stripe/errors";
import { emptyBodySchema, readCardCustomPlan } from "@/lib/validators/billing";

type InvoiceWithPaymentIntent = Stripe.Invoice & {
  payment_intent: Stripe.PaymentIntent | string | null;
};

// Custom card plans (docs/custom-card-plan.md, Phase B): "Add card to
// start". Starts the company's custom subscription and returns the client
// secret for the embedded Payment Element; the card is charged when it's
// added, and that day becomes the billing day. The price is read ONLY from
// the company's customPlan in Firestore (set in the console) - the request
// carries nothing. The company stays Free until the webhook sees the first
// successful payment and applies customPlan.product + caps.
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

    const body = emptyBodySchema.safeParse(await request.json().catch(() => ({})));
    if (!body.success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    const productId = process.env.STRIPE_CUSTOM_PRODUCT_ID;
    if (!productId) {
      console.error("create-custom-subscription: STRIPE_CUSTOM_PRODUCT_ID is not set");
      return NextResponse.json({ error: "Custom plans aren't available right now." }, { status: 500 });
    }

    const companyRef = adminDb.collection("companies").doc(companyId);
    const companySnap = await companyRef.get();
    if (!companySnap.exists) {
      return NextResponse.json({ error: "Company not found." }, { status: 404 });
    }
    const company = companySnap.data() as {
      name?: string;
      customPlan?: Record<string, unknown> | null;
      stripeCustomerId?: string | null;
      stripeSubscriptionId?: string | null;
    };

    const read = readCardCustomPlan(company.customPlan);
    if (!read) {
      return NextResponse.json({ error: "Your company isn't on a custom card plan." }, { status: 400 });
    }
    if (!read.ok) {
      return NextResponse.json({ error: read.error }, { status: 400 });
    }
    const plan = read.plan;

    // Already started: an unfinished checkout returns its client secret
    // again (closing the card form and coming back reuses it); a running
    // plan can't be started twice.
    if (company.stripeSubscriptionId) {
      let existing: Stripe.Subscription | null = null;
      try {
        existing = await stripe.subscriptions.retrieve(company.stripeSubscriptionId, {
          expand: ["latest_invoice.payment_intent"],
        });
      } catch (err: unknown) {
        if ((err as { code?: string } | null)?.code !== "resource_missing") throw err;
      }
      if (existing && existing.status === "incomplete") {
        return NextResponse.json({ clientSecret: clientSecretOf(existing), subscriptionId: existing.id });
      }
      if (existing && !["canceled", "incomplete_expired"].includes(existing.status)) {
        return NextResponse.json({ error: "Your custom plan is already running." }, { status: 400 });
      }
    }

    // Customer: reuse a live one (the dev test-clock script sets one), else
    // create it - same pattern as create-subscription.
    let stripeCustomerId = company.stripeCustomerId ?? null;
    if (stripeCustomerId) {
      try {
        const c = await stripe.customers.retrieve(stripeCustomerId);
        if ((c as { deleted?: boolean }).deleted) stripeCustomerId = null;
      } catch (err: unknown) {
        if ((err as { code?: string } | null)?.code !== "resource_missing") throw err;
        stripeCustomerId = null;
      }
    }
    if (!stripeCustomerId) {
      const customer = await stripe.customers.create(
        { name: company.name || undefined, metadata: { companyId } },
        { idempotencyKey: `customer-create-${companyId}-${Math.floor(Date.now() / 60000)}` }
      );
      stripeCustomerId = customer.id;
      await companyRef.update({ stripeCustomerId });
    }

    // The company's own Price on the "OrbitsWorks Custom plan" product:
    // reuse the stored one when it still matches, else create one.
    const storedId = typeof company.customPlan?.stripePriceId === "string" ? company.customPlan.stripePriceId : null;
    let priceId: string | null = null;
    if (storedId) {
      try {
        const p = await stripe.prices.retrieve(storedId);
        if (p.active && p.unit_amount === plan.amountCents && p.recurring?.interval === plan.interval && p.product === productId) {
          priceId = p.id;
        }
      } catch (err: unknown) {
        if ((err as { code?: string } | null)?.code !== "resource_missing") throw err;
      }
    }
    if (!priceId) {
      const price = await stripe.prices.create(
        {
          product: productId,
          currency: "usd",
          unit_amount: plan.amountCents,
          recurring: { interval: plan.interval },
          metadata: { companyId, planKind: "custom" },
        },
        { idempotencyKey: `custom-price-${companyId}-${plan.amountCents}-${plan.interval}-${Math.floor(Date.now() / 60000)}` }
      );
      priceId = price.id;
    }
    await companyRef.update({
      "customPlan.stripePriceId": priceId,
      "customPlan.stripePriceAmount": plan.amountCents,
      "customPlan.stripePriceInterval": plan.interval,
    });

    const subscription = await stripe.subscriptions.create(
      {
        customer: stripeCustomerId,
        items: [{ price: priceId }],
        payment_behavior: "default_incomplete",
        payment_settings: {
          save_default_payment_method: "on_subscription",
          payment_method_types: ["card"],
        },
        expand: ["latest_invoice.payment_intent"],
        metadata: { companyId, planKind: "custom" },
      },
      { idempotencyKey: `custom-sub-${companyId}-${priceId}` }
    );
    if (subscription.status !== "incomplete") {
      // The idempotency key returned an earlier (finished or expired)
      // subscription - the customer has to wait for it to clear.
      return NextResponse.json({ error: "Couldn't start the plan right now. Try again in an hour." }, { status: 409 });
    }

    await companyRef.update({ stripeSubscriptionId: subscription.id, pendingCancel: FieldValue.delete() });
    return NextResponse.json({ clientSecret: clientSecretOf(subscription), subscriptionId: subscription.id });
  } catch (err: unknown) {
    const { message, status } = toClientMessage(err, "create-custom-subscription");
    return NextResponse.json({ error: message }, { status });
  }
}

function clientSecretOf(sub: Stripe.Subscription): string | null {
  const invoice = sub.latest_invoice as InvoiceWithPaymentIntent | string | null;
  const pi = typeof invoice === "object" && invoice?.payment_intent ? invoice.payment_intent : null;
  return typeof pi === "object" && pi?.client_secret ? pi.client_secret : null;
}
