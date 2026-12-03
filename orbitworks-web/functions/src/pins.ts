import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import * as admin from "firebase-admin";
import { db } from "./shared";
import { JUNK_PINS } from "./createEmployee";
import { addPinChange, readPinHistory } from "./lib/pinHistory";
import {
  employeeDocPinOnUpdate,
  employeePinData,
  employeePinRef,
  findActiveEmployeeByPin,
  readCompanyPins,
  readEmployeePin,
} from "./lib/employeePin";
import { getEmployeePinsSchema } from "./employeePinValidators";
import type { EmployeePinsResult } from "./employeePinTypes";
import { loadAdminCaller, requirePermission } from "./adminAccess";
import { canAccessSite, hasAllSites, resolveAdminAccess, type AdminAccess } from "./adminAccessModel";

// Audit 12/02: the mobile PIN functions (verifyPin, getPinSyncTable) used to
// trust the role claim alone and gave every caller every site's employees
// and PINs. Now the role + company are re-checked against users/{uid} (the
// doc is authoritative, like loadAdminCaller; a claim behind a demotion
// never wins) and an Admin limited to some sites only gets the employees of
// their sites. Supervisors / owners / full admins: every site, as before.
type PinCaller = { uid: string; companyId: string; role: "owner" | "admin" | "supervisor"; access: AdminAccess };
const PIN_ROLES = new Set(["owner", "admin", "supervisor"]);

async function loadPinCaller(request: { auth?: { uid: string; token: Record<string, unknown> } }): Promise<PinCaller> {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  const companyId = request.auth.token.companyId as string | undefined;
  const claimRole = request.auth.token.role as string | undefined;
  if (!companyId || !claimRole || !PIN_ROLES.has(claimRole)) throw new HttpsError("permission-denied", "Not authorized.");
  const snap = await db.collection("users").doc(request.auth.uid).get();
  const data = (snap.data() ?? {}) as { role?: string; companyId?: string; adminAccess?: unknown };
  // A doc without a role (only ever in tests) falls back to the claims.
  const docHasRole = snap.exists && typeof data.role === "string";
  if (docHasRole && (data.companyId !== companyId || !PIN_ROLES.has(data.role as string))) {
    throw new HttpsError("permission-denied", "Not authorized.");
  }
  const role = (docHasRole ? data.role : claimRole) as PinCaller["role"];
  // Supervisors aren't site-limited (they keep every site, as before).
  const access = role === "supervisor" ? resolveAdminAccess("owner", null) : resolveAdminAccess(role, data.adminAccess);
  return { uid: request.auth.uid, companyId, role, access };
}

// An employee is on a site an Admin can access when one of their assigned
// sites is theirs; no assigned site = "No site" (unassigned) - the same
// lists the mobile app's site picker shows (lib/activeSiteFilter.js).
export function employeeOnCallerSites(access: AdminAccess, assignedSiteIds: unknown): boolean {
  if (hasAllSites(access)) return true;
  const ids = Array.isArray(assignedSiteIds) ? assignedSiteIds.filter((x): x is string => typeof x === "string" && !!x) : [];
  if (ids.length === 0) return canAccessSite(access, null);
  return ids.some((id) => canAccessSite(access, id));
}

// Earlier PINs (Phase 5, lib/pinHistory.ts). Server-only.
export function pinHistoryRef(companyId: string, employeeId: string) {
  return db.collection("companies").doc(companyId).collection("employeePinHistory").doc(employeeId);
}

// --- PIN uniqueness (server-side, transactional) ---
//
// companies/{companyId}/pins/{pin} is a reservation index: doc ID is the
// PIN itself, so two concurrent transactions can never both "win" the same
// PIN - Firestore's transaction commit protocol rejects the loser and it
// retries with fresh reads. This is what actually closes the race
// condition that a client-side "query existing pins, then write" can
// never guarantee to close. { employeeId } on each reservation doc
// records who holds it; employeeId: null marks a pin claimed-but-not-yet-
// assigned (used only by reserveNewPin, for the moment between claiming a
// pin and the caller's own batch finishing employee creation).

