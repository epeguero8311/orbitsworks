import * as admin from "firebase-admin";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { db } from "./shared";
import { storagePathFromDownloadUrl } from "./rekognition";
import { deleteEmployeeFacePhotos } from "./facePhotos";
import { mapLimit, sweepWithBudget, type SweepResult } from "./lib/pool";

// Biometric Data Policy retention rules (see components/legal/
// BiometricPolicyContent.tsx, which these functions must stay in sync
// with): clock-in/clock-out verification photos are deleted 90 days after
// capture (or, if the event has an unresolved face alert, 90 days after
// that alert is resolved instead); an employee's active reference photo
// is deleted 1 year after deactivation or 3 years after their last clock
// event, whichever is sooner; both are deleted immediately if the
// employee record itself is deleted; and every biometric photo for a
// company is deleted 90 days after that company's subscription is
// canceled. None of this ever touches the clockEvents/employees docs
// themselves or any non-photo field - only the photo in Storage and the
// photoUrl (and, for employees, faceReference) fields that point to it.
const DAY_MS = 24 * 60 * 60 * 1000;
const CLOCK_PHOTO_RETENTION_MS = 90 * DAY_MS;
const DEACTIVATION_RETENTION_MS = 365 * DAY_MS;
const LAST_EVENT_RETENTION_MS = 3 * 365 * DAY_MS;
const CANCELLATION_RETENTION_MS = 90 * DAY_MS;

// Best-effort only, same fail-open shape as rekognition.ts's
// downloadImage - a missing/already-deleted Storage object (404) is a
// silent no-op, not a warning, since every caller below also always
// clears the Firestore field in the same pass regardless of whether this
// succeeds, so a retry on the next sweep just no-ops here again.
async function deletePhotoStorageObject(photoUrl: string, context: Record<string, unknown>): Promise<void> {
  const path = storagePathFromDownloadUrl(photoUrl);
  if (!path) return;
  try {
    await admin.storage().bucket().file(path).delete();
  } catch (err) {
    const code = (err as { code?: number } | undefined)?.code;
    if (code !== 404) {
      console.warn("Failed to delete photo from storage", { ...context, path, error: String(err) });
    }
  }
}

// Used by both cleanupClockEventPhotos and cleanupCanceledCompanyPhotos, so
// every deleted clock photo gets the same marker. photoRemovedAt is the only
// thing added - faceCheck, timestamps, source, site and flags never change,
// so the website still shows the face match result with a "Photo removed"
// placeholder.
async function deleteClockEventPhoto(companyId: string, eventId: string, photoUrl: string): Promise<void> {
  await deletePhotoStorageObject(photoUrl, { companyId, eventId });
  await db
    .collection("companies")
    .doc(companyId)
    .collection("clockEvents")
    .doc(eventId)
    .update({ photoUrl: admin.firestore.FieldValue.delete(), photoRemovedAt: admin.firestore.Timestamp.now() })
    .catch((err) => {
      console.warn("Failed to clear clock event photoUrl", { companyId, eventId, error: String(err) });
    });
}

// Clears the reference photo on an employee doc that otherwise stays -
// the deactivation/last-event sweep and the company-cancellation sweep
// both use this. Deletes EVERY face photo of the employee (the photoUrl
// file plus the whole employees/{id}/ folder: reference.jpg, Employee App
// selfie/ originals, supervisor app updates/) - not just the photoUrl
// file, which used to leave the identical sign-up selfie behind
// (biometric audit d). On a Storage failure the fields are left as they
// are so the next daily sweep tries again.
async function deleteEmployeeReferencePhoto(companyId: string, employeeId: string, photoUrl: string): Promise<void> {
  try {
    await deleteEmployeeFacePhotos(companyId, employeeId, photoUrl);
  } catch (err) {
    console.warn("Face photo delete failed, retrying next sweep", { companyId, employeeId, error: String(err) });
    return;
  }
  await db
    .collection("companies")
    .doc(companyId)
    .collection("employees")
    .doc(employeeId)
    .update({
      photoUrl: admin.firestore.FieldValue.delete(),
      faceReference: admin.firestore.FieldValue.delete(),
    })
    .catch((err) => {
      console.warn("Failed to clear employee photoUrl", { companyId, employeeId, error: String(err) });
    });
}

