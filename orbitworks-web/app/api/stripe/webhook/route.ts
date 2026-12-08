import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe/server";
import { getTierByPriceId } from "@/lib/stripe/tiers";
import { pickEmployeesToDeactivate } from "@/lib/stripe/freeRevertSelection";
import { adminDb, adminAuth } from "@/lib/firebase/admin";
import { Timestamp, FieldValue } from "firebase-admin/firestore";
import Stripe from "stripe";

const FREE_EMPLOYEE_CAP = 8;

// The installed Stripe SDK's types are generated for its newer default API
// version, which removed `subscription` from Invoice. We pin an older
// apiVersion in lib/stripe/server.ts where that field still exists on the
// actual API response, so this augments the type to match reality.
type InvoiceWithSubscription = Stripe.Invoice & {
  subscription: Stripe.Subscription | string | null;
};

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

// Mirrors the deactivateEmployeeAuth helper in functions/src/index.ts.
// Cannot literally import it - this route runs as a separate Next.js
// deployable from Cloud Functions - so the same ~2 lines are kept here,
// on purpose, identical to the Cloud Functions version.
async function deactivateEmployeeAuth(linkedUserId: string) {
  await adminAuth.updateUser(linkedUserId, { disabled: true });
  await adminAuth.revokeRefreshTokens(linkedUserId);
}

// Mirrors closeOpenSessionForDeactivation in functions/src/shared.ts (same
// "cannot import across deployables" reasoning as deactivateEmployeeAuth
// above). Deactivating an employee here (a plan downgrade/cancellation
// pushing a company over its new cap) must not leave a clock session
// dangling open any more than the admin-initiated setEmployeeActive path
// does - so this runs inline in the same webhook handler, right after the
// active flip, not as a separate job.
async function closeOpenSessionForDeactivation(companyId: string, employeeId: string) {
  const eventsRef = adminDb.collection("companies").doc(companyId).collection("clockEvents");
  const latestSnap = await eventsRef
    .where("employeeId", "==", employeeId)
    .orderBy("timestamp", "desc")
    .limit(1)
    .get();
  if (latestSnap.empty) return;

  const latest = latestSnap.docs[0].data() as {
    type?: string;
    siteId?: string | null;
    siteName?: string;
    employeeName?: string;
    subcontractorId?: string | null;
    subcontractorName?: string | null;
  };
  if (!latest.type || latest.type === "out") return;

  const now = Timestamp.now();
  const base = {
    employeeId,
    employeeName: latest.employeeName ?? "",
    siteId: latest.siteId ?? null,
    siteName: latest.siteName ?? "",
    subcontractorId: latest.subcontractorId ?? null,
    subcontractorName: latest.subcontractorName ?? null,
    createdByUid: "system",
    createdAt: FieldValue.serverTimestamp(),
  };

  const batch = adminDb.batch();
  if (latest.type === "breakStart") {
    batch.set(eventsRef.doc(), {
      ...base,
      type: "breakEnd",
      source: "employeeDeactivated",
      timestamp: now,
    });
  }
  batch.set(eventsRef.doc(), {
    ...base,
    type: "out",
    source: "employeeDeactivated",
    note: "Automatically clocked out - employee was deactivated (plan downgrade over the employee cap)",
    timestamp: now,
  });
  await batch.commit();
}

// Reverts a company to the permanent free tier, whether triggered by a
// deliberate cancel (at the end of the paid period, Phase A) or by Stripe
// giving up after failed payment retries. If the company is over the free
// cap, employees are deactivated down to 8: first the ones the admin picked
// when they canceled (pendingCancel), then automatically - non-supervisors
// first (randomly among them), touching supervisors only if that alone
// isn't enough (lib/stripe/freeRevertSelection.ts). Anyone with a real
// login (linkedUserId) also gets their Auth account disabled and refresh
// tokens revoked, not just their Firestore "active" field flipped.
async function autoRevertToFree(companyId: string) {
  const companyRef = adminDb.collection("companies").doc(companyId);
  const employeesRef = companyRef.collection("employees");
  const before = await companyRef.get();
  const savedIds = (before.get("pendingCancel.deactivateEmployeeIds") as unknown);
  const pickedAtCancel = Array.isArray(savedIds)
    ? savedIds.filter((id): id is string => typeof id === "string")
    : [];
  const activeSnap = await employeesRef.where("active", "==", true).get();

  // Task 5 (K8): kiosk records (shared tablets) never count toward the cap,
  // so they are never picked here either (K20: the kiosk login stays; the
  // tablet itself stops taking punches on a non-Pro plan).
  const employees = activeSnap.docs.filter((d) => d.get("kiosk") !== true).map((d) => ({
    id: d.id,
    isSupervisor: !!(d.data() as { isSupervisor?: boolean }).isSupervisor,
    linkedUserId: (d.data() as { linkedUserId?: string }).linkedUserId,
  }));

  const toDeactivate = pickEmployeesToDeactivate(employees, pickedAtCancel, FREE_EMPLOYEE_CAP, shuffle);

  if (toDeactivate.length > 0) {
    const batch = adminDb.batch();
    toDeactivate.forEach((emp) => {
      batch.update(employeesRef.doc(emp.id), { active: false });
    });
    await batch.commit();

    for (const emp of toDeactivate) {
      await closeOpenSessionForDeactivation(companyId, emp.id);
      if (emp.linkedUserId) {
        await deactivateEmployeeAuth(emp.linkedUserId);
      }
    }
  }

  await companyRef.update({
    // Cancel at period end (Phase A): the plan has ended, nothing pending.
    cancelAtPeriodEnd: false,
    cancelAt: null,
    pendingCancel: FieldValue.delete(),
    // Task 5 (K20): when the plan changed - kioskPunch accepts punches made
    // before this moment (queued on a tablet) and refuses later ones.
    ...(before.get("planTier") !== "free" ? { planTierChangedAt: Timestamp.now() } : {}),
    planTier: "free",
    employeeCap: FREE_EMPLOYEE_CAP,
    totalEmployeeCap: null,
    subscriptionStatus: "active",
    stripeSubscriptionId: null,
    // Drives functions/src/biometricRetention.ts's cleanupCanceledCompanyPhotos
    // (wipes every biometric photo 90 days after this). Cleared below in
    // syncSubscriptionToFirestore if the company resubscribes first.
    planCanceledAt: Timestamp.now(),
    biometricPhotosWipedAt: null,
  });
}

