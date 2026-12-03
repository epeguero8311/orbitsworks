import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import * as admin from "firebase-admin";
import { randomBytes, randomUUID } from "crypto";
import { db } from "./shared";
import { listActiveTempClockLinksSchema, listTempClockLinkHistorySchema } from "./tempClockLinkValidators";
import { findActiveEmployeeByPin } from "./lib/employeePin";
import { TEMP_LINK_HISTORY_PAGE_SIZE, type ActiveTempLinkEntry, type TempLinkHistoryEntry, type TempLinkHistoryPage } from "./tempClockLinkTypes";
import { loadAdminCaller, requirePermission, requireSite } from "./adminAccess";
import { canAccessSite, hasAllSites } from "./adminAccessModel";

const ALLOWED_DURATIONS_MINUTES = new Set([10, 30, 60]);
const TOKEN_BYTES = 24;
// History paging for an Admin limited to some sites (filtered pages).
const HISTORY_SCAN_PAGE = 50;
const HISTORY_SCAN_CAP = 500;

// Same event-type -> status mapping as the mobile app's clockStatus.js,
// duplicated here (not importable across the app/functions package
// boundary) so the auto in/out detection below matches the kiosk exactly.
function deriveStatus(eventType: string | null | undefined): "in" | "out" | "break" {
  if (eventType === "in" || eventType === "breakEnd") return "in";
  if (eventType === "breakStart") return "break";
  return "out";
}