// True if this clock event has a faceMismatch/faceNoFace alert that has
// not yet been actioned. Alerts are never deleted when resolved (they're
// a permanent audit record - see alerts.ts); resolution instead lives as
// a separate companies/{companyId}/alertActions doc whose alertKey points
// back at the alert id (see lib/hooks/useAlertActions.ts). Returns the
// latest resolvedAt across every action found, or null if the alert is
// still open or there was never a face alert on this event at all.
async function faceAlertStatusForEvent(
  companyId: string,
  eventId: string
): Promise<{ blocked: boolean; resolvedAtMs: number | null }> {
  const alertsSnap = await db
    .collection("companies")
    .doc(companyId)
    .collection("alerts")
    .where("eventId", "==", eventId)
    .get();

  let resolvedAtMs: number | null = null;
  for (const alertDoc of alertsSnap.docs) {
    const alertType = (alertDoc.data() as { alertType?: string }).alertType;
    if (alertType !== "faceMismatch" && alertType !== "faceNoFace") continue;

    const actionsSnap = await db
      .collection("companies")
      .doc(companyId)
      .collection("alertActions")
      .where("alertKey", "==", alertDoc.id)
      .get();
    if (actionsSnap.empty) {
      return { blocked: true, resolvedAtMs: null };
    }
    for (const actionDoc of actionsSnap.docs) {
      const resolvedAt = (actionDoc.data() as { resolvedAt?: admin.firestore.Timestamp }).resolvedAt;
      const ms = resolvedAt?.toMillis() ?? null;
      if (ms !== null && (resolvedAtMs === null || ms > resolvedAtMs)) resolvedAtMs = ms;
    }
  }
  return { blocked: false, resolvedAtMs };
}

// Clock-in/clock-out verification photos: 90 days after capture, or 90
// days after an unresolved face alert on that event is resolved,
// whichever is later - an unresolved alert blocks deletion outright,
// regardless of how old the event is. Scoped to photoUrl != null (a
// single inequality, no composite index needed) so the working set
// shrinks to only still-undeleted photos as the sweep runs, rather than
// rescanning a company's entire clock-event history every day forever.
//
// Audit 12/02: paged + resumable. It used to load every photo event of
// every company at once and look up face alerts per photo, so at scale it
// never finished (photos past retention stayed). Now:
//  - pages of PHOTO_PAGE (photoUrl, doc id order), a per-company cursor in
//    jobState/clockPhotoCleanup-{companyId}; a run that hits its time
//    budget stops and the next run continues where it stopped;
//  - companies whose last full pass is oldest go first;
//  - the face-alert lookup only runs for photos at least 90 days old (a
//    newer one can't be due, whatever its alerts say) - same rule as before;
//  - one failed company logs and the sweep moves on;
//  - one log line per company: scanned / deleted / blocked / not yet due /
//    remaining, so retention can be shown to work.
const PHOTO_PAGE = 300;
const PHOTO_DELETE_PARALLEL = 10;
const PHOTO_JOB = "clockPhotoCleanup";
const PHOTO_RUN_BUDGET_MS = 480 * 1000; // of the 540 s timeout

type PhotoCursor = { afterPhotoUrl: string; afterId: string } | null;
type PhotoJobState = { cursor?: PhotoCursor; lastPassCompletedAt?: admin.firestore.Timestamp | null };
const photoJobRef = (companyId: string) => db.collection("jobState").doc(`${PHOTO_JOB}-${companyId}`);

export type ClockPhotoCompanyResult = {
  companyId: string;
  scanned: number;
  deleted: number;
  blockedByAlert: number;
  notYetDue: number;
  lookupFailed: number;
  remaining: number | null;
  passComplete: boolean;
};

type PhotoRunOptions = { budgetMs?: number; pageSize?: number; maxPages?: number };

