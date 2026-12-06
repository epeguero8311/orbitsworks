import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import * as admin from "firebase-admin";
import { db } from "./shared";
import { attachClockPhotoSchema } from "./employeeClockValidators";
import { checkPhoto, expectedPhotoPath } from "./employeeClock";
import { ownQueueCaller } from "./promotedCaller";
import { loadKioskCaller } from "./kiosk";
import { PHOTO_ISSUES, normalizeIssues } from "./captureIssues";

// ---- attachClockPhoto (punch capture fix, 12/06) ----
//
// A queued clock in/out whose photo couldn't be uploaded is recorded
// without it (captureIssues: photoUploadFailed). The device keeps the photo
// and keeps trying; once the upload lands it calls this with the punch's
// requestId (= the event id) to attach it to the punch that is already
// recorded:
//   - who: an Employee App login for its OWN employeeApp punch (same check
//     as every queue call - ownQueueCaller), or a kiosk login for a kiosk
//     punch made on that kiosk (kioskEmployeeId)
//   - the photo is always the punch's own path
//     (companies/{c}/clockEvents/{employeeId}/{requestId}.jpg), an image
//     under 10 MB - no age limit here (it is late by definition)
//   - only fills an EMPTY photoUrl (an existing photo is never replaced)
//   - removes the photo issues (photoUploadFailed, imageCorrupted,
//     photoTooOld, photoMissing) from captureIssues and sets
//     photoAttachedLateAtMs
// onClockEventPhotoAdded (clockEvents.ts) then runs the face check on its
// own (photoUrl went from empty to set). Hours are never touched, so an
// approved session can still get its photo.
//
// Returns { status: "attached" | "already" | "corrupted" }. Throws
// failed-precondition { reason: "noEvent" } (the punch isn't on the server
// yet) or { reason: "noPhoto" } (the upload isn't there) - the device tries
// again later.

export type AttachClockPhotoResult = { status: "attached" | "already" | "corrupted" };

function fail(reason: string, message: string, code: "failed-precondition" | "permission-denied" | "invalid-argument" = "failed-precondition") {
  return new HttpsError(code, message, { reason });
}

export const attachClockPhoto = onCall(async (request): Promise<AttachClockPhotoResult> => {
  const parsed = attachClockPhotoSchema.safeParse(request.data ?? {});
  if (!parsed.success) throw fail("invalid", "Invalid request.", "invalid-argument");
  const { requestId } = parsed.data;

  // Who: a kiosk login for kiosk punches, else the employee's own login.
  const isKiosk = request.auth?.token.role === "kiosk";
  const kiosk = isKiosk ? await loadKioskCaller(request) : null;
  const own = isKiosk ? null : await ownQueueCaller(request);
  const companyId = (kiosk?.companyId ?? own?.companyId) as string;

  const eventRef = db.collection("companies").doc(companyId).collection("clockEvents").doc(requestId);
  const snap = await eventRef.get();
  const event = snap.data();
  if (!event) throw fail("noEvent", "That punch isn't on the server yet.");
  const ownsIt = kiosk
    ? event.source === "kiosk" && event.kioskEmployeeId === kiosk.kioskEmployeeId
    : event.source === "employeeApp" && event.employeeId === own?.employeeId;
  if (!ownsIt) throw fail("wrongAccount", "This punch doesn't belong to this login.", "permission-denied");
  if (event.type !== "in" && event.type !== "out") throw fail("invalid", "Only a clock in or out has a photo.", "invalid-argument");
  if (typeof event.photoUrl === "string" && event.photoUrl) return { status: "already" };

  const nowMs = Date.now();
  const path = expectedPhotoPath(companyId, String(event.employeeId), requestId);
  const check = await checkPhoto(path, nowMs, { ignoreAge: true });
  if (check.issue === "photoUploadFailed" || (!check.url && check.issue !== "imageCorrupted")) {
    throw fail("noPhoto", "The photo isn't uploaded yet.");
  }

  return db.runTransaction(async (tx) => {
    const again = await tx.get(eventRef);
    const data = again.data();
    if (!data) throw fail("noEvent", "That punch isn't on the server yet.");
    if (typeof data.photoUrl === "string" && data.photoUrl) return { status: "already" } as AttachClockPhotoResult;
    const current = normalizeIssues(Array.isArray(data.captureIssues) ? data.captureIssues : []);
    if (check.issue === "imageCorrupted" || !check.url) {
      // The file the device has is damaged - say so on the punch (once).
      const next = normalizeIssues([...current.filter((i) => i !== "photoUploadFailed"), "imageCorrupted"]);
      tx.update(eventRef, { captureIssues: next });
      return { status: "corrupted" } as AttachClockPhotoResult;
    }
    const left = current.filter((i) => !PHOTO_ISSUES.includes(i));
    tx.update(eventRef, {
      photoUrl: check.url,
      photoAttachedLateAtMs: nowMs,
      captureIssues: left.length > 0 ? left : admin.firestore.FieldValue.delete(),
      photoMissing: admin.firestore.FieldValue.delete(),
    });
    return { status: "attached" } as AttachClockPhotoResult;
  });
});
