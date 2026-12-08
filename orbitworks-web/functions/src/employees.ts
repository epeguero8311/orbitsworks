import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import { kioskRecordsQuery, withoutKiosks } from "./lib/kioskCounts";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import * as admin from "firebase-admin";
import {
  db,
  deactivateEmployeeAuth,
  closeOpenSessionForDeactivation,
  isOverActiveCap,
  isOverTotalCap,
  EmployeeCapFields,
} from "./shared";
import { pinHistoryRef, reserveNewPin } from "./pins";
import { deleteEmployeeFacePhotos, markConsentFaceDataDeleted } from "./facePhotos";
import { appModeFor, loginRoleFor, type AppType } from "./employeeAccess";
import { setEmployeeRoleSchema } from "./employeeRoleValidators";
import { KIOSK_ENABLED } from "./flags";
import { isProPlan } from "./lib/signupShared";
import { pendingInviteRefsForRow } from "./employeeInvites";
import { employeeDocPinOnCreate, employeePinData, employeePinRef, readEmployeePin } from "./lib/employeePin";
import { NEW_ADMIN_ACCESS, canManageAdmin, resolveAdminAccess } from "./adminAccessModel";
import { loadAdminCaller, requirePermission, writeRoleClaims, requireCanManageEmployees } from "./adminAccess";
import { MAX_BATCH_WRITES, chunk, failureReason, readIds, type BulkFailure, type BulkResult } from "./lib/bulk";
import { mapLimit } from "./lib/pool";
import { isBillingBlocked } from "./lib/billingStatus";

// Audit 12/02 (item 2): bulk caps (the billing downgrade picker sends at
// most one plan's worth of rows).
export const MAX_BULK_DEACTIVATE = 200;
export const MAX_BULK_DELETE = 100;

// Creates the employee doc and reserves its PIN entirely server-side
// (Admin SDK transaction via reserveNewPin, same primitive acceptInvite
// uses) instead of the old client pattern of fetching every employee doc
// just to build a uniqueness Set - that full-collection read is what made
// Add Employee feel like it hung before the plan-limit check even ran.
export const addEmployee = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;

  const data = request.data ?? {};
  const name = (data.name ? String(data.name) : "").trim();
  if (!name) {
    throw new HttpsError("invalid-argument", "name is required.");
  }
  const jobId = data.jobId ? String(data.jobId) : null;
  const jobTitle = data.jobTitle ? String(data.jobTitle).trim() : "";
  const hourlyRate =
    data.hourlyRate === null || data.hourlyRate === undefined || data.hourlyRate === ""
      ? null
      : Number(data.hourlyRate);
  const assignedSiteIds: string[] = Array.isArray(data.assignedSiteIds)
    ? data.assignedSiteIds.map((id: unknown) => String(id))
    : [];
  const subcontractorId = data.subcontractorId ? String(data.subcontractorId) : null;
  const subcontractorName = data.subcontractorName ? String(data.subcontractorName) : null;

  const companySnap = await db.collection("companies").doc(callerCompanyId).get();
  const company = companySnap.data() as
    | (EmployeeCapFields & { subscriptionStatus?: string })
    | undefined;
  if (isBillingBlocked(company?.subscriptionStatus)) {
    throw new HttpsError("failed-precondition", "Subscription is past due.");
  }
  if (isOverActiveCap(company)) {
    throw new HttpsError("resource-exhausted", "This company has reached its employee limit.");
  }
  if (isOverTotalCap(company)) {
    throw new HttpsError(
      "resource-exhausted",
      "This company has reached its total employee record limit. Delete some old employee records to add more."
    );
  }

  const companyRef = db.collection("companies").doc(callerCompanyId);
  const employeeRef = companyRef.collection("employees").doc();
  const pin = await reserveNewPin(callerCompanyId);

  const batch = db.batch();
  batch.set(employeeRef, {
    name,
    jobId,
    jobTitle,
    assignedSiteIds,
    hourlyRate,
    active: true,
    ...employeeDocPinOnCreate(pin),
    subcontractorId,
    subcontractorName,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  batch.set(employeePinRef(callerCompanyId, employeeRef.id), employeePinData(pin));
  // Finalizes the placeholder reserveNewPin left behind - same
  // reserve-then-finalize pattern acceptInvite uses for supervisors.
  batch.set(
    companyRef.collection("pins").doc(pin),
    { employeeId: employeeRef.id, updatedAt: admin.firestore.Timestamp.now() },
    { merge: true }
  );
  await batch.commit();

  return { employeeId: employeeRef.id, pin };
});