async function cleanupCompanyClockPhotos(companyId: string, nowMs: number, deadlineMs: number, opts: PhotoRunOptions): Promise<ClockPhotoCompanyResult> {
  const pageSize = opts.pageSize ?? PHOTO_PAGE;
  let pages = 0;
  const result: ClockPhotoCompanyResult = {
    companyId,
    scanned: 0,
    deleted: 0,
    blockedByAlert: 0,
    notYetDue: 0,
    lookupFailed: 0,
    remaining: null,
    passComplete: false,
  };
  const stateRef = photoJobRef(companyId);
  let cursor: PhotoCursor = ((await stateRef.get()).data() as PhotoJobState | undefined)?.cursor ?? null;
  const base = db
    .collection("companies")
    .doc(companyId)
    .collection("clockEvents")
    .where("photoUrl", "!=", null)
    .orderBy("photoUrl")
    .orderBy(admin.firestore.FieldPath.documentId());

  while (Date.now() < deadlineMs && (opts.maxPages === undefined || pages < opts.maxPages)) {
    pages++;
    const q = cursor ? base.startAfter(cursor.afterPhotoUrl, cursor.afterId) : base;
    const page = await q.limit(pageSize).get();
    // Old enough to be due by capture time (an alert only pushes it later).
    const candidates: { id: string; photoUrl: string; takenMs: number }[] = [];
    for (const eventDoc of page.docs) {
      result.scanned++;
      const data = eventDoc.data() as { photoUrl?: string; timestamp?: admin.firestore.Timestamp };
      if (!data.photoUrl || !data.timestamp) continue;
      const takenMs = data.timestamp.toMillis();
      if (nowMs < takenMs + CLOCK_PHOTO_RETENTION_MS) result.notYetDue++;
      else candidates.push({ id: eventDoc.id, photoUrl: data.photoUrl, takenMs });
    }
    const checkAndDelete = async (c: { id: string; photoUrl: string; takenMs: number }): Promise<void> => {
      let baselineMs = c.takenMs;
      try {
        const { blocked, resolvedAtMs } = await faceAlertStatusForEvent(companyId, c.id);
        if (blocked) {
          result.blockedByAlert++;
          return;
        }
        if (resolvedAtMs !== null && resolvedAtMs > baselineMs) baselineMs = resolvedAtMs;
      } catch (err) {
        result.lookupFailed++;
        console.warn("Face alert lookup failed, skipping photo this sweep", { companyId, eventId: c.id, error: String(err) });
        return;
      }
      if (nowMs < baselineMs + CLOCK_PHOTO_RETENTION_MS) {
        result.notYetDue++;
        return;
      }
      await deleteClockEventPhoto(companyId, c.id, c.photoUrl);
      result.deleted++;
    };
    for (let i = 0; i < candidates.length; i += PHOTO_DELETE_PARALLEL) {
      await Promise.all(candidates.slice(i, i + PHOTO_DELETE_PARALLEL).map(checkAndDelete));
    }

    if (page.docs.length < pageSize) {
      // End of this company's photos: the next pass starts from the top.
      cursor = null;
      result.passComplete = true;
      await stateRef.set({ job: PHOTO_JOB, companyId, cursor: null, lastPassCompletedAt: admin.firestore.Timestamp.fromMillis(nowMs) }, { merge: true });
      break;
    }
    const last = page.docs[page.docs.length - 1];
    cursor = { afterPhotoUrl: String(last.data().photoUrl), afterId: last.id };
    // Saved after every page, so a timeout loses at most one page of work.
    await stateRef.set({ job: PHOTO_JOB, companyId, cursor }, { merge: true });
  }

  try {
    const left = await db.collection("companies").doc(companyId).collection("clockEvents").where("photoUrl", "!=", null).count().get();
    result.remaining = left.data().count;
  } catch {
    result.remaining = null;
  }
  return result;
}

// Exported for tests. budgetMs = how long this run may keep starting work.
// opts.pageSize / maxPages: tests only (stop a pass part-way).
export async function cleanupClockEventPhotosRun(nowMs: number, opts: PhotoRunOptions = {}): Promise<ClockPhotoCompanyResult[]> {
  const budgetMs = opts.budgetMs ?? PHOTO_RUN_BUDGET_MS;
  const deadlineMs = Date.now() + budgetMs;
  const [companiesSnap, statesSnap] = await Promise.all([
    db.collection("companies").get(),
    db.collection("jobState").where("job", "==", PHOTO_JOB).get(),
  ]);
  const lastPass = new Map<string, number>();
  statesSnap.docs.forEach((d) => {
    const s = d.data() as PhotoJobState & { companyId?: string };
    if (s.companyId) lastPass.set(s.companyId, s.lastPassCompletedAt?.toMillis() ?? 0);
  });
  // Never-finished / oldest pass first.
  const companies = companiesSnap.docs.map((d) => d.id).sort((a, b) => (lastPass.get(a) ?? 0) - (lastPass.get(b) ?? 0));

  const results: ClockPhotoCompanyResult[] = [];
  for (const companyId of companies) {
    if (Date.now() >= deadlineMs) {
      console.log("Clock photo cleanup: time budget used, the rest continue next run", { companiesLeft: companies.length - results.length });
      break;
    }
    try {
      const r = await cleanupCompanyClockPhotos(companyId, nowMs, deadlineMs, opts);
      results.push(r);
      console.log("Clock photo cleanup", r);
    } catch (err) {
      console.error("Clock photo cleanup failed for company", { companyId, error: String(err) });
    }
  }
  return results;
}

export const cleanupClockEventPhotos = onSchedule(
  { schedule: "every 24 hours", timeoutSeconds: 540, memory: "512MiB" },
  async () => {
    await cleanupClockEventPhotosRun(Date.now());
  }
);

