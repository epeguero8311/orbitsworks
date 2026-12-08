import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import * as admin from "firebase-admin";
import { db } from "./shared";
import { requireCreatorAuth, EMPLOYEE_ID_REGEX, clientTimeOrNow } from "./createEmployee";
import { NAME_MAX_LENGTH } from "./lib/nameLimits";
import { reservePinOrReplacement } from "./pins";
import { DEVICE_ID_REGEX } from "./clockEvents";
import {
  REKOGNITION_ACCESS_KEY_ID,
  REKOGNITION_SECRET_ACCESS_KEY,
  isProCompany,
  downloadImage,
  storagePathFromDownloadUrl,
  compareReferencePhotos,
} from "./rekognition";
import { createEmployeeUpdatedAlert, createPinChangedAlert } from "./alerts";
import { readEmployeePin } from "./lib/employeePin";
import { requirePermissionIfAdmin } from "./adminAccess";
import { birthdaySchema, duplicateError, findDuplicateEmployee } from "./employeeCreateExtras";
import { isBillingBlocked } from "./lib/billingStatus";

const UPDATED_BY_NAME_MAX_LENGTH = 100;
const RETAINED_PHOTO_MS = 30 * 24 * 60 * 60 * 1000;

type UpdateEmployeeCompany = {
  appSettings?: { allowAppEmployeeUpdate?: boolean };
  subscriptionStatus?: string;
};

type UpdateEmployeeDoc = {
  name?: string;
  photoUrl?: string;
  pin?: string;
  active?: boolean;
  lastUpdateId?: string;
  lastPinUpdateId?: string;
  dob?: string;
  fieldEditedAt?: {
    name?: admin.firestore.Timestamp;
    photoUrl?: admin.firestore.Timestamp;
    pin?: admin.firestore.Timestamp;
    dob?: admin.firestore.Timestamp;
  };
  faceReference?: { status?: string; photoUrl?: string };
};