export const setEmployeeActive = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;

  const employeeId = (request.data && request.data.employeeId ? String(request.data.employeeId) : "").trim();
  const active = !!(request.data && request.data.active);
  if (!employeeId) {
    throw new HttpsError("invalid-argument", "employeeId is required.");
  }
  await requireCanManageEmployees(caller, [employeeId]);

  const employeeRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("employees")
    .doc(employeeId);
  const employeeSnap = await employeeRef.get();
  if (!employeeSnap.exists) {
    throw new HttpsError("not-found", "Employee not found.");
  }
  const employee = employeeSnap.data() as {
    linkedUserId?: string;
    active?: boolean;
  };

  if (active && employee.active !== true) {
    const companySnap = await db.collection("companies").doc(callerCompanyId).get();
    const company = companySnap.data() as
      | (EmployeeCapFields & { subscriptionStatus?: string })
      | undefined;
    if (isBillingBlocked(company?.subscriptionStatus)) {
      throw new HttpsError("failed-precondition", "Subscription is past due.");
    }
    // Total cap isn't checked here - reactivating an existing doc doesn't
    // grow totalEmployeeCount, only the active-cap dimension applies.
    if (isOverActiveCap(company)) {
      throw new HttpsError("resource-exhausted", "This company has reached its employee limit.");
    }
  }

  // deactivatedAt feeds biometricRetention.ts's cleanupDeactivatedEmployeePhotos
  // (1 year after deactivation, or 3 years after the last clock event,
  // whichever is sooner). Cleared on reactivation so a re-deactivation
  // later restarts the clock from the new date, not a stale one.
  await employeeRef.update({
    active: active,
    deactivatedAt: active ? admin.firestore.FieldValue.delete() : admin.firestore.FieldValue.serverTimestamp(),
  });

  if (!active) {
    await closeOpenSessionForDeactivation(callerCompanyId, employeeId, request.auth.uid);
  }

  const linkedUserId = employee.linkedUserId;
  if (linkedUserId) {
    if (!active) {
      await deactivateEmployeeAuth(linkedUserId);
    } else {
      await admin.auth().updateUser(linkedUserId, { disabled: false });
    }
  }

  return { success: true };
});

// Audit 12/02 (item 2): capped at 200, lookups in parallel, writes in
// batches of at most 450, session close + Auth disable 5 at a time; a row
// that fails is reported in failed[] instead of failing the rest.
export const deactivateEmployeesBulk = onCall({ timeoutSeconds: 300 }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;

  const employeeIds = readIds(request.data?.employeeIds);
  if (employeeIds.length === 0) {
    throw new HttpsError("invalid-argument", "employeeIds is required.");
  }
  if (employeeIds.length > MAX_BULK_DEACTIVATE) {
    throw new HttpsError("invalid-argument", `Cannot deactivate more than ${MAX_BULK_DEACTIVATE} at once.`);
  }
  await requireCanManageEmployees(caller, employeeIds);

  const employeesRef = db.collection("companies").doc(callerCompanyId).collection("employees");
  const failed: BulkFailure[] = [];
  const snaps = (await Promise.all(chunk(employeeIds, 100).map((ids) => db.getAll(...ids.map((id) => employeesRef.doc(id)))))).flat();
  const found = snaps.filter((snap) => {
    if (!snap.exists) failed.push({ id: snap.id, reason: "not-found" });
    return snap.exists;
  });

  const written: typeof found = [];
  for (const part of chunk(found, MAX_BATCH_WRITES)) {
    const batch = db.batch();
    for (const snap of part) {
      batch.update(snap.ref, { active: false, deactivatedAt: admin.firestore.FieldValue.serverTimestamp() });
    }
    try {
      await batch.commit();
      written.push(...part);
    } catch (err) {
      console.error("deactivateEmployeesBulk: batch failed", { companyId: callerCompanyId, count: part.length, err });
      for (const snap of part) failed.push({ id: snap.id, reason: failureReason(err) });
    }
  }

  const succeeded: string[] = [];
  const uid = request.auth.uid;
  await mapLimit(written, 5, async (snap) => {
    try {
      await closeOpenSessionForDeactivation(callerCompanyId, snap.id, uid);
      const linkedUserId = snap.get("linkedUserId") as string | undefined;
      if (linkedUserId) await deactivateEmployeeAuth(linkedUserId);
      succeeded.push(snap.id);
    } catch (err) {
      console.error("deactivateEmployeesBulk: follow-up failed", { companyId: callerCompanyId, employeeId: snap.id, err });
      failed.push({ id: snap.id, reason: failureReason(err) });
    }
  });

  const result: BulkResult = { succeeded, failed };
  return { success: failed.length === 0, deactivatedCount: succeeded.length, ...result };
});