// editedAt: when this PIN edit was made (an offline phone edit passes its
// own edit time; everything else passes "now"). Stored as
// fieldEditedAt.pin so a later-syncing older offline edit can tell it lost
// (see updateEmployeeProfile's last-edit-wins check). avoidJunk skips the
// guessable PINs for auto-generated candidates.
// Every real change also keeps the old PIN in employeePinHistory, in the
// same transaction, ended at the server's time (not editedAt), so a punch
// saved offline before the change still syncs (lib/pinHistory.ts).
export async function reservePinForEmployee(
  companyId: string,
  employeeId: string,
  desiredPin: string | null,
  opts: { editedAt?: admin.firestore.Timestamp; avoidJunk?: boolean; extraFields?: Record<string, unknown> } = {}
): Promise<string> {
  const employeeRef = db.collection("companies").doc(companyId).collection("employees").doc(employeeId);
  const pinsRef = db.collection("companies").doc(companyId).collection("pins");
  const maxAttempts = desiredPin ? 1 : 20;
  const editedAt = opts.editedAt ?? admin.firestore.Timestamp.now();

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let candidate = desiredPin ?? Math.floor(1000 + Math.random() * 9000).toString();
    while (!desiredPin && opts.avoidJunk && JUNK_PINS.has(candidate)) {
      candidate = Math.floor(1000 + Math.random() * 9000).toString();
    }
    const candidateRef = pinsRef.doc(candidate);

    const taken = await db.runTransaction(async (tx) => {
      const employeeSnap = await tx.get(employeeRef);
      if (!employeeSnap.exists) {
        throw new HttpsError("not-found", "Employee not found.");
      }
      const employee = employeeSnap.data() as { pin?: string; fieldEditedAt?: { pin?: admin.firestore.Timestamp } };
      const oldPin = await readEmployeePin(companyId, employeeId, employee, tx);

      if (oldPin === candidate) {
        return false;
      }

      const candidateSnap = await tx.get(candidateRef);
      if (candidateSnap.exists) {
        const holder = candidateSnap.data() as { employeeId?: string | null };
        if (holder.employeeId && holder.employeeId !== employeeId) {
          return true;
        }
      }
      const historyRef = pinHistoryRef(companyId, employeeId);
      const historySnap = oldPin ? await tx.get(historyRef) : null;

      if (oldPin) {
        tx.delete(pinsRef.doc(oldPin));
        // Phase 5: the old PIN stays valid for punches made before now
        // (server time - see lib/pinHistory.ts).
        const nowMs = Date.now();
        const setMs = employee.fieldEditedAt?.pin?.toMillis?.() ?? 0;
        const history = addPinChange(readPinHistory(historySnap?.data()), oldPin, nowMs, setMs);
        tx.set(historyRef, { ...history, updatedAt: admin.firestore.Timestamp.fromMillis(nowMs) });
      }
      tx.set(candidateRef, {
        employeeId,
        updatedAt: admin.firestore.Timestamp.now(),
      });
      tx.update(employeeRef, { ...opts.extraFields, ...employeeDocPinOnUpdate(candidate), "fieldEditedAt.pin": editedAt });
      tx.set(employeePinRef(companyId, employeeId), employeePinData(candidate));
      return false;
    });

    if (!taken) {
      return candidate;
    }
    if (desiredPin) {
      throw new HttpsError("already-exists", "That PIN is already assigned to another employee.");
    }
    // auto-generate mode - loop and try a different random candidate
  }

  throw new HttpsError("resource-exhausted", "Could not generate a unique PIN. Try again.");
}