export async function POST(request: NextRequest) {
  const signature = request.headers.get("stripe-signature");
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!signature || !webhookSecret) {
    return NextResponse.json({ error: "Missing signature or webhook secret." }, { status: 400 });
  }

  const rawBody = await request.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err: any) {
    console.error("Webhook signature verification failed:", err.message);
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  try {
    switch (event.type) {
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription;
        await syncSubscriptionToFirestore(subscription, event.created);
        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const companyId = subscription.metadata?.companyId;
        if (companyId) {
          await autoRevertToFree(companyId);
        }
        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as InvoiceWithSubscription;
        const subscriptionId =
          typeof invoice.subscription === "string" ? invoice.subscription : invoice.subscription?.id;
        if (subscriptionId) {
          const subscription = await stripe.subscriptions.retrieve(subscriptionId);
          const companyId = subscription.metadata?.companyId;
          if (companyId) {
            await adminDb.collection("companies").doc(companyId).update({
              subscriptionStatus: "past_due",
            });
          }
        }
        break;
      }

      default:
        break;
    }

    return NextResponse.json({ received: true });
  } catch (err: any) {
    console.error("Webhook handler error:", err);
    return NextResponse.json({ error: "Webhook handler failed." }, { status: 500 });
  }
}

// eventCreated: the Stripe event's `created` (epoch seconds).
async function syncSubscriptionToFirestore(subscription: Stripe.Subscription, eventCreated: number) {
  const companyId = subscription.metadata?.companyId;
  if (!companyId) {
    console.error("Subscription has no companyId in metadata:", subscription.id);
    return;
  }

  const priceId = subscription.items.data[0]?.price?.id;
  const tier = priceId ? getTierByPriceId(priceId) : null;
  const current = await adminDb.collection("companies").doc(companyId).get();

  const update: Record<string, unknown> = {
    subscriptionStatus: subscription.status,
    stripeSubscriptionId: subscription.id,
  };

  // Cancel at period end (docs/custom-card-plan.md, Phase A). Stripe events
  // can arrive out of order: a "not canceling" event created before the
  // admin's cancel request (pendingCancel.requestedAt) is stale and must
  // not undo it. A real resume / plan change clears pendingCancel itself
  // (resume-subscription, create-subscription).
  const canceling = subscription.cancel_at_period_end === true;
  const requestedAt = current.get("pendingCancel.requestedAt") as Timestamp | undefined;
  const staleUncancel =
    !canceling && !!requestedAt && eventCreated * 1000 < requestedAt.toMillis();
  if (!staleUncancel) {
    update.cancelAtPeriodEnd = canceling;
    update.cancelAt =
      canceling && subscription.cancel_at ? Timestamp.fromMillis(subscription.cancel_at * 1000) : null;
    if (!canceling && current.get("pendingCancel") != null) update.pendingCancel = FieldValue.delete();
  }

  if (tier && (subscription.status === "active" || subscription.status === "trialing")) {
    // Task 5 (K20): stamp a real plan change only (renewals rewrite the same key).
    if (current.get("planTier") !== tier.key) update.planTierChangedAt = Timestamp.now();
    update.planTier = tier.key;
    update.employeeCap = tier.employeeCap;
    update.totalEmployeeCap = tier.totalCap;
    // Resubscribing before cleanupCanceledCompanyPhotos ran cancels that
    // sweep - a company with a live subscription again should never have
    // its biometric photos wiped out from under it.
    update.planCanceledAt = FieldValue.delete();
    update.biometricPhotosWipedAt = FieldValue.delete();
  }

  await adminDb.collection("companies").doc(companyId).update(update);
}