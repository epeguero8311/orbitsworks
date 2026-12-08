import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import * as admin from "firebase-admin";
import { db, isOverActiveCap, isOverTotalCap, EmployeeCapFields } from "./shared";
import { createPinChangedAlert } from "./alerts";
import { employeeDocPinOnCreate, employeePinData, employeePinRef, readEmployeePin } from "./lib/employeePin";
import {
  adminProofSchema,
  birthdaySchema,
  duplicateError,
  findDuplicateEmployee,
  pinFreeFor,
  requireCreateCaller,
} from "./employeeCreateExtras";
import { z } from "zod";
import { copySelfieToPhoto } from "./lib/signupShared";
import { NAME_MAX_LENGTH } from "./lib/nameLimits";
import { isBillingBlocked } from "./lib/billingStatus";

const createEmployeeExtrasSchema = z.object({ dob: birthdaySchema.optional(), adminProof: adminProofSchema.optional() }).strict();

// Task 5 v2 (G): the kiosk's Create account photo, uploaded by the kiosk to
// kioskSignups/{employeeId}/reference.jpg (storage.rules: kiosk create
// only, never read). Must be an image made in the last day.
async function kioskReferencePhoto(companyId: string, employeeId: string): Promise<string> {
  const src = `companies/${companyId}/kioskSignups/${employeeId}/reference.jpg`;
  const file = admin.storage().bucket().file(src);
  const [exists] = await file.exists();
  if (!exists) throw new HttpsError("failed-precondition", "The photo didn't upload. Try again.", { reason: "noPhoto" });
  const [meta] = await file.getMetadata();
  const created = meta.timeCreated ? Date.parse(String(meta.timeCreated)) : 0;
  if (!String(meta.contentType ?? "").startsWith("image/") || Date.now() - created > 24 * 60 * 60 * 1000) {
    throw new HttpsError("failed-precondition", "The photo didn't upload. Try again.", { reason: "noPhoto" });
  }
  const url = await copySelfieToPhoto(src, `companies/${companyId}/employees/${employeeId}/reference.jpg`);
  await file.delete().catch(() => undefined);
  return url;
}

// Mirrors orbitworks-app/lib/validators/createEmployee.js's JUNK_PINS - keep
// both in sync by hand (no shared package across the app/web boundary, same
// convention as isProPlan/FREE_EMPLOYEE_CAP elsewhere in this file's siblings).
export const JUNK_PINS = new Set([
  "0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999",
  "1234", "4321", "0123", "1212", "2580",
]);

// How far back a phone's own "this happened at" time is trusted for an
// offline create/edit. Anything older, in the future, or missing falls back
// to server time - a wrong phone clock must never put an edit far in the
// past or ahead of edits that really came later.
const MAX_CLIENT_TIME_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function clientTimeOrNow(value: unknown): admin.firestore.Timestamp {
  const now = Date.now();
  if (typeof value === "number" && Number.isFinite(value) && value <= now && value >= now - MAX_CLIENT_TIME_AGE_MS) {
    return admin.firestore.Timestamp.fromMillis(value);
  }
  return admin.firestore.Timestamp.fromMillis(now);
}
// Shape of a client-generated Firestore auto-ID (doc(collection(...)).id) -
// see employeeQueue.js on the app side for where this is created. Also
// reused by updateEmployee.ts for the updateId it validates (same
// client-generated-auto-id shape, different collection).
export const EMPLOYEE_ID_REGEX = /^[A-Za-z0-9_-]{10,40}$/;

// Exported for updateEmployee.ts (Update Employee, mobile) - same
// admin/owner/supervisor gate, no reason to re-derive it.
export function requireCreatorAuth(request: { auth?: { uid: string; token: Record<string, unknown> } }): {
  companyId: string;
  uid: string;
} {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  const role = request.auth.token.role as string | undefined;
  const companyId = request.auth.token.companyId as string | undefined;
  if (!companyId || (role !== "admin" && role !== "owner" && role !== "supervisor")) {
    throw new HttpsError("permission-denied", "Not authorized.");
  }
  return { companyId, uid: request.auth.uid };
}