// Direct promotion/demotion for an employee who already has a linked
// login (accepted an invite via addEmployee -> promote-in-place or a
// fresh invite). Not a re-invite - the existing account, PIN, and clock
// history are untouched, so this is also how you walk someone back down
// the employee -> supervisor -> admin ladder (in either direction)
// without ever losing their login/email, unlike deleteEmployee.
//
// isAdmin and isSupervisor are independent: admin gates web dashboard
// access (users/{uid}.role and the custom claim, which every admin-only
// route/rule checks), while isSupervisor gates eligibility to be cited
// as the authorizing supervisor on a supervisorOverride clock event
// (firestore.rules' isActiveSupervisor() checks only this field, never
// the role claim). Both false is a valid "linked but no elevated role"
// state - dashboardRole still falls back to "supervisor" as the claim
// floor for any linked account (so they keep basic app login and can
// still clock themselves/others in and out), they just can't reach the
// dashboard or authorize overrides. To promote an employee with no
// linked account yet, use the invite flow (invites/{id} with
// linkExistingEmployeeId) or setEmployeePinSupervisor instead. To remove
// the login/account entirely, use deleteEmployee.
export const setEmployeeRole = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: Team role toggles = "Invite admins / supervisors"; changing an
  // existing admin also needs the D5 hierarchy (owner / Full access only).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "invites");
  const callerCompanyId = caller.companyId;

  const parsed = setEmployeeRoleSchema.safeParse(request.data ?? {});
  if (!parsed.success) {
    throw new HttpsError("invalid-argument", parsed.error.issues[0]?.message ?? "Invalid request.");
  }
  const input = parsed.data;
  const employeeId = input.employeeId;
  const isAdmin = input.isAdmin === true;
  // Task 5 v2 (A): appType = the radio. Old website builds send only the
  // three switches; map them to the same fields as before.
  const appType: AppType | null = input.appType ?? null;
  const isKiosk = appType ? appType === "kiosk" : input.isKiosk === true;
  const isSupervisor = appType ? appType === "supervisor" : input.isSupervisor === true;
  if (isKiosk && (isAdmin || isSupervisor)) {
    throw new HttpsError("invalid-argument", "Kiosk access can't be combined with Supervisor or Admin access.");
  }
  const employeeRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("employees")
    .doc(employeeId);
  const employeeSnap = await employeeRef.get();
  if (!employeeSnap.exists) {
    throw new HttpsError("not-found", "Employee not found.");
  }
  const employee = employeeSnap.data() as {
    linkedUserId?: string;
    appAccess?: boolean;
    kiosk?: boolean;
    active?: boolean;
    lastEventType?: string | null;
    appType?: string;
  };
  const wasKiosk = employee.kiosk === true;
  if (isKiosk && !wasKiosk) {
    await requireCanTurnKioskOn(callerCompanyId, employeeId, employee);
  }
  if (!isKiosk && wasKiosk && employee.active === true) {
    // Back into the counts (onEmployeeWrite): needs room under the caps.
    const company = (await db.collection("companies").doc(callerCompanyId).get()).data() as EmployeeCapFields | undefined;
    if (isOverActiveCap(company) || isOverTotalCap(company)) {
      throw new HttpsError("failed-precondition", "You're at your employee limit. Deactivate someone or upgrade first.");
    }
  }
  const linkedUserId = employee.linkedUserId;
  if (!linkedUserId) {
    throw new HttpsError(
      "failed-precondition",
      "This employee has no linked account yet - invite them first."
    );
  }

  const userRef = db.collection("users").doc(linkedUserId);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    throw new HttpsError("not-found", "Linked account not found.");
  }
  // Company must always keep >=1 owner - the owner's role can never be
  // changed through this action (there is no employee-level path back to
  // them in the first place, since the signup account never gets an
  // employee doc, but this guard makes the invariant explicit).
  const linkedUser = userSnap.data() as { role?: string; adminAccess?: unknown };
  if (linkedUser.role === "owner") {
    throw new HttpsError("failed-precondition", "The company owner's role can't be changed here.");
  }
  const wasAdmin = linkedUser.role === "admin";
  if (wasAdmin) {
    const check = canManageAdmin({
      callerUid: caller.uid,
      caller: caller.access,
      targetUid: linkedUserId,
      target: resolveAdminAccess("admin", linkedUser.adminAccess),
    });
    if (!check.ok) throw new HttpsError("permission-denied", check.reason);
  }

  // Employee App: a login that came from the employee app (appAccess)
  // drops back to the "employee" role when both toggles are turned off,
  // instead of the legacy "supervisor" floor below. Every employee doc
  // without appAccess resolves exactly as before (admin, else supervisor).
  // Task 5 v2: picking the Employee app gives the login the Employee App
  // (appAccess), so a supervisor/admin switched to it works there too.
  const appAccess = appType === "employee" ? true : employee.appAccess;
  const dashboardRole = loginRoleFor({ kiosk: isKiosk, isAdmin, isSupervisor, appAccess, appType: appType ?? employee.appType });

  // RC1: claims FIRST, then the users doc. The signed-in app watches
  // users/{uid}; the moment role/roleChangedAt change it forces a token
  // refresh, which must already get the new claims (otherwise it would
  // route by a role the rules don't grant yet).
  // kiosk is written only when it is (or was) involved, so every other
  // record keeps exactly the fields it had.
  await employeeRef.update({
    isSupervisor,
    isAdmin,
    ...(isKiosk || wasKiosk ? { kiosk: isKiosk } : {}),
    // Only written by the new radio, so old records keep their exact shape.
    ...(appType ? { appType, ...(appType === "employee" ? { appAccess: true } : {}) } : {}),
  });
  // Task 4 (D9/D16): a NEW admin starts with no sites + no permissions (the
  // website opens the Permissions modal right after); an admin who stays
  // an admin keeps their access; leaving admin drops it.
  const becomesAdmin = dashboardRole === "admin";
  if (becomesAdmin && !wasAdmin) {
    await userRef.update({ adminAccess: NEW_ADMIN_ACCESS });
  } else if (!becomesAdmin && wasAdmin) {
    await userRef.update({ adminAccess: admin.firestore.FieldValue.delete() });
  }
  await writeRoleClaims(linkedUserId, {
    role: dashboardRole,
    companyId: callerCompanyId,
    employeeId,
  });
  // Task 5 v2 (A): appMode on the users doc too (same value as the claim),
  // so the signed-in app sees an admin's app-type change as a role change
  // (orbitworks-app/lib/roleSync.js appRole) and refreshes its token.
  const adminAppMode =
    dashboardRole === "admin" ? appModeFor({ isAdmin, isSupervisor, appAccess, appType: appType ?? employee.appType }) : null;
  await userRef.update({
    role: dashboardRole,
    appMode: adminAppMode && adminAppMode !== "supervisor" ? adminAppMode : admin.firestore.FieldValue.delete(),
    roleChangedAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { success: true };
});