// Active reference photos: 1 year after the employee is deactivated, or 3
// years after their last clock event, whichever comes first. Only
// considers currently-deactivated employees (active === false) - an
// active employee's reference photo is never time-expired, no matter how
// old it or their last clock event is. If an employee is reactivated
// before their photo would have been deleted, deactivatedAt is cleared
// (see employees.ts's setEmployeeActive/deactivateEmployeesBulk) and they
// drop out of this query entirely. If reactivated AFTER deletion, they
// simply have no pfp - face checks skip them, same as any employee who
// never had one (see rekognition.ts).
//
// Audit 12/02 (item 2): each company isolated (one failing company never
// stops the rest), 5 employees at a time, only photoUrl / deactivatedAt
// read, companies started in a daily-rotating order and none after 480 s
// (the rest go first tomorrow); 540 s timeout; one log line per company.
async function cleanupCompanyDeactivatedPhotos(companyId: string, now: number): Promise<{ companyId: string; candidates: number; deleted: number; lookupFailed: number }> {
  const employeesSnap = await db
    .collection("companies")
    .doc(companyId)
    .collection("employees")
    .where("active", "==", false)
    .select("photoUrl", "deactivatedAt")
    .get();
  const withPhoto = employeesSnap.docs.filter((d) => !!d.get("photoUrl"));
  let deleted = 0;
  let lookupFailed = 0;

  await mapLimit(withPhoto, 5, async (employeeDoc) => {
    const data = employeeDoc.data() as {
      photoUrl?: string;
      deactivatedAt?: admin.firestore.Timestamp;
    };
    if (!data.photoUrl) return;

    const candidates: number[] = [];
    if (data.deactivatedAt) {
      candidates.push(data.deactivatedAt.toMillis() + DEACTIVATION_RETENTION_MS);
    }

    try {
      const lastEventSnap = await db
        .collection("companies")
        .doc(companyId)
        .collection("clockEvents")
        .where("employeeId", "==", employeeDoc.id)
        .orderBy("timestamp", "desc")
        .limit(1)
        .get();
      if (!lastEventSnap.empty) {
        const lastTs = (lastEventSnap.docs[0].data() as { timestamp?: admin.firestore.Timestamp }).timestamp;
        if (lastTs) candidates.push(lastTs.toMillis() + LAST_EVENT_RETENTION_MS);
      }
    } catch (err) {
      lookupFailed++;
      console.warn("Last clock event lookup failed, skipping photo this sweep", {
        companyId,
        employeeId: employeeDoc.id,
        error: String(err),
      });
      return;
    }

    // No deactivatedAt (legacy record) and no clock events ever: there's
    // nothing to compute a deadline from, so never guess one - leave the
    // photo alone rather than invent a date.
    if (candidates.length === 0) return;

    const deleteAtMs = Math.min(...candidates);
    if (now >= deleteAtMs) {
      await deleteEmployeeReferencePhoto(companyId, employeeDoc.id, data.photoUrl);
      deleted++;
    }
  });
  return { companyId, candidates: withPhoto.length, deleted, lookupFailed };
}

export async function cleanupDeactivatedEmployeePhotosRun(now = Date.now(), budgetMs = 480_000): Promise<SweepResult> {
  const companiesSnap = await db.collection("companies").select().get();
  return sweepWithBudget(
    "Deactivated photo cleanup",
    companiesSnap.docs,
    (d) => d.id,
    async (companyDoc) => {
      const r = await cleanupCompanyDeactivatedPhotos(companyDoc.id, now);
      if (r.candidates > 0) console.log("Deactivated photo cleanup", r);
    },
    { limit: 1, budgetMs, rotateMs: 24 * 60 * 60 * 1000, nowMs: now }
  );
}

export const cleanupDeactivatedEmployeePhotos = onSchedule(
  { schedule: "every 24 hours", timeoutSeconds: 540, memory: "512MiB" },
  async () => {
    await cleanupDeactivatedEmployeePhotosRun();
  }
);