// Offline PIN edit (mobile): tries the PIN the phone chose, and if another
// employee already holds it, gives this employee a new unique (non-junk)
// PIN instead of failing - the phone already let the person use the
// offline PIN, so the sync has to land somewhere. Same reservation index
// and transaction as every other PIN write.
export async function reservePinOrReplacement(
  companyId: string,
  employeeId: string,
  desiredPin: string,
  editedAt: admin.firestore.Timestamp,
  extraFields: Record<string, unknown> = {}
): Promise<{ pin: string; changed: boolean }> {
  try {
    const pin = await reservePinForEmployee(companyId, employeeId, desiredPin, { editedAt, extraFields });
    return { pin, changed: false };
  } catch (err) {
    if (!(err instanceof HttpsError) || err.code !== "already-exists") throw err;
  }
  const pin = await reservePinForEmployee(companyId, employeeId, null, { editedAt, avoidJunk: true, extraFields });
  return { pin, changed: true };
}

// Claims a PIN for an employee that does not exist yet (acceptInvite
// creates the employee doc in a batch immediately after this call, using
// the returned PIN). Reserves with employeeId: null as a placeholder;
// the caller's own batch finalizes it - see acceptInvite in company.ts.
export async function reserveNewPin(companyId: string): Promise<string> {
  const pinsRef = db.collection("companies").doc(companyId).collection("pins");
  const maxAttempts = 20;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidate = Math.floor(1000 + Math.random() * 9000).toString();
    const candidateRef = pinsRef.doc(candidate);

    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(candidateRef);
      if (snap.exists) return false;
      tx.set(candidateRef, {
        employeeId: null,
        updatedAt: admin.firestore.Timestamp.now(),
      });
      return true;
    });

    if (claimed) return candidate;
  }

  throw new HttpsError("resource-exhausted", "Could not generate a unique PIN. Try again.");
}

export const setEmployeePin = onCall(async (request) => {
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

  const rawPin =
    request.data && request.data.pin !== undefined && request.data.pin !== null
      ? String(request.data.pin).trim()
      : null;

  if (rawPin !== null && !/^\d{4}$/.test(rawPin)) {
    throw new HttpsError("invalid-argument", "PIN must be exactly 4 digits.");
  }

  const pin = await reservePinForEmployee(callerCompanyId, employeeId, rawPin);
  return { success: true, pin };
});

// Migration/repair utility: builds the pins/{pin} uniqueness index for
// employees who already have a PIN (that index does not exist for data
// created before this reservation system was added), fixes any duplicate
// PINs that slipped through under the old client-side-only check by
// reassigning a fresh PIN to whichever employee loses the collision, and
// assigns a brand new PIN to anyone missing one entirely. Idempotent -
// safe to run more than once.
export const backfillEmployeePins = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;

  const employeesRef = db.collection("companies").doc(callerCompanyId).collection("employees");
  const pinsRef = db.collection("companies").doc(callerCompanyId).collection("pins");
  const employeesSnap = await employeesRef.get();

  // Stable order so that if a duplicate PIN already exists in the data,
  // the same employee consistently "wins" it on every run.
  const sortedDocs = [...employeesSnap.docs].sort((a, b) => a.id.localeCompare(b.id));
  const pinsById = await readCompanyPins(callerCompanyId, sortedDocs);

  let reservedExisting = 0;
  let conflictsFixed = 0;
  let backfilled = 0;

  for (const employeeDoc of sortedDocs) {
    const pin = pinsById.get(employeeDoc.id);
    if (!pin) continue;

    const pinRef = pinsRef.doc(pin);
    const claimed = await db.runTransaction(async (tx) => {
      const pinSnap = await tx.get(pinRef);
      if (pinSnap.exists) {
        const holder = pinSnap.data() as { employeeId?: string | null };
        if (holder.employeeId && holder.employeeId !== employeeDoc.id) {
          return false;
        }
        return true;
      }
      tx.set(pinRef, {
        employeeId: employeeDoc.id,
        updatedAt: admin.firestore.Timestamp.now(),
      });
      return true;
    });

    if (claimed) {
      reservedExisting++;
    } else {
      await reservePinForEmployee(callerCompanyId, employeeDoc.id, null);
      conflictsFixed++;
    }
  }

  for (const employeeDoc of sortedDocs) {
    if (pinsById.has(employeeDoc.id)) continue;
    await reservePinForEmployee(callerCompanyId, employeeDoc.id, null);
    backfilled++;
  }

  return { success: true, reservedExisting, conflictsFixed, backfilled };
});