// Task 5 (K3, K4, K7): Kiosk access needs the flag, Pro, a record that is
// not a person's own Employee App login, and nobody clocked in on it.
async function requireCanTurnKioskOn(
  companyId: string,
  employeeId: string,
  employee: { appAccess?: boolean; lastEventType?: string | null }
): Promise<void> {
  if (!KIOSK_ENABLED.value()) {
    throw new HttpsError("failed-precondition", "Kiosk mode isn't available yet.");
  }
  const company = (await db.collection("companies").doc(companyId).get()).data();
  if (!isProPlan(company?.planTier as string | undefined)) {
    throw new HttpsError("failed-precondition", "Kiosk access is a Pro feature.");
  }
  if (employee.appAccess === true) {
    throw new HttpsError(
      "failed-precondition",
      "This person uses the Employee App with their own login. Invite the tablet as a Kiosk instead."
    );
  }
  if (employee.lastEventType && employee.lastEventType !== "out") {
    throw new HttpsError("failed-precondition", "This record is clocked in. Clock it out first.");
  }
  // Task 5 v2 (C a): kiosk records are left out of every report, so a
  // record with any clock history would lose those hours. Use Invites ->
  // Kiosk for a new tablet login instead.
  const history = await db
    .collection("companies").doc(companyId).collection("clockEvents")
    .where("employeeId", "==", employeeId).limit(1).get();
  if (!history.empty) {
    throw new HttpsError(
      "failed-precondition",
      "This person has clock history, so they can't become a kiosk. Invite the tablet as a Kiosk instead."
    );
  }
}