// Update Employee (mobile) - lets a supervisor/admin edit an employee's
// name and/or reference photo from the app (createEmployee.ts's sibling
// for edits instead of creation). Same requireCreatorAuth gate
// (admin/owner/supervisor), same idempotent-replay-by-client-id pattern,
// same "the client already did the Storage upload, this just links/
// validates it" shape - the only genuinely new piece is the old-vs-new
// face compare (rekognition.ts's compareReferencePhotos), used purely to
// pick the Employee Updated alert's severity.
//
// The photo is uploaded by the client to a NEW path
// (.../employees/{employeeId}/updates/{updateId}.jpg), never overwriting
// the existing reference.jpg in place - that's what lets the OLD photo
// keep existing on its own, untouched, for the 30-day retention window
// (see alerts.ts's cleanupRetainedEmployeePhotos/onEmployeeUpdateAlertDismissed),
// without a separate archive-copy step. photoUrl is just a Storage
// download URL everywhere else in this codebase (the path is extracted
// from it at read time, see rekognition.ts), so nothing else needs to know
// the path shape changed.
export const updateEmployeeProfile = onCall(
  { secrets: [REKOGNITION_ACCESS_KEY_ID, REKOGNITION_SECRET_ACCESS_KEY] },
  async (request) => {
    const { companyId, uid } = requireCreatorAuth(request);

    const data = request.data ?? {};
    const employeeId = typeof data.employeeId === "string" ? data.employeeId.trim() : "";
    const updateId = typeof data.updateId === "string" ? data.updateId.trim() : "";
    const name = typeof data.name === "string" ? data.name.trim() : undefined;
    const photoUrl = typeof data.photoUrl === "string" ? data.photoUrl.trim() : undefined;
    const deviceId = typeof data.deviceId === "string" ? data.deviceId.trim() : null;
    // Mobile notice-before-capture (Terms Section 4.1) - the client-side
    // moment the supervisor/admin tapped "I understand" on the identity-
    // verification notice shown before the camera opened, not the moment
    // this call lands (which can be much later for an offline queue
    // replay). Only meaningful when a new photo is actually being set;
    // ignored for a name-only edit. This logs that the notice was shown -
    // it does not replace the Customer's own written employee notice/
    // consent obligation (Terms Section 4.1, Biometric Data Policy
    // Section 3).
    const photoNoticeShownAtMs =
      typeof data.photoNoticeShownAt === "number" && Number.isFinite(data.photoNoticeShownAt)
        ? data.photoNoticeShownAt
        : null;
    // PIN edit (admins/owners only - same permission as the web's
    // setEmployeePin). Goes through the pins reservation index like every
    // other PIN write; a PIN another employee already holds is replaced
    // with a new unique one rather than rejected, since an offline phone
    // already let the person use it.
    const pin = data.pin !== undefined && data.pin !== null ? String(data.pin).trim() : undefined;
    // Task 5 v2 (F): birthday (YYYY-MM-DD). Old app builds never send it.
    const dobParsed = data.dob === undefined || data.dob === null ? null : birthdaySchema.safeParse(data.dob);
    if (dobParsed && !dobParsed.success) {
      throw new HttpsError("invalid-argument", dobParsed.error.issues[0]?.message ?? "Enter a real birthday.");
    }
    const dob = dobParsed?.success ? dobParsed.data : undefined;
    const role = request.auth?.token.role as string | undefined;
    // Task 4: an admin needs "Create / edit employees" (supervisors unchanged).
    await requirePermissionIfAdmin(request, "employees");
    // When the edit was made on the phone, for last-edit-wins below. Older
    // app builds don't send it -> server time (sync time), as before.
    const editedAt = clientTimeOrNow(data.clientEditedAt);
    const updatedByNameRaw = typeof data.updatedByName === "string" ? data.updatedByName.trim() : "";
    const updatedByName = updatedByNameRaw.slice(0, UPDATED_BY_NAME_MAX_LENGTH) || "A supervisor";

    if (!EMPLOYEE_ID_REGEX.test(employeeId)) {
      throw new HttpsError("invalid-argument", "Invalid employeeId.");
    }
    if (!EMPLOYEE_ID_REGEX.test(updateId)) {
      throw new HttpsError("invalid-argument", "Invalid updateId.");
    }
    if (name !== undefined && (!name || name.length > NAME_MAX_LENGTH)) {
      throw new HttpsError("invalid-argument", "A valid name is required.");
    }
    if (deviceId !== null && !DEVICE_ID_REGEX.test(deviceId)) {
      throw new HttpsError("invalid-argument", "Invalid deviceId.");
    }
    if (photoUrl !== undefined) {
      const expectedPathFragment = encodeURIComponent(
        `companies/${companyId}/employees/${employeeId}/updates/${updateId}.jpg`
      );
      if (!photoUrl || !photoUrl.includes(expectedPathFragment)) {
        throw new HttpsError("invalid-argument", "photoUrl does not match the expected path.");
      }
    }
    if (pin !== undefined) {
      if (role !== "admin" && role !== "owner") {
        throw new HttpsError("permission-denied", "Only admins can change PINs.");
      }
      if (!/^\d{4}$/.test(pin)) {
        throw new HttpsError("invalid-argument", "PIN must be exactly 4 digits.");
      }
    }
    if (name === undefined && photoUrl === undefined && pin === undefined && dob === undefined) {
      throw new HttpsError("invalid-argument", "Nothing to update.");
    }

    const employeeRef = db.collection("companies").doc(companyId).collection("employees").doc(employeeId);
    const employeeSnap = await employeeRef.get();
    if (!employeeSnap.exists) {
      throw new HttpsError("not-found", "Employee not found.");
    }
    const employee = employeeSnap.data() as UpdateEmployeeDoc;
    if (employee.active !== true) {
      throw new HttpsError("failed-precondition", "This employee is not active.");
    }
    // prod-readiness item 7: current PIN from employeePins (old field fallback).
    employee.pin = (await readEmployeePin(companyId, employeeId, employee)) ?? undefined;

    // Idempotent replay: the same caller retrying after an earlier attempt's
    // response never reached the device - same reasoning as createEmployee.ts's
    // matching-field replay check, just keyed on the client-generated
    // updateId instead (every field of a genuine edit could legitimately
    // repeat a prior value, so updateId is the only safe replay key here).
    if (employee.lastUpdateId === updateId) {
      return {
        employeeId,
        updated: true,
        ...(pin !== undefined ? { pin: employee.pin, pinChanged: employee.pin !== pin } : {}),
        skippedFields: [],
      };
    }

    const companySnap = await db.collection("companies").doc(companyId).get();
    const company = companySnap.data() as UpdateEmployeeCompany | undefined;
    if (company?.appSettings?.allowAppEmployeeUpdate === false) {
      throw new HttpsError("failed-precondition", "Updating employees from the app is turned off.");
    }
    if (isBillingBlocked(company?.subscriptionStatus)) {
      throw new HttpsError("failed-precondition", "Subscription is past due.");
    }

    // Last edit wins, per field, by when each edit was MADE (not when it
    // synced): if this field was edited somewhere else after this edit
    // happened (e.g. on the web while the phone was offline), keep that
    // newer value and skip this one. fieldEditedAt is written by every
    // edit path (here, createEmployee, setEmployeePin, the web edit form);
    // a field with no recorded time has nothing newer to protect.
    const isStale = (field: "name" | "photoUrl" | "pin" | "dob") => {
      const t = employee.fieldEditedAt?.[field];
      return !!t && typeof t.toMillis === "function" && t.toMillis() > editedAt.toMillis();
    };
    const skippedFields: ("name" | "photo" | "pin")[] = [];
    if (name !== undefined && name !== employee.name && isStale("name")) skippedFields.push("name");
    if (photoUrl !== undefined && photoUrl !== employee.photoUrl && isStale("photoUrl")) skippedFields.push("photo");
    if (pin !== undefined && pin !== employee.pin && isStale("pin")) skippedFields.push("pin");

    const nameChanged = name !== undefined && name !== employee.name && !skippedFields.includes("name");
    const dobChanged = dob !== undefined && dob !== employee.dob && !isStale("dob");
    // Task 5 v2 (F a): block a name + birthday that matches someone else.
    const finalDob = dobChanged ? dob : employee.dob;
    if ((nameChanged || dobChanged) && finalDob) {
      const finalName = nameChanged ? (name as string) : employee.name ?? "";
      if (await findDuplicateEmployee(companyId, finalName, finalDob, employeeId)) throw duplicateError();
    }
    const photoChanged =
      photoUrl !== undefined && photoUrl !== employee.photoUrl && !skippedFields.includes("photo");

    // PIN first, in its own reservation transaction. lastPinUpdateId makes
    // a retry of this same edit (e.g. the name/photo write below failed
    // after the PIN landed) skip the PIN step instead of reserving again.
    let pinResult: { pin: string; changed: boolean } | null = null;
    if (pin !== undefined && !skippedFields.includes("pin")) {
      if (employee.lastPinUpdateId === updateId) {
        pinResult = { pin: employee.pin ?? pin, changed: employee.pin !== pin };
      } else if (pin !== employee.pin) {
        pinResult = await reservePinOrReplacement(companyId, employeeId, pin, editedAt, {
          lastPinUpdateId: updateId,
        });
        if (pinResult.changed) {
          await createPinChangedAlert(
            companyId,
            employeeId,
            name ?? employee.name ?? "An employee",
            pinResult.pin,
            updateId,
            admin.firestore.Timestamp.now()
          );
        }
      }
    }
    const pinFields =
      pin === undefined
        ? {}
        : skippedFields.includes("pin")
        ? { pin: employee.pin, pinChanged: false }
        : { pin: pinResult?.pin ?? employee.pin, pinChanged: !!pinResult?.changed };
    const changedFields: ("name" | "photo")[] = [
      ...(nameChanged ? (["name"] as const) : []),
      ...(photoChanged ? (["photo"] as const) : []),
    ];
    if (changedFields.length === 0) {
      if (dobChanged) {
        await employeeRef.update({ dob, "fieldEditedAt.dob": editedAt, lastUpdateId: updateId, updatedByUid: uid });
        return { employeeId, updated: true, ...pinFields, skippedFields };
      }
      if (pin !== undefined || skippedFields.length > 0) {
        // Still record that this edit was handled, so a retry replays.
        await employeeRef.update({ lastUpdateId: updateId }).catch(() => {});
      }
      return { employeeId, updated: true, ...pinFields, skippedFields };
    }

    const oldPhotoUrl = photoChanged ? employee.photoUrl ?? null : null;
    const oldPhotoPath = oldPhotoUrl ? storagePathFromDownloadUrl(oldPhotoUrl) : null;

    let severity: "warning" | "urgent" = "warning";
    let photoCompareRan = false;
    let photoCompareSimilarity: number | null = null;

    if (photoChanged && oldPhotoPath) {
      const oldWasUsable =
        !(employee.faceReference?.status === "bad" && employee.faceReference.photoUrl === oldPhotoUrl) &&
        (await isProCompany(companyId));
      if (oldWasUsable) {
        const newPath = storagePathFromDownloadUrl(photoUrl as string);
        if (newPath) {
          const [oldBytes, newBytes] = await Promise.all([
            downloadImage(oldPhotoPath, { companyId, employeeId, updateId }),
            downloadImage(newPath, { companyId, employeeId, updateId }),
          ]);
          if (oldBytes && newBytes) {
            photoCompareRan = true;
            const result = await compareReferencePhotos(oldBytes, newBytes);
            if (result) {
              photoCompareSimilarity = result.similarity;
              severity = result.samePerson ? "warning" : "urgent";
            }
          }
        }
      }
    }

    let updatedByDeviceName: string | null = null;
    if (deviceId) {
      const deviceSnap = await db.collection("companies").doc(companyId).collection("devices").doc(deviceId).get();
      updatedByDeviceName = (deviceSnap.data() as { name?: string } | undefined)?.name ?? null;
    }

    const now = admin.firestore.Timestamp.now();
    const employeeName = name ?? employee.name ?? "An employee";

    const batch = db.batch();
    batch.update(employeeRef, {
      ...(nameChanged ? { name, "fieldEditedAt.name": editedAt } : {}),
      ...(dobChanged ? { dob, "fieldEditedAt.dob": editedAt } : {}),
      ...(photoChanged ? { photoUrl, "fieldEditedAt.photoUrl": editedAt } : {}),
      ...(photoChanged && photoNoticeShownAtMs
        ? { photoNoticeAck: { uid, shownAt: admin.firestore.Timestamp.fromMillis(photoNoticeShownAtMs) } }
        : {}),
      updatedByUid: uid,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedByDeviceId: deviceId,
      lastUpdateId: updateId,
    });
    batch.set(db.collection("companies").doc(companyId).collection("employeeUpdates").doc(updateId), {
      employeeId,
      employeeName,
      changedFields,
      oldName: nameChanged ? employee.name ?? null : null,
      newName: nameChanged ? name : null,
      oldPhotoUrl: photoChanged ? oldPhotoUrl : null,
      newPhotoUrl: photoChanged ? photoUrl : null,
      oldPhotoPath: photoChanged ? oldPhotoPath : null,
      severity,
      photoCompareRan,
      photoCompareSimilarity,
      updatedByUid: uid,
      updatedByName,
      updatedByDeviceId: deviceId,
      updatedByDeviceName,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      retainedPhotoExpiresAt:
        photoChanged && oldPhotoPath ? admin.firestore.Timestamp.fromMillis(Date.now() + RETAINED_PHOTO_MS) : null,
      retainedPhotoDeletedAt: null,
      // When the edit was made on the phone (createdAt is when it synced).
      editedAt,
    });
    await batch.commit();

    await createEmployeeUpdatedAlert(companyId, employeeId, employeeName, updateId, changedFields, severity, now);

    return { employeeId, updated: true, ...pinFields, skippedFields };
  }
);