// Same transactional reservation primitive as reserveNewPin (pins.ts) - doc
// ID as the lock, so two concurrent calls can never both win the same PIN -
// but tries the caller's own on-device guess first (so the PIN already shown
// to the person offline usually survives sync unchanged), and skips the
// junk list entirely for both that guess and every fallback candidate.
export async function reserveNonJunkPin(companyId: string, clientPin: string | null, holderUid?: string): Promise<string> {
  const pinsRef = db.collection("companies").doc(companyId).collection("pins");
  const maxAttempts = 20;

  const tryCandidate = async (candidate: string): Promise<boolean> => {
    const candidateRef = pinsRef.doc(candidate);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(candidateRef);
      // Task 5 v2 (E): this caller's own PIN hold (reserveEmployeePin), or
      // an expired hold, counts as free.
      if (snap.exists && !(holderUid && pinFreeFor(snap.data(), holderUid, Date.now()))) return false;
      tx.set(candidateRef, { employeeId: null, updatedAt: admin.firestore.Timestamp.now() });
      return true;
    });
  };

  if (clientPin && /^\d{4}$/.test(clientPin) && !JUNK_PINS.has(clientPin)) {
    if (await tryCandidate(clientPin)) return clientPin;
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let candidate: string;
    do {
      candidate = Math.floor(1000 + Math.random() * 9000).toString();
    } while (JUNK_PINS.has(candidate));
    if (await tryCandidate(candidate)) return candidate;
  }

  throw new HttpsError("resource-exhausted", "Could not generate a unique PIN. Try again.");
}