// Grants or revokes PIN-only supervisor override access for an employee
// with no linked login - they can authorize clock-in overrides and
// start/end breaks for others on mobile using just their PIN, without
// ever getting an invite email or an app/dashboard account. Separate
// from setEmployeeRole above, which only handles employees who already
// have a linked account: an employee granted access here stays
// unlinked, and firestore.rules' isActiveSupervisor() only ever checks
// the employee doc's isSupervisor/active fields, never linkedUserId, so
// this is sufficient on its own for override authority. Adding an email
// later (Edit Employee modal) upgrades them to a real invite through the
// normal linkExistingEmployeeId flow instead of this callable.
export const setEmployeePinSupervisor = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "invites" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "invites");
  const callerCompanyId = caller.companyId;

  const employeeId = (request.data && request.data.employeeId ? String(request.data.employeeId) : "").trim();
  const isSupervisor = !!(request.data && request.data.isSupervisor);
  if (!employeeId) {
    throw new HttpsError("invalid-argument", "employeeId is required.");
  }
  await requireCanManageEmployees(caller, [employeeId]);

  const employeeRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("employees")
    .doc(employeeId);
  const employeeSnap = await employeeRef.get();
  if (!employeeSnap.exists) {
    throw new HttpsError("not-found", "Employee not found.");
  }
  const employee = employeeSnap.data() as { linkedUserId?: string };
  if (employee.linkedUserId) {
    throw new HttpsError(
      "failed-precondition",
      "This employee already has a login - use the role toggle instead."
    );
  }

  await employeeRef.update({ isSupervisor });

  return { success: true };
});

// Audit 12/02 (item 2): the counts are RECOUNTED (count() aggregations)
// instead of +1 / -1, so a duplicate or retried event can never drift them.
// The recount runs in a transaction that reads the company doc first: two
// triggers at once conflict there, and the one that commits last always
// counted after the other's write - the newest count wins. That makes the
// handler idempotent, so retries are on (a transient failure no longer
// leaves the counts wrong until the next employee write). A deleted
// company is left alone (no retry loop, no recreated doc).
export async function recountEmployees(companyId: string): Promise<{ activeEmployeeCount: number; totalEmployeeCount: number } | null> {
  const companyRef = db.collection("companies").doc(companyId);
  const employeesRef = companyRef.collection("employees");
  return db.runTransaction(async (tx) => {
    const companySnap = await tx.get(companyRef);
    if (!companySnap.exists) return null;
    const [totalSnap, activeSnap, kiosksSnap] = await Promise.all([
      tx.get(employeesRef.count()),
      tx.get(employeesRef.where("active", "==", true).count()),
      tx.get(kioskRecordsQuery(employeesRef)),
    ]);
    // Task 5 (K8): kiosk records never count.
    const counts = withoutKiosks({ active: activeSnap.data().count, total: totalSnap.data().count }, kiosksSnap);
    const next = { activeEmployeeCount: counts.active, totalEmployeeCount: counts.total };
    const data = companySnap.data() ?? {};
    if (data.activeEmployeeCount !== next.activeEmployeeCount || data.totalEmployeeCount !== next.totalEmployeeCount) {
      tx.update(companyRef, next);
    }
    return next;
  });
}