// Basic sanity bounds on browser-supplied coordinates - this endpoint has
// no request.auth, so unlike every other write path here there's no
// signed-in caller to trust; a garbage/spoofed value just gets dropped
// rather than written, same "never a blocker" treatment as a real
// permission-denied/GPS-timeout miss.
function parseLocation(
  data: Record<string, unknown> | undefined
): { lat: number; lng: number } | null {
  const lat = data?.lat;
  const lng = data?.lng;
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function parseAccuracy(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

// Audit 12/02: the photo must be a JPEG (what the page sends) of at most
// 5 MB - a full-resolution phone frame at quality 0.6 is a few hundred KB.
export const MAX_TEMP_LINK_PHOTO_BYTES = 5 * 1024 * 1024;

export function decodeTempLinkPhoto(photoBase64: string): Buffer {
  const body = photoBase64.replace(/^data:image\/\w+;base64,/, "");
  // Size check before decoding (base64 = 4 chars per 3 bytes).
  if (body.length > Math.ceil(MAX_TEMP_LINK_PHOTO_BYTES / 3) * 4) {
    throw new HttpsError("invalid-argument", "The photo is too large.");
  }
  const buffer = Buffer.from(body, "base64");
  if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
    throw new HttpsError("invalid-argument", "The photo must be a JPEG.");
  }
  return buffer;
}

async function uploadTempLinkPhoto(
  companyId: string,
  employeeId: string,
  buffer: Buffer
): Promise<string> {
  const bucket = admin.storage().bucket();
  const path = `companies/${companyId}/clockEvents/${employeeId}/${Date.now()}.jpg`;
  const file = bucket.file(path);
  const downloadToken = randomUUID();
  await file.save(buffer, {
    contentType: "image/jpeg",
    metadata: { metadata: { firebaseStorageDownloadTokens: downloadToken } },
  });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(
    path
  )}?alt=media&token=${downloadToken}`;
}

// Admin/owner-only, Pro-gated. companies/{companyId} is deliberately not
// the parent here - tempClockLinks is a top-level collection keyed by the
// token itself, since the public redeem page (app/clock/[token]) only
// ever has the token, never the companyId, to look the link up by.
// firestore.rules' trailing catch-all already denies all client access to
// any collection not explicitly matched, so this needs no rule of its own -
// only the Admin SDK (this function and redeemTempClockLink) ever touches it.
export const generateTempClockLink = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const rawSiteId = (request.data?.siteId ? String(request.data.siteId) : "").trim();
  const durationMinutes = Number(request.data?.durationMinutes);
  if (!rawSiteId) {
    throw new HttpsError("invalid-argument", "siteId is required.");
  }
  if (!ALLOWED_DURATIONS_MINUTES.has(durationMinutes)) {
    throw new HttpsError("invalid-argument", "durationMinutes must be 10, 30, or 60.");
  }
  // Audit 12/02: an Admin limited to some sites only makes links for their
  // sites ("No site" = unassigned).
  requireSite(caller, rawSiteId === "none" ? null : rawSiteId);

  const companySnap = await db.collection("companies").doc(callerCompanyId).get();
  const planTier = companySnap.data()?.planTier as string | undefined;
  // Duplicated from lib/stripe/tiers.ts's isProPlan (can't import across
  // the functions/web package boundary) - every Pro tier key is prefixed
  // "pro_", so this stays correct as long as that convention holds.
  if (!planTier || !planTier.startsWith("pro_")) {
    throw new HttpsError("permission-denied", "Temp clock-in links require the Pro plan.");
  }

  // "none" is the sentinel the admin UI sends for the No Site option -
  // same siteId: null / siteName: "Not specified" convention the mobile
  // kiosk's SiteSelectScreen already uses, so these clock events look and
  // filter identically to a kiosk clock-in with no site chosen.
  let siteId: string | null = rawSiteId;
  let siteName = "Not specified";
  if (rawSiteId !== "none") {
    const siteSnap = await db
      .collection("companies")
      .doc(callerCompanyId)
      .collection("jobSites")
      .doc(rawSiteId)
      .get();
    if (!siteSnap.exists) {
      throw new HttpsError("not-found", "Job site not found.");
    }
    siteName = (siteSnap.data()?.name as string) ?? "";
  } else {
    siteId = null;
  }

  const callerSnap = await db.collection("users").doc(request.auth.uid).get();
  const createdByName = (callerSnap.data()?.name as string) ?? "Admin";

  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const now = admin.firestore.Timestamp.now();
  const expiresAt = admin.firestore.Timestamp.fromMillis(now.toMillis() + durationMinutes * 60 * 1000);

  await db
    .collection("tempClockLinks")
    .doc(token)
    .set({
      companyId: callerCompanyId,
      siteId,
      siteName,
      createdByUid: request.auth.uid,
      createdByName,
      createdAt: now,
      expiresAt,
      durationMinutes,
      revoked: false,
      wrongAttemptCount: 0,
    });

  return { token, expiresAt: expiresAt.toMillis(), siteName, createdByName };
});

// Lets the Generate Link page survive a refresh without losing track of a
// still-active link - the collection itself is unreadable by clients (see
// the deny-by-default comment above), so this is the only way the admin
// UI can find out about a link it didn't just create in this session.
//
// Phase 10 (W1): only links that haven't expired are read (expiresAt > now
// in the query, same composite index companyId + revoked + expiresAt desc).
// Expired links are never revoked, so the old query read every link the
// company ever made.
export const listActiveTempClockLinks = onCall(async (request): Promise<{ links: ActiveTempLinkEntry[] }> => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;
  if (!listActiveTempClockLinksSchema.safeParse(request.data ?? {}).success) {
    throw new HttpsError("invalid-argument", "Invalid request.");
  }

  const now = admin.firestore.Timestamp.now();
  const snap = await db
    .collection("tempClockLinks")
    .where("companyId", "==", callerCompanyId)
    .where("revoked", "==", false)
    .where("expiresAt", ">", now)
    .orderBy("expiresAt", "desc")
    .get();

  // Audit 12/02: an Admin limited to some sites only sees (and so can only
  // open) links for their sites - a link's token is the link itself.
  const mine = snap.docs.filter((d) => canAccessSite(caller.access, (d.data().siteId as string | null) ?? null));
  const links = mine.map((d) => {
    const data = d.data();
    return {
      token: d.id,
      siteId: (data.siteId as string | null) ?? null,
      siteName: data.siteName as string,
      createdByName: data.createdByName as string,
      expiresAt: (data.expiresAt as admin.firestore.Timestamp).toMillis(),
      durationMinutes: data.durationMinutes as number,
    };
  });

  return { links };
});

// Full, permanent audit trail - every link this company has ever
// generated, active or not, newest first. Unlike listActiveTempClockLinks
// this never filters by revoked/expiresAt, and nothing in this file ever
// deletes a tempClockLinks doc (revoke only flips a flag) - so once a link
// is generated, who made it and when is visible to every admin/owner on
// the company forever. No corresponding write path is exposed here on
// purpose: this list is read-only by design, not just by UI convention.
//
// Phase 10 (W1): 10 at a time (TEMP_LINK_HISTORY_PAGE_SIZE). No input = the
// newest 10; afterToken = the last link already shown, the next 10 start
// right after it. One extra doc is read to know whether there are more.
export const listTempClockLinkHistory = onCall(async (request): Promise<TempLinkHistoryPage> => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;
  const parsed = listTempClockLinkHistorySchema.safeParse(request.data ?? {});
  if (!parsed.success) {
    throw new HttpsError("invalid-argument", "Invalid request.");
  }

  let q = db
    .collection("tempClockLinks")
    .where("companyId", "==", callerCompanyId)
    .orderBy("createdAt", "desc");
  if (parsed.data.afterToken) {
    const after = await db.collection("tempClockLinks").doc(parsed.data.afterToken).get();
    // Another company's link (or none) is never a starting point.
    if (!after.exists || after.data()?.companyId !== callerCompanyId) {
      throw new HttpsError("not-found", "Link not found.");
    }
    q = q.startAfter(after);
  }
  // Audit 12/02: an Admin limited to some sites only sees their sites'
  // links. Pages are read until 10 visible links (+1 to know there are more)
  // or the scan cap; the next page starts after the last doc SCANNED, so
  // nothing is skipped or repeated.
  const visible: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let lastScanned: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  let exhausted = false;
  let scanned = 0;
  // Every site: the old 11-doc read; limited: bigger pages (most get filtered).
  const scanPage = hasAllSites(caller.access) ? TEMP_LINK_HISTORY_PAGE_SIZE + 1 : HISTORY_SCAN_PAGE;
  while (visible.length <= TEMP_LINK_HISTORY_PAGE_SIZE && scanned < HISTORY_SCAN_CAP) {
    const page = await (lastScanned ? q.startAfter(lastScanned) : q).limit(scanPage).get();
    for (const d of page.docs) {
      scanned++;
      lastScanned = d;
      if (canAccessSite(caller.access, (d.data().siteId as string | null) ?? null)) visible.push(d);
      if (visible.length > TEMP_LINK_HISTORY_PAGE_SIZE) break;
    }
    if (page.docs.length < scanPage) {
      exhausted = true;
      break;
    }
  }
  const docs = visible.slice(0, TEMP_LINK_HISTORY_PAGE_SIZE);

  const links: TempLinkHistoryEntry[] = docs.map((d) => {
    const data = d.data();
    return {
      token: d.id,
      siteName: data.siteName as string,
      createdByName: data.createdByName as string,
      createdAt: (data.createdAt as admin.firestore.Timestamp).toMillis(),
      expiresAt: (data.expiresAt as admin.firestore.Timestamp).toMillis(),
      durationMinutes: data.durationMinutes as number,
      revoked: data.revoked === true,
    };
  });
  // More = an 11th visible link (next page starts after the 10th shown), or
  // the scan cap stopped before the end (next page starts after the last
  // doc scanned).
  let nextAfterToken: string | null = null;
  if (visible.length > TEMP_LINK_HISTORY_PAGE_SIZE) nextAfterToken = docs[docs.length - 1].id;
  else if (!exhausted && lastScanned) nextAfterToken = lastScanned.id;

  return { links, nextAfterToken };
});

export const revokeTempClockLink = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const token = (request.data?.token ? String(request.data.token) : "").trim();
  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }

  const linkRef = db.collection("tempClockLinks").doc(token);
  const linkSnap = await linkRef.get();
  if (!linkSnap.exists || linkSnap.data()?.companyId !== callerCompanyId) {
    throw new HttpsError("not-found", "Link not found.");
  }
  // Audit 12/02: only links for the caller's sites.
  requireSite(caller, (linkSnap.data()?.siteId as string | null | undefined) ?? null);
  await linkRef.update({ revoked: true });
  return { success: true };
});

// Public, read-only, no PIN involved - lets the redeem page render its
// "Orbitsworks / {company} / Clock In" branding and a friendly expired/
// revoked state before anyone touches the PIN pad. Deliberately separate
// from redeemTempClockLink so just loading the page never counts against
// that endpoint's PIN-attempt rate limit.
export const getTempClockLinkInfo = onCall(async (request) => {
  const token = (request.data?.token ? String(request.data.token) : "").trim();
  if (!token) {
    throw new HttpsError("invalid-argument", "Missing link token.");
  }

  const linkSnap = await db.collection("tempClockLinks").doc(token).get();
  if (!linkSnap.exists) {
    return { valid: false };
  }
  const link = linkSnap.data() as {
    companyId: string;
    siteName: string;
    expiresAt: admin.firestore.Timestamp;
    revoked?: boolean;
  };

  if (link.revoked || link.expiresAt.toMillis() < Date.now()) {
    return { valid: false };
  }

  const companySnap = await db.collection("companies").doc(link.companyId).get();
  const companyName = (companySnap.data()?.name as string) ?? "";

  return {
    valid: true,
    companyName,
    siteName: link.siteName,
    expiresAt: link.expiresAt.toMillis(),
  };
});

// Public - deliberately has no request.auth check. This is the only path
// in the whole backend a signed-out caller can reach, so every trust
// decision here has to be re-derived from the token itself rather than
// from a custom claim: token existence/expiry/revocation gates the call
// at all, then the PIN (checked server-side, unlike the kiosk's on-device
// hash match, since a public page has no trusted local PIN cache to check
// against) identifies which employee is clocking in/out.
export const redeemTempClockLink = onCall({ memory: "512MiB" }, async (request) => {
  const token = (request.data?.token ? String(request.data.token) : "").trim();
  const pin = (request.data?.pin ? String(request.data.pin) : "").trim();
  const photoBase64 = request.data?.photo ? String(request.data.photo) : "";
  const location = parseLocation(request.data);
  const locationAccuracyM = location ? parseAccuracy(request.data?.accuracy) : null;

  if (!token) {
    throw new HttpsError("invalid-argument", "Missing link token.");
  }
  if (!/^\d{4}$/.test(pin)) {
    throw new HttpsError("invalid-argument", "PIN must be 4 digits.");
  }
  if (!photoBase64) {
    throw new HttpsError("invalid-argument", "A photo is required.");
  }
  const photoBuffer = decodeTempLinkPhoto(photoBase64);

  const linkRef = db.collection("tempClockLinks").doc(token);
  const linkSnap = await linkRef.get();
  if (!linkSnap.exists) {
    throw new HttpsError("not-found", "This link is invalid.");
  }
  const link = linkSnap.data() as {
    companyId: string;
    siteId: string | null;
    siteName: string;
    createdByUid: string;
    createdByName: string;
    expiresAt: admin.firestore.Timestamp;
    revoked?: boolean;
    wrongAttemptCount?: number;
  };

  if (link.revoked) {
    throw new HttpsError("failed-precondition", "This link has been revoked.");
  }
  if (link.expiresAt.toMillis() < Date.now()) {
    throw new HttpsError("failed-precondition", "This link has expired.");
  }

  // Rolling 60s rate limit, same shape as pins.ts's verifyPin, keyed by
  // token instead of uid since there's no signed-in caller here.
  // Audit 12/02: read + bump in ONE transaction - parallel requests used to
  // all read the same count and all get through.
  const attemptRef = db.collection("tempLinkAttempts").doc(token);
  const windowMs = 60 * 1000;
  const maxAttemptsPerWindow = 6;
  const retryAfterSeconds = await db.runTransaction(async (tx) => {
    const now = Date.now();
    const attemptSnap = await tx.get(attemptRef);
    let count = 0;
    let windowStart = now;
    if (attemptSnap.exists) {
      const data = attemptSnap.data() as { count?: number; windowStart?: number };
      if (data.windowStart && now - data.windowStart < windowMs) {
        count = data.count || 0;
        windowStart = data.windowStart;
      }
    }
    if (count >= maxAttemptsPerWindow) return Math.ceil((windowStart + windowMs - now) / 1000);
    tx.set(attemptRef, { count: count + 1, windowStart });
    return 0;
  });
  if (retryAfterSeconds > 0) {
    throw new HttpsError(
      "resource-exhausted",
      "Too many attempts. Try again in " + retryAfterSeconds + " seconds."
    );
  }

  const employeeDoc = await findActiveEmployeeByPin(link.companyId, pin);

  if (!employeeDoc) {
    // A 4-digit PIN is only 10,000 combinations, and this token is
    // reachable by anyone with the link - the per-minute rate limit alone
    // isn't enough over a full 60-minute link lifetime, so this also caps
    // total wrong guesses and kills the link outright past that cap.
    // Audit 12/02: counted in a transaction (parallel wrong guesses used to
    // overwrite each other's count and slip past the cap).
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(linkRef);
      const wrongAttemptCount = ((fresh.get("wrongAttemptCount") as number | undefined) ?? 0) + 1;
      const update: Record<string, unknown> = { wrongAttemptCount };
      if (wrongAttemptCount >= 15) update.revoked = true;
      tx.update(linkRef, update);
    });
    throw new HttpsError("not-found", "PIN not recognized.");
  }

  await attemptRef.delete();

  const employee = employeeDoc.data() as {
    name?: string;
    lastEventType?: string;
    subcontractorId?: string | null;
    subcontractorName?: string | null;
  };

  const currentStatus = deriveStatus(employee.lastEventType);
  const nextType: "in" | "out" = currentStatus === "out" ? "in" : "out";

  const photoUrl = await uploadTempLinkPhoto(link.companyId, employeeDoc.id, photoBuffer);

  const eventsRef = db.collection("companies").doc(link.companyId).collection("clockEvents");
  const nowTs = admin.firestore.Timestamp.now();
  const base = {
    employeeId: employeeDoc.id,
    employeeName: employee.name ?? "",
    siteId: link.siteId,
    siteName: link.siteName,
    subcontractorId: employee.subcontractorId ?? null,
    subcontractorName: employee.subcontractorName ?? null,
    source: "tempLink" as const,
    authorizedById: link.createdByUid,
    authorizedByName: link.createdByName,
    createdByUid: link.createdByUid,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    location,
    locationAccuracyM,
  };

  const batch = db.batch();
  // Mirrors clockQueue.js's queueClockEvent: clocking out while on break
  // auto-closes the break first, so a temp-link clock-out behaves exactly
  // like the kiosk's would for the same employee. Same location on both -
  // they're the same physical moment/device.
  if (currentStatus === "break" && nextType === "out") {
    batch.set(eventsRef.doc(), {
      ...base,
      type: "breakEnd",
      photoUrl: null,
      timestamp: admin.firestore.Timestamp.fromMillis(nowTs.toMillis() - 1),
    });
  }
  batch.set(eventsRef.doc(), {
    ...base,
    type: nextType,
    photoUrl,
    timestamp: nowTs,
  });
  await batch.commit();

  return {
    employeeName: employee.name ?? "",
    type: nextType,
    siteName: link.siteName,
  };
});