export const verifyPin = onCall(async (request) => {
  const caller = await loadPinCaller(request);
  const companyId = caller.companyId;

  const pin = (request.data && request.data.pin ? String(request.data.pin) : "").trim();
  if (!/^\d{4}$/.test(pin)) {
    throw new HttpsError("invalid-argument", "PIN must be 4 digits.");
  }

  const uid = caller.uid;
  const attemptRef = db.collection("pinAttempts").doc(uid);
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxAttempts = 5;

  const attemptSnap = await attemptRef.get();
  let count = 0;
  let windowStart = now;

  if (attemptSnap.exists) {
    const data = attemptSnap.data() as { count?: number; windowStart?: number };
    if (data.windowStart && now - data.windowStart < windowMs) {
      count = data.count || 0;
      windowStart = data.windowStart;
    }
  }

  if (count >= maxAttempts) {
    const retryAfterSeconds = Math.ceil((windowStart + windowMs - now) / 1000);
    throw new HttpsError(
      "resource-exhausted",
      "Too many attempts. Try again in " + retryAfterSeconds + " seconds."
    );
  }

  await attemptRef.set({ count: count + 1, windowStart: windowStart });

  const employeeDoc = await findActiveEmployeeByPin(companyId, pin);
  // Audit 12/02: another site's employee = no match (and the try counts),
  // so a restricted admin can't learn other sites' PINs by guessing.
  if (!employeeDoc || !employeeOnCallerSites(caller.access, employeeDoc.get("assignedSiteIds"))) {
    return { matched: false };
  }

  await attemptRef.delete();

  const employee = employeeDoc.data() as Record<string, unknown>;

  return {
    matched: true,
    employee: {
      id: employeeDoc.id,
      name: employee.name,
      jobTitle: employee.jobTitle ?? null,
      photoUrl: employee.photoUrl ?? null,
      assignedSiteIds: employee.assignedSiteIds ?? [],
      isSupervisor: employee.isSupervisor ?? false,
    },
  };
});

// Duplicated from lib/stripe/tiers.ts's isProPlan - see geocoding.ts for
// why this can't just be imported.
function isProPlan(planTier: string | undefined | null): boolean {
  return !!planTier && planTier.startsWith("pro_");
}