export const onEmployeeWrite = onDocumentWritten(
  { document: "companies/{companyId}/employees/{employeeId}", retry: true },
  async (event) => {
    const companyId = event.params.companyId;
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();

    // totalEmployeeCount = the number of employee docs (recounted on create /
    // delete), active or not - it is the "total" half of the
    // active/total employee cap pair (see lib/stripe/tiers.ts PriceTier.
    // totalCap), capping how many employee records a company can keep
    // around at all rather than how many can be active at once.
    // Task 5 (K8): a kiosk record (shared tablet) never counts - turning
    // Kiosk access on takes it out of both counts, turning it off puts it
    // back (setEmployeeRole checks the caps before that).
    const existedBefore = before !== undefined && before.kiosk !== true;
    const existsAfter = after !== undefined && after.kiosk !== true;

    const wasActive = before ? before.active === true && before.kiosk !== true : false;
    const isActive = after ? after.active === true && after.kiosk !== true : false;

    if (wasActive === isActive && existedBefore === existsAfter) return;

    await recountEmployees(companyId);
  }
);

// One-time (but idempotent - safe to run more than once, same convention
// as backfillEmployeePins in pins.ts) repair for companies that had
// employee docs before totalEmployeeCount started being tracked by
// onEmployeeWrite above: it only ever applies +1/-1 deltas going forward,
// so a company's existing doc count at the moment this deployed would
// otherwise never be reflected. Recounts the employees subcollection
// directly and overwrites totalEmployeeCount with the true count.
export const backfillTotalEmployeeCount = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;

  const employeesRef = db.collection("companies").doc(callerCompanyId).collection("employees");
  const [countSnap, kiosksSnap] = await Promise.all([employeesRef.count().get(), kioskRecordsQuery(employeesRef).get()]);
  // Task 5 (K8): kiosk records never count.
  const totalEmployeeCount = withoutKiosks({ active: 0, total: countSnap.data().count }, kiosksSnap).total;

  await db.collection("companies").doc(callerCompanyId).update({ totalEmployeeCount });

  return { success: true, totalEmployeeCount };
});

export const reassignEmployeeSubcontractor = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;

  const employeeId = (request.data && request.data.employeeId ? String(request.data.employeeId) : "").trim();
  const rawNewSubcontractorId = request.data ? request.data.newSubcontractorId : undefined;
  const newSubcontractorId =
    rawNewSubcontractorId === null || rawNewSubcontractorId === undefined || rawNewSubcontractorId === ""
      ? null
      : String(rawNewSubcontractorId).trim();
  const reason = request.data && typeof request.data.reason === "string"
    ? request.data.reason.trim()
    : undefined;

  if (!employeeId) {
    throw new HttpsError("invalid-argument", "employeeId is required.");
  }

  const employeeRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("employees")
    .doc(employeeId);
  const employeeSnap = await employeeRef.get();
  if (!employeeSnap.exists) {
    throw new HttpsError("not-found", "Employee not found.");
  }
  const employee = employeeSnap.data() as {
    subcontractorId?: string | null;
    subcontractorName?: string | null;
  };

  const previousSubcontractorId = employee.subcontractorId ?? null;
  const previousSubcontractorName = employee.subcontractorName ?? null;

  if (previousSubcontractorId === newSubcontractorId) {
    throw new HttpsError("failed-precondition", "Employee is already assigned to that company.");
  }

  let newSubcontractorName: string | null = null;
  if (newSubcontractorId) {
    const subcontractorRef = db
      .collection("companies")
      .doc(callerCompanyId)
      .collection("subcontractors")
      .doc(newSubcontractorId);
    const subcontractorSnap = await subcontractorRef.get();
    if (!subcontractorSnap.exists) {
      throw new HttpsError("not-found", "Subcontractor not found.");
    }
    const subcontractor = subcontractorSnap.data() as { name?: string; active?: boolean };
    if (!subcontractor.active) {
      throw new HttpsError("failed-precondition", "Subcontractor is not active.");
    }
    newSubcontractorName = subcontractor.name ?? "Unknown";
  }

  let changedByName = "Admin";
  const callerSnap = await db.collection("users").doc(request.auth.uid).get();
  if (callerSnap.exists) {
    const callerData = callerSnap.data() as { name?: string };
    if (callerData.name) {
      changedByName = callerData.name;
    }
  }

  const assignmentRecord = {
    previousSubcontractorId,
    previousSubcontractorName,
    newSubcontractorId,
    newSubcontractorName,
    changedByUid: request.auth.uid,
    changedByName,
    changedAt: admin.firestore.Timestamp.now(),
    ...(reason ? { reason } : {}),
  };

  // subcontractorId/subcontractorName/subcontractorHistory are blocked
  // from direct client writes in firestore.rules - this Admin SDK call
  // is the only path that can change them. Clock events already in
  // existence for this employee are left untouched (they keep whatever
  // company was in effect when they were created); only new clock
  // events created after this point will snapshot the new company.
  await employeeRef.update({
    subcontractorId: newSubcontractorId,
    subcontractorName: newSubcontractorName,
    subcontractorHistory: admin.firestore.FieldValue.arrayUnion(assignmentRecord),
  });

  return { success: true };
});