// Creates an employee from the mobile app (supervisors and admins, gated by
// companies/{id}.appSettings.allowAppEmployeeCreate) - the future face
// enrollment step reads faceStatus: "not_enrolled" off newly created
// employees and flips it once AWS Rekognition enrolls their reference photo.
//
// employeeId and photoUrl are supplied by the caller instead of generated
// here: the client (lib/employeeQueue.js) generates the doc ID locally,
// uploads the photo straight to Storage at that ID's path, and only then
// calls this function - so the PIN reservation and the Firestore doc write
// land in one atomic batch, exactly like addEmployee's pattern, with no
// separate "link the photo afterward" step or rollback callable needed. A
// failure between the Storage upload and this call succeeding just leaves
// an orphaned Storage blob (same accepted risk clock-in photos already
// have in queueSync.js) - the local queue retries this same call until the
// employee doc actually exists.
export const createEmployee = onCall(async (request) => {
  const data = request.data ?? {};
  // Task 5 v2: birthday (new app builds always send it; old 1.1.5 builds
  // don't, so it stays optional here) + the kiosk's admin proof.
  const extras = createEmployeeExtrasSchema.safeParse({ dob: data.dob ?? undefined, adminProof: data.adminProof ?? undefined });
  if (!extras.success) throw new HttpsError("invalid-argument", extras.error.issues[0]?.message ?? "Invalid request.");
  const dob = extras.data.dob ?? null;
  // Task 4: an admin needs "Create / edit employees" (supervisors unchanged).
  // Task 5 v2 (G): a kiosk with Create account on (+ admin PIN if required).
  const { companyId, uid, kind } = await requireCreateCaller(request, extras.data.adminProof);

  const employeeId = typeof data.employeeId === "string" ? data.employeeId.trim() : "";
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const photoUrl = typeof data.photoUrl === "string" ? data.photoUrl.trim() : "";
  const clientPin =
    data.clientPin !== undefined && data.clientPin !== null ? String(data.clientPin).trim() : null;
  // Mobile notice-before-capture (Terms Section 4.1) - see
  // updateEmployee.ts's matching field for why this is the tap moment,
  // not the sync moment, and what it does and doesn't prove.
  const photoNoticeShownAtMs =
    typeof data.photoNoticeShownAt === "number" && Number.isFinite(data.photoNoticeShownAt)
      ? data.photoNoticeShownAt
      : null;
  // When the employee was created on the phone (offline creates can sync
  // much later). Older app builds don't send it -> server time, as before.
  const createdAt = clientTimeOrNow(data.clientCreatedAt);

  if (!EMPLOYEE_ID_REGEX.test(employeeId)) {
    throw new HttpsError("invalid-argument", "Invalid employeeId.");
  }
  if (!name || name.length > NAME_MAX_LENGTH) {
    throw new HttpsError("invalid-argument", "A valid name is required.");
  }
  if (!photoUrl && kind !== "kiosk") {
    throw new HttpsError("invalid-argument", "A reference photo is required.");
  }
  // Confirms the URL actually points at THIS employee's own reference photo
  // path rather than an arbitrary URL, so a forged photoUrl can't get linked
  // to someone else's employee record.
  const expectedPathFragment = encodeURIComponent(
    `companies/${companyId}/employees/${employeeId}/reference.jpg`
  );
  if (kind !== "kiosk" && !photoUrl.includes(expectedPathFragment)) {
    throw new HttpsError("invalid-argument", "photoUrl does not match the expected path.");
  }

  const companyRef = db.collection("companies").doc(companyId);
  const employeeRef = companyRef.collection("employees").doc(employeeId);

  const existingSnap = await employeeRef.get();
  if (existingSnap.exists) {
    // Idempotent replay: the same caller retrying after an earlier attempt's
    // response never reached the device (app kill, dropped connection right
    // after the batch committed below) - see employeeQueueSync.js's
    // retry-safe-by-employeeId design. Never replays for a different caller
    // or a genuinely different employee that happens to reuse this ID (an
    // astronomically unlikely random-ID collision) - both fall through as
    // 'already-exists' instead.
    const existing = existingSnap.data() as { createdByUid?: string; name?: string; pin?: string };
    if (existing.createdByUid === uid && existing.name === name) {
      const existingPin = (await readEmployeePin(companyId, employeeId, existing)) ?? undefined;
      return {
        employeeId,
        pin: existingPin,
        pinChanged: clientPin != null && existingPin !== clientPin,
      };
    }
    throw new HttpsError("already-exists", "Employee already exists.");
  }

  const companySnap = await companyRef.get();
  const company = companySnap.data() as
    | (EmployeeCapFields & {
        appSettings?: { allowAppEmployeeCreate?: boolean };
        subscriptionStatus?: string;
      })
    | undefined;

  if (company?.appSettings?.allowAppEmployeeCreate === false) {
    throw new HttpsError("failed-precondition", "Creating employees from the app is turned off.");
  }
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

  if (dob && (await findDuplicateEmployee(companyId, name, dob, employeeId))) throw duplicateError();

  // A kiosk can't read Storage: it uploads to kioskSignups/{id}/ (create
  // only) and the server copies that to reference.jpg here.
  const finalPhotoUrl = kind === "kiosk" ? await kioskReferencePhoto(companyId, employeeId) : photoUrl;

  const pin = await reserveNonJunkPin(companyId, clientPin, uid);

  const batch = db.batch();
  batch.set(employeeRef, {
    name,
    photoUrl: finalPhotoUrl,
    ...(dob ? { dob } : {}),
    ...(kind === "kiosk" ? { createdVia: "kiosk" } : {}),
    active: true,
    faceStatus: "not_enrolled",
    assignedSiteIds: [],
    ...employeeDocPinOnCreate(pin),
    createdByUid: uid,
    createdAt,
    syncedAt: admin.firestore.FieldValue.serverTimestamp(),
    // Per-field edit times for last-edit-wins (see updateEmployeeProfile).
    fieldEditedAt: { name: createdAt, photoUrl: createdAt, pin: createdAt, ...(dob ? { dob: createdAt } : {}) },
    ...(photoNoticeShownAtMs
      ? { photoNoticeAck: { uid, shownAt: admin.firestore.Timestamp.fromMillis(photoNoticeShownAtMs) } }
      : {}),
  });
  batch.set(companyRef.collection("pins").doc(pin), { employeeId, updatedAt: admin.firestore.Timestamp.now() });
  batch.set(employeePinRef(companyId, employeeId), employeePinData(pin));
  await batch.commit();

  const pinChanged = clientPin != null && pin !== clientPin;
  if (pinChanged) {
    await createPinChangedAlert(companyId, employeeId, name, pin, employeeId, admin.firestore.Timestamp.now());
  }

  return { employeeId, pin, pinChanged };
});
