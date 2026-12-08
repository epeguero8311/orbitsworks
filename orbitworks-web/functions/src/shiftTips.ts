import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import { APPROVED_SESSION_MESSAGE, isApproved } from "./approvalLock";
import * as admin from "firebase-admin";
import { db } from "./shared";
import { buildSelfHealData, resolveApprovedByName } from "./timesheetApprovals";
import { setShiftTipSchema } from "./shiftTipValidators";
import { loadAdminCaller, requirePermission, requireShiftSite } from "./adminAccess";

// Tips (Task 3, decisions D1-D3 in docs/plans/overtime-columns-tips-plan.md).
//
// Saves one shift's tip (whole cents) on its timesheetApprovals/{clockInEventId}
// doc and appends one entry to timesheetApprovals/{id}/tipEdits, both in the
// same transaction. Owner/admin of the company only (custom claims); the
// admin's name is looked up here so it can't be spoofed.
//
// It never touches the approval itself: status / approvedBy* / job /
// overtimeApplied / autoBreak*Applied are left exactly as they are (update
// only - never a full set on an existing doc), so a tip can be edited before
// or after approval without moving frozen OT or the approval state.
//
// Refused while the company's Tips toggle is OFF (the field is hidden then).
// Saving the same amount again is a no-op (no history entry).
//
// Task 4 (D10): add the "Edit pay rates & wages" + site-access check here.
export const setShiftTip = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "editPay" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "editPay");
  const callerCompanyId = caller.companyId;

  const parsed = setShiftTipSchema.safeParse(request.data ?? {});
  if (!parsed.success) {
    throw new HttpsError("invalid-argument", "Enter a tip from $0 to $1,000 with at most 2 decimals.");
  }
  const { eventId, amountCents } = parsed.data;
  // Task 4 (D7): Edit pay rates & wages + access to the shift's site.
  await requireShiftSite(caller, eventId);

  const companyRef = db.collection("companies").doc(callerCompanyId);
  const companySnap = await companyRef.get();
  if (companySnap.data()?.tipsEnabled !== true) {
    throw new HttpsError("failed-precondition", "Tips are turned off in Export Settings.");
  }

  const editedByName = await resolveApprovedByName(request.auth.uid);
  const approvalRef = companyRef.collection("timesheetApprovals").doc(eventId);
  // Built before the transaction (it reads the clock-in event); only used
  // when the approval doc turns out to be missing (older shifts).
  const healData = await buildSelfHealData(callerCompanyId, eventId);
  const uid = request.auth.uid;

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(approvalRef);
    if (!snap.exists && !healData) {
      throw new HttpsError("not-found", "Shift not found.");
    }
    // Approved = locked (Nov 29, replaces Task 3 "tips editable after
    // approval"): set the shift to Pending to change its tip.
    if (isApproved(snap.data())) {
      throw new HttpsError("failed-precondition", APPROVED_SESSION_MESSAGE);
    }
    const previous = snap.exists ? (snap.data()?.tipCents as unknown) : undefined;
    const previousAmountCents = typeof previous === "number" && Number.isFinite(previous) ? previous : 0;
    // Same amount (a missing tip counts as $0.00): nothing to record.
    if (previousAmountCents === amountCents) {
      return { changed: false };
    }

    const now = admin.firestore.FieldValue.serverTimestamp();
    const tipFields = {
      tipCents: amountCents,
      tipUpdatedByUid: uid,
      tipUpdatedByName: editedByName,
      tipUpdatedAt: now,
    };
    if (snap.exists) {
      tx.update(approvalRef, tipFields);
    } else {
      // Same self-heal as approving: the doc never existed, so a create
      // can't wipe anything.
      tx.create(approvalRef, { ...healData, ...tipFields });
    }
    tx.create(approvalRef.collection("tipEdits").doc(), {
      companyId: callerCompanyId,
      clockInEventId: eventId,
      amountCents,
      previousAmountCents,
      editedByUid: uid,
      editedByName,
      editedAt: now,
    });
    return { changed: true };
  });

  return { success: true, ...result };
});