// Permanently deletes an employee record, no matter the role (plain
// employee, supervisor, or admin) or current active/inactive status.
// clockEvents, timesheetApprovals, overrideEvents, and shiftNotes are
// NEVER touched - they all denormalize employeeName/siteName/etc at
// write time, so historical timesheets and reports keep reading
// correctly without this doc existing. If linked, the Auth account and
// users/{uid} doc are deleted first (so the same email can be invited
// fresh later - Firebase Auth enforces unique emails per project), any
// pending invite for that email is cleared, and the employee's PIN
// reservation is released so a future employee can reuse it.
//
// Shared by deleteEmployee and deleteEmployeesBulk below so the
// close-session -> delete-auth -> release-pin/invites/doc sequence (and
// its failure-window ordering, see the comment inline) only lives once.
async function deleteEmployeeRecord(
  callerCompanyId: string,
  employeeId: string,
  callerUid: string
): Promise<void> {
  const employeeRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("employees")
    .doc(employeeId);
  const employeeSnap = await employeeRef.get();
  if (!employeeSnap.exists) {
    throw new HttpsError("not-found", "Employee not found.");
  }
  const employee = employeeSnap.data() as { linkedUserId?: string; pin?: string; photoUrl?: string };
  const linkedUserId = employee.linkedUserId;

  // Every face photo of this employee goes now, not on a later sweep: the
  // file photoUrl points at plus the whole employees/{id}/ folder
  // (reference.jpg, Employee App selfie/ originals, supervisor app
  // updates/ incl. retained old photos) - functions/src/facePhotos.ts.
  // Clock events and their photos stay (90-day schedule). The
  // employeeConsents record is kept as proof, stamped faceDataDeletedAt.
  try {
    await deleteEmployeeFacePhotos(callerCompanyId, employeeId, employee.photoUrl ?? null);
  } catch (err) {
    console.warn("Failed to delete employee face photos on delete", { callerCompanyId, employeeId, error: String(err) });
  }
  await markConsentFaceDataDeleted(callerCompanyId, employeeId, "employeeDeleted");

  let email: string | null = null;

  if (linkedUserId) {
    const userRef = db.collection("users").doc(linkedUserId);
    const userSnap = await userRef.get();
    const userData = userSnap.data() as { email?: string; role?: string } | undefined;
    // Company must always keep >=1 owner. Structurally the owner never
    // has an employees doc in the first place, but this guard makes it
    // explicit rather than relying on that being true forever.
    if (userData?.role === "owner") {
      throw new HttpsError("failed-precondition", "The company owner's access can't be removed.");
    }
    email = userData?.email ?? null;
  }

  // Closes any still-open clock session before anything else - pure
  // Firestore, safe to retry, and doesn't depend on Auth state, so it
  // runs before the Auth/user deletion below rather than after. That
  // keeps the only real failure window to the final batch.commit()
  // itself: if this threw after the Auth account were already gone, the
  // employee doc would survive pointing at a dead linkedUserId, making
  // the Edit Employee modal claim a login still works when it doesn't.
  await closeOpenSessionForDeactivation(callerCompanyId, employeeId, callerUid);

  if (linkedUserId) {
    const userRef = db.collection("users").doc(linkedUserId);
    try {
      await admin.auth().deleteUser(linkedUserId);
    } catch (err) {
      if ((err as { code?: string } | null)?.code !== "auth/user-not-found") throw err;
    }
    await userRef.delete();
  }

  const batch = db.batch();
  const currentPin = await readEmployeePin(callerCompanyId, employeeId, employee);
  if (currentPin) {
    batch.delete(
      db.collection("companies").doc(callerCompanyId).collection("pins").doc(currentPin)
    );
  }
  batch.delete(employeePinRef(callerCompanyId, employeeId));
  // Phase 5: the earlier PINs go with the employee.
  batch.delete(pinHistoryRef(callerCompanyId, employeeId));
  if (email) {
    const invitesSnap = await db
      .collection("invites")
      .where("companyId", "==", callerCompanyId)
      .where("email", "==", email.toLowerCase())
      .get();
    for (const inviteDoc of invitesSnap.docs) {
      batch.delete(inviteDoc.ref);
    }
  }
  // Employee App "Invite to app" invites for this row (Phase 3B): revoke
  // any still pending, so the link dies with the row.
  for (const ref of await pendingInviteRefsForRow(callerCompanyId, employeeId)) {
    batch.update(ref, { status: "revoked", revokedAt: admin.firestore.FieldValue.serverTimestamp(), revokedByUid: callerUid });
  }
  batch.delete(employeeRef);
  await batch.commit();
}