// Returns the full PIN table (plaintext, over TLS) for the caller's
// company so the mobile app can hash it on-device and cache it for
// offline PIN validation. Also returns each employee's lastEventType
// (denormalized by onClockEventCreated in clockEvents.ts) so the app can
// determine current status (in/out/break) offline without a live
// Firestore query.
//
// Geofencing (Pro) Part 3: also returns each job site's geofence config
// and the company's enforcement mode, so the mobile app can cache them
// (lib/pinSync.js -> sites_cache) and run its own best-effort
// classification for the immediate clock-in UX with no signal at all.
// This is deliberately the same sync trigger as the PIN table (login,
// foreground, reconnect, 20-minute timer) rather than a second one - see
// usePinTableSync.js. It's advisory only: the authoritative
// classification is always recomputed server-side (onClockEventCreated /
// redeemTempClockLink), never trusted from what a client cached here.
export const getPinSyncTable = onCall({ memory: "512MiB" }, async (request) => {
  const caller = await loadPinCaller(request);
  const companyId = caller.companyId;

  const companyRef = db.collection("companies").doc(companyId);
  const [employeesSnap, sitesSnap, companySnap] = await Promise.all([
    companyRef.collection("employees").get(),
    companyRef.collection("jobSites").get(),
    companyRef.get(),
  ]);
  // Audit 12/02: an Admin limited to some sites gets only their sites'
  // employees, so only their PINs are returned.
  const mine = employeesSnap.docs.filter((doc) => employeeOnCallerSites(caller.access, doc.get("assignedSiteIds")));
  const pinsById = await readCompanyPins(companyId, mine);

  // Task 5 (K8): a kiosk record never punches anywhere, so it never goes to
  // a supervisor phone either.
  const employees = mine
    .filter((doc) => doc.get("kiosk") !== true)
    .map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        pin: pinsById.get(doc.id) ?? null,
        name: data.name ?? "",
        jobTitle: data.jobTitle ?? null,
        photoUrl: data.photoUrl ?? null,
        assignedSiteIds: data.assignedSiteIds ?? [],
        isSupervisor: data.isSupervisor ?? false,
        active: data.active === true,
        lastEventType: data.lastEventType ?? null,
        // When this last-known event actually happened server-side - lets
        // the device compare its OWN latest local action for this
        // employee against this one and keep whichever is actually newer
        // (see clockStatusLocal.js's getCurrentLocalStatus), instead of
        // always trusting its own queue just because it exists.
        lastEventTimestamp:
          data.lastEventTimestamp && typeof data.lastEventTimestamp.toMillis === "function"
            ? data.lastEventTimestamp.toMillis()
            : null,
        // Geofencing (Pro) auto-detection: the site the employee's last
        // clock event resolved to, so the app can hand a clock-out the
        // same site its matching clock-in landed on even after that
        // event's local queue row has been purged.
        lastEventSiteId: data.lastEventSiteId ?? null,
        lastEventSiteName: data.lastEventSiteName ?? null,
        subcontractorId: data.subcontractorId ?? null,
        subcontractorName: data.subcontractorName ?? null,
      };
    })
    .filter((e) => !!e.pin);

  const isPro = isProPlan(companySnap.data()?.planTier as string | undefined);

  // Audit 12/02: and only their sites.
  const sites = sitesSnap.docs.filter((doc) => canAccessSite(caller.access, doc.id)).map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      name: data.name ?? "",
      active: data.active === true,
      requireGeofence: isPro && data.requireGeofence === true,
      lat: data.lat ?? null,
      lng: data.lng ?? null,
      radiusMeters: data.radiusMeters ?? null,
    };
  });

  // hasLocatedSites gates whether the app skips its manual site picker at
  // all and attempts on-device ATTRIBUTION instead - matches detectSite's
  // own candidate pool in functions/src/geofencing.ts (any active site
  // with saved coordinates, geofenced or not).
  const hasLocatedSites = isPro && sites.some((s) => s.active && s.lat != null && s.lng != null);

  return { employees, sites, isPro, hasLocatedSites };
});

// Website (prod-readiness item 7): PINs for the Employees table and the
// Edit Employee modal, now that the PIN is moving off the employee doc that
// every admin AND supervisor can read. Admin/owner only (the website's
// dashboard is admin/owner only too). Reads employeePins, falling back to
// the old field for anyone not copied yet. Never logs a PIN.
export const getEmployeePins = onCall({ memory: "512MiB" }, async (request): Promise<EmployeePinsResult> => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "employees" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "employees");
  const callerCompanyId = caller.companyId;
  const parsed = getEmployeePinsSchema.safeParse(request.data ?? {});
  if (!parsed.success) {
    throw new HttpsError("invalid-argument", "Invalid request.");
  }
  const employeesRef = db.collection("companies").doc(callerCompanyId).collection("employees");
  const { employeeId } = parsed.data;
  if (employeeId) {
    const snap = await employeesRef.doc(employeeId).get();
    if (!snap.exists) return { pins: {} };
    const pin = await readEmployeePin(callerCompanyId, employeeId, snap.data());
    return { pins: pin ? { [employeeId]: pin } : {} };
  }
  const employeesSnap = await employeesRef.get();
  const pinsById = await readCompanyPins(callerCompanyId, employeesSnap.docs);
  return { pins: Object.fromEntries(pinsById) };
});