// Company cancellation: every biometric photo (every employee's reference
// photo, every clock event's verification photo) for a company is deleted
// 90 days after that company's subscription is canceled - no alert
// exception here, unlike cleanupClockEventPhotos above, since the company
// no longer has a Pro plan to review alerts on. clockEvents/employees docs
// themselves, and every other field on them, are left untouched - only
// photoUrl (and, for employees, faceReference) are cleared. planCanceledAt
// is written by autoRevertToFree (app/api/stripe/webhook/route.ts) and
// cleared if the company resubscribes before this runs; biometricPhotosWipedAt
// is the idempotency guard (same shape as alerts.ts's retainedPhotoDeletedAt)
// so a company that's been canceled for a long time doesn't get rescanned
// every day forever once its photos are already gone.
//
// Audit 12/02 (item 2): each company isolated; events read 300 at a time
// (photoUrl, doc id order) instead of all at once, photos deleted 10 at a
// time, nothing started after 480 s. biometricPhotosWipedAt is only set
// after a full pass with no failure, so a pass stopped by the budget or a
// failed delete is simply done again tomorrow (already-cleared photos drop
// out of the query). 540 s timeout; one log line per company.
const CANCELED_PAGE = 300;

async function pagedPhotoDocs(
  col: admin.firestore.CollectionReference,
  deadlineMs: number,
  fn: (doc: admin.firestore.QueryDocumentSnapshot, photoUrl: string) => Promise<void>
): Promise<{ done: boolean; processed: number }> {
  let after: admin.firestore.QueryDocumentSnapshot | null = null;
  let processed = 0;
  for (;;) {
    if (Date.now() >= deadlineMs) return { done: false, processed };
    let q = col.where("photoUrl", "!=", null).orderBy("photoUrl").orderBy(admin.firestore.FieldPath.documentId()).limit(CANCELED_PAGE);
    if (after) q = q.startAfter(after);
    const page = await q.get();
    if (page.empty) return { done: true, processed };
    await mapLimit(page.docs, 10, async (d) => {
      const photoUrl = d.get("photoUrl") as string | undefined;
      if (photoUrl) await fn(d, photoUrl);
    });
    processed += page.size;
    after = page.docs[page.docs.length - 1];
    if (page.size < CANCELED_PAGE) return { done: true, processed };
  }
}

async function wipeCanceledCompany(companyDoc: admin.firestore.QueryDocumentSnapshot, deadlineMs: number): Promise<void> {
  const companyId = companyDoc.id;
  const companyRef = db.collection("companies").doc(companyId);
  let failures = 0;
  const employees = await pagedPhotoDocs(companyRef.collection("employees"), deadlineMs, async (d, photoUrl) => {
    await deleteEmployeeReferencePhoto(companyId, d.id, photoUrl).catch(() => {
      failures++;
    });
  });
  const events = employees.done
    ? await pagedPhotoDocs(companyRef.collection("clockEvents"), deadlineMs, async (d, photoUrl) => {
        await deleteClockEventPhoto(companyId, d.id, photoUrl).catch(() => {
          failures++;
        });
      })
    : { done: false, processed: 0 };
  const log = { companyId, employeePhotos: employees.processed, eventPhotos: events.processed, failures, passComplete: employees.done && events.done };
  console.log("Canceled company photo wipe", log);
  if (!log.passComplete || failures > 0) return;

  // Anything left under employees/ (a selfie/ or updates/ file whose
  // employee no longer has a photoUrl, or no longer exists) - every file
  // there is a face photo. clockEvents/ files are only removed through
  // the loop above, so their events get the photoRemovedAt marker.
  try {
    await admin.storage().bucket().deleteFiles({ prefix: `companies/${companyId}/employees/` });
  } catch (err) {
    console.warn("Leftover employee photo delete failed, retrying next sweep", { companyId, error: String(err) });
    return;
  }

  await companyDoc.ref.update({ biometricPhotosWipedAt: admin.firestore.Timestamp.now() }).catch((err) => {
    console.warn("Failed to mark company biometric photos wiped", { companyId, error: String(err) });
  });
}

export async function cleanupCanceledCompanyPhotosRun(nowMs = Date.now(), budgetMs = 480_000): Promise<SweepResult> {
  const deadlineMs = Date.now() + budgetMs;
  const cutoff = admin.firestore.Timestamp.fromMillis(nowMs - CANCELLATION_RETENTION_MS);
  const companiesSnap = await db
    .collection("companies")
    .where("biometricPhotosWipedAt", "==", null)
    .where("planCanceledAt", "<=", cutoff)
    .get();
  return sweepWithBudget("Canceled company photo wipe", companiesSnap.docs, (d) => d.id, (d) => wipeCanceledCompany(d, deadlineMs), {
    limit: 1,
    budgetMs,
    rotateMs: 24 * 60 * 60 * 1000,
    nowMs,
  });
}

export const cleanupCanceledCompanyPhotos = onSchedule(
  { schedule: "every 24 hours", timeoutSeconds: 540, memory: "512MiB" },
  async () => {
    await cleanupCanceledCompanyPhotosRun();
  }
);