export const deleteEmployee = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;

  const employeeId = (request.data && request.data.employeeId ? String(request.data.employeeId) : "").trim();
  if (!employeeId) {
    throw new HttpsError("invalid-argument", "employeeId is required.");
  }
  await requireCanManageEmployees(caller, [employeeId]);

  await deleteEmployeeRecord(callerCompanyId, employeeId, request.auth.uid);

  return { success: true };
});

// Bulk counterpart used by the billing downgrade flow: when switching to a
// plan whose totalCap is below the company's current total employee record
// count, deactivating alone can't fix it (inactive records still count
// toward totalEmployeeCount), so the client has the admin pick records to
// permanently delete instead. Processes ids sequentially (deleteEmployeeRecord
// does Auth + Firestore work per employee, not a single batch) and skips
// ids that no longer exist, same tolerance as deactivateEmployeesBulk.
// Audit 12/02 (item 2): capped at 100, 3 at a time; every row is reported
// (failed[] instead of stopping at the first error).
export const deleteEmployeesBulk = onCall({ timeoutSeconds: 300 }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;

  const employeeIds = readIds(request.data?.employeeIds);
  if (employeeIds.length === 0) {
    throw new HttpsError("invalid-argument", "employeeIds is required.");
  }
  if (employeeIds.length > MAX_BULK_DELETE) {
    throw new HttpsError("invalid-argument", `Cannot delete more than ${MAX_BULK_DELETE} at once.`);
  }
  await requireCanManageEmployees(caller, employeeIds);

  const succeeded: string[] = [];
  const failed: BulkFailure[] = [];
  const uid = request.auth.uid;
  await mapLimit(employeeIds, 3, async (employeeId) => {
    try {
      await deleteEmployeeRecord(callerCompanyId, employeeId, uid);
      succeeded.push(employeeId);
    } catch (err) {
      if (!(err instanceof HttpsError && err.code === "not-found")) {
        console.error("deleteEmployeesBulk: row failed", { companyId: callerCompanyId, employeeId, err });
      }
      failed.push({ id: employeeId, reason: failureReason(err) });
    }
  });

  const result: BulkResult = { succeeded, failed };
  return { success: failed.length === 0, deletedCount: succeeded.length, ...result };
});
