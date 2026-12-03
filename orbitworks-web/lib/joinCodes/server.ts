import "server-only";
import { randomBytes, randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { isProPlan } from "@/lib/stripe/tiers";
import { canAccessSite, hasPermission, resolveAdminAccess, type AdminAccess } from "@/lib/adminAccess";
import {
  joinCodeCreateSchema,
  joinCodeTokenField,
  joinCodeUpdateSchema,
  withActiveCap,
} from "@/lib/validators/joinCode";
import type { JoinCode, JoinCodeListItem, JoinCodeListResponse, JoinCodeStatus, PlanFullReason } from "@/lib/types";

// Server-only logic for the Pro company join code (QR). Used by
// app/api/join-codes/* and app/j/[token]. joinCodes/{token} is denied to
// every client in firestore.rules, so the Admin SDK here is the only path.
// Never log a token - log() below redacts anything token-shaped.
// The token in the /j/{token} path (and so in hosting request logs) is accepted: the QR link is public by design, joinCompany enforces limits, and admins can revoke.

const TOKEN_BYTES = 24;
const ADMIN_ROLES = new Set(["admin", "owner"]);

type JoinCodeDoc = Omit<JoinCode, "id" | "expiresAt" | "createdAt" | "updatedAt" | "revokedAt"> & {
  expiresAt: Timestamp | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  revokedAt: Timestamp | null;
};

interface CompanyPlanFields {
  name?: string;
  planTier?: string | null;
  employeeCap?: number | null;
  totalEmployeeCap?: number | null;
}

export interface Seats {
  activeCap: number | null;
  activeCount: number;
  seatsLeft: number | null;
  totalCap: number | null;
  totalCount: number;
  // Which plan cap stops a new join right now, or null if one more fits.
  planFull: PlanFullReason | null;
}

export interface ProAdminCaller {
  uid: string;
  companyId: string;
  seats: Seats;
  // Hotfix 12/03 (4A): the caller's access, from users/{uid} (never claims).
  access: AdminAccess;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function redact(text: string): string {
  return text.replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]");
}

function log(route: string, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[join-codes] ${route} failed: ${redact(message)}`);
}

export function errorResponse(route: string, err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  log(route, err);
  return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
}

export async function readJsonBody(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ApiError(400, "Invalid request body.");
  }
}

// Caps come from the company doc (employeeCap / totalEmployeeCap, set by the
// Stripe webhook from the tier). Counts are LIVE count queries, not the
// activeEmployeeCount counter. Same rule as overSeatCaps in
// functions/src/lib/signupShared.ts (what getJoinInfo and joinCompany use),
// so the website never calls a code active that the app turns away.
export function seatsFrom(company: CompanyPlanFields, counts: { active: number; total: number }): Seats {
  const activeCap = company.employeeCap ?? null;
  const totalCap = company.totalEmployeeCap ?? null;
  const seatsLeft = activeCap === null ? null : Math.max(0, activeCap - counts.active);
  let planFull: PlanFullReason | null = null;
  if (activeCap !== null && activeCap - counts.active <= 0) planFull = "active";
  else if (totalCap !== null && totalCap - counts.total <= 0) planFull = "total";
  return { activeCap, activeCount: counts.active, seatsLeft, totalCap, totalCount: counts.total, planFull };
}

async function liveSeats(companyId: string, company: CompanyPlanFields): Promise<Seats> {
  const employees = adminDb.collection("companies").doc(companyId).collection("employees");
  const [active, total, kiosks] = await Promise.all([
    employees.where("active", "==", true).count().get(),
    employees.count().get(),
    employees.where("kiosk", "==", true).get(),
  ]);
  // Task 5 (K8): kiosk records (shared tablets) never take a seat.
  const activeKiosks = kiosks.docs.filter((d) => d.get("active") === true).length;
  return seatsFrom(company, {
    active: Math.max(0, active.data().count - activeKiosks),
    total: Math.max(0, total.data().count - kiosks.size),
  });
}

// Every /api/join-codes/* route: valid ID token, role admin|owner from
// claims, companyId from claims (never the body), company on a Pro plan
// read from the server-side company doc.
export async function requireProAdmin(request: NextRequest): Promise<ProAdminCaller> {
  const header = request.headers.get("authorization") || "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!idToken) throw new ApiError(401, "Missing auth token.");

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(idToken);
  } catch {
    throw new ApiError(401, "Invalid auth token.");
  }
  const role = decoded.role as string | undefined;
  const companyId = decoded.companyId as string | undefined;
  if (!companyId || !role || !ADMIN_ROLES.has(role)) {
    throw new ApiError(403, "Not authorized.");
  }

  // Hotfix 12/03 (4A): QR codes sign people up as employees, so they need
  // the Employees permission, and a site-limited admin only sees and
  // manages codes for their own sites (siteId null = "unassigned"). The
  // users doc is authoritative, like the callables' loadAdminCaller.
  const userSnap = await adminDb.collection("users").doc(decoded.uid).get();
  const user = (userSnap.data() ?? {}) as { role?: string; companyId?: string; adminAccess?: unknown };
  const docHasRole = userSnap.exists && typeof user.role === "string";
  if (docHasRole && (user.companyId !== companyId || !ADMIN_ROLES.has(user.role as string))) {
    throw new ApiError(403, "Not authorized.");
  }
  const access = resolveAdminAccess(docHasRole ? user.role : role, user.adminAccess);
  if (!hasPermission(access, "employees")) {
    throw new ApiError(403, "You don't have the \"Create / edit employees\" permission.");
  }

  const companySnap = await adminDb.collection("companies").doc(companyId).get();
  const company = (companySnap.data() ?? {}) as CompanyPlanFields;
  if (!companySnap.exists || !isProPlan(company.planTier)) {
    throw new ApiError(403, "QR codes are a Pro feature.");
  }
  return { uid: decoded.uid, companyId, seats: await liveSeats(companyId, company), access };
}

// 4A: a code (or the site picked for it) outside the caller's sites.
function siteOrThrow(caller: ProAdminCaller, siteId: string | null | undefined) {
  if (!canAccessSite(caller.access, siteId ?? null)) throw new ApiError(403, "That job site isn't one of your sites.");
}

export function generateJoinToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function computeJoinCodeStatus(code: JoinCodeDoc, planFull: PlanFullReason | null, nowMs: number = Date.now()): JoinCodeStatus {
  if (code.status === "revoked" || code.replacedByToken) return "revoked";
  if (code.expiresAt && code.expiresAt.toMillis() <= nowMs) return "expired";
  if (code.userLimit !== null && (code.joinedCount ?? 0) >= code.userLimit) return "full";
  if (planFull !== null) return "noSeats";
  return "active";
}

const codesRef = () => adminDb.collection("joinCodes");

async function namesById(companyId: string, sub: "jobSites" | "subcontractors", ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const col = adminDb.collection("companies").doc(companyId).collection(sub);
  const snaps = await adminDb.getAll(...unique.map((id) => col.doc(id)));
  for (const s of snaps) {
    if (s.exists) names.set(s.id, String(s.get("name") ?? ""));
  }
  return names;
}

export async function listJoinCodes(caller: ProAdminCaller): Promise<JoinCodeListResponse> {
  const snap = await codesRef().where("companyId", "==", caller.companyId).get();
  // Regenerated-away docs are history, not rows - the live token per codeId
  // is the one with no replacedByToken.
  const docs = snap.docs
    .map((d) => ({ token: d.id, data: d.data() as JoinCodeDoc }))
    .filter((d) => !d.data.replacedByToken)
    // 4A: a site-limited admin never gets another site's code (its token = the join link).
    .filter((d) => canAccessSite(caller.access, d.data.siteId ?? null));

  const siteNames = await namesById(caller.companyId, "jobSites", docs.flatMap((d) => (d.data.siteId ? [d.data.siteId] : [])));
  const subNames = await namesById(caller.companyId, "subcontractors", docs.flatMap((d) => d.data.subcontractorIds ?? []));
  const now = Date.now();

  const codes: JoinCodeListItem[] = docs.map(({ token, data }) => ({
    token,
    codeId: data.codeId,
    name: data.name,
    siteId: data.siteId ?? null,
    siteName: data.siteId ? siteNames.get(data.siteId) ?? "(deleted site)" : NO_JOB_SITE,
    subcontractorIds: data.subcontractorIds ?? [],
    subcontractorNames: (data.subcontractorIds ?? []).map((id) => subNames.get(id) ?? "(deleted)"),
    userLimit: data.userLimit,
    expiresAt: data.expiresAt ? data.expiresAt.toMillis() : null,
    joinedCount: data.joinedCount ?? 0,
    status: computeJoinCodeStatus(data, caller.seats.planFull, now),
    createdAt: data.createdAt ? data.createdAt.toMillis() : null,
  }));
  codes.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return { ...caller.seats, codes };
}

function parseOrThrow<T>(result: { success: true; data: T } | { success: false; error: { issues: { message: string }[] } }): T {
  if (!result.success) throw new ApiError(400, result.error.issues[0]?.message ?? "Invalid input.");
  return result.data;
}

const NO_JOB_SITE = "No job site";

// Site (if any) and subcontractors must belong to the caller's company. A
// newly picked site/sub must be active; one already on the code may stay
// even if it was deactivated since. siteId null = no job site.
async function assertReferences(companyId: string, siteId: string | null, subIds: string[], existing?: JoinCodeDoc) {
  const company = adminDb.collection("companies").doc(companyId);
  if (siteId !== null) {
    const site = await company.collection("jobSites").doc(siteId).get();
    if (!site.exists) throw new ApiError(400, "Pick a job site.");
    if (site.get("active") === false && existing?.siteId !== siteId) {
      throw new ApiError(400, "That job site is inactive.");
    }
  }
  const unique = [...new Set(subIds)];
  if (unique.length === 0) return;
  const subs = await adminDb.getAll(...unique.map((id) => company.collection("subcontractors").doc(id)));
  for (const s of subs) {
    if (!s.exists) throw new ApiError(400, "Pick subcontractors from your list.");
    const wasOnCode = existing?.subcontractorIds?.includes(s.id) ?? false;
    if (s.get("active") === false && !wasOnCode) throw new ApiError(400, "One of those subcontractors is inactive.");
  }
}

function toExpiry(iso: string | null): Timestamp | null {
  return iso === null ? null : Timestamp.fromMillis(new Date(iso).getTime());
}

export async function createJoinCode(caller: ProAdminCaller, body: unknown): Promise<{ token: string }> {
  const input = parseOrThrow(withActiveCap(joinCodeCreateSchema, caller.seats.activeCap).safeParse(body));
  siteOrThrow(caller, input.siteId);
  await assertReferences(caller.companyId, input.siteId, input.subcontractorIds);

  const token = generateJoinToken();
  const doc: Omit<JoinCodeDoc, "createdAt" | "updatedAt"> & { createdAt: FieldValue; updatedAt: FieldValue } = {
    codeId: randomUUID(),
    name: input.name,
    companyId: caller.companyId,
    siteId: input.siteId,
    subcontractorIds: [...new Set(input.subcontractorIds)],
    userLimit: input.userLimit,
    expiresAt: toExpiry(input.expiresAt),
    joinedCount: 0,
    status: "active",
    createdByUid: caller.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    revokedAt: null,
    replacedByToken: null,
  };
  await codesRef().doc(token).create(doc);
  return { token };
}

// Another company's code (or a missing one) is a 404, never a 403 - don't
// confirm the token exists.
function ownedOrThrow(snap: FirebaseFirestore.DocumentSnapshot, companyId: string): JoinCodeDoc {
  const data = snap.data() as JoinCodeDoc | undefined;
  if (!snap.exists || !data || data.companyId !== companyId) throw new ApiError(404, "QR code not found.");
  return data;
}

function liveOrThrow(code: JoinCodeDoc) {
  if (code.status === "revoked" || code.replacedByToken) throw new ApiError(409, "This QR code was revoked.");
}

export async function updateJoinCode(caller: ProAdminCaller, body: unknown): Promise<{ token: string }> {
  const token = tokenFromBody(body);
  const ref = codesRef().doc(token);
  const existing = ownedOrThrow(await ref.get(), caller.companyId);
  siteOrThrow(caller, existing.siteId);
  liveOrThrow(existing);

  const input = parseOrThrow(withActiveCap(joinCodeUpdateSchema, caller.seats.activeCap).safeParse(body));
  siteOrThrow(caller, input.siteId);
  await assertReferences(caller.companyId, input.siteId, input.subcontractorIds, existing);

  await ref.update({
    name: input.name,
    siteId: input.siteId,
    subcontractorIds: [...new Set(input.subcontractorIds)],
    userLimit: input.userLimit,
    expiresAt: toExpiry(input.expiresAt),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { token };
}

function tokenFromBody(body: unknown): string {
  const check = joinCodeTokenField.safeParse((body as { token?: unknown } | null)?.token);
  if (!check.success) throw new ApiError(404, "QR code not found.");
  return check.data;
}

// New token doc with the same codeId, settings and joinedCount; the old doc
// is revoked and points at its replacement. One transaction, so a join
// can't land on the old doc after its count was copied.
export async function regenerateJoinCode(caller: ProAdminCaller, body: unknown): Promise<{ token: string }> {
  const oldRef = codesRef().doc(tokenFromBody(body));
  const newToken = generateJoinToken();
  await adminDb.runTransaction(async (tx) => {
    const old = ownedOrThrow(await tx.get(oldRef), caller.companyId);
    siteOrThrow(caller, old.siteId);
    liveOrThrow(old);
    const now = FieldValue.serverTimestamp();
    tx.create(codesRef().doc(newToken), {
      codeId: old.codeId,
      name: old.name,
      companyId: old.companyId,
      siteId: old.siteId ?? null,
      subcontractorIds: old.subcontractorIds ?? [],
      userLimit: old.userLimit,
      expiresAt: old.expiresAt,
      joinedCount: old.joinedCount ?? 0,
      status: "active",
      createdByUid: caller.uid,
      createdAt: now,
      updatedAt: now,
      revokedAt: null,
      replacedByToken: null,
    });
    tx.update(oldRef, { status: "revoked", revokedAt: now, replacedByToken: newToken, updatedAt: now });
  });
  return { token: newToken };
}

export async function revokeJoinCode(caller: ProAdminCaller, body: unknown): Promise<{ ok: true }> {
  const ref = codesRef().doc(tokenFromBody(body));
  await adminDb.runTransaction(async (tx) => {
    const code = ownedOrThrow(await tx.get(ref), caller.companyId);
    siteOrThrow(caller, code.siteId);
    liveOrThrow(code);
    const now = FieldValue.serverTimestamp();
    tx.update(ref, { status: "revoked", revokedAt: now, updatedAt: now });
  });
  return { ok: true };
}

// ---- Public /j/{token} ----

export type PublicJoinState =
  | { state: "live"; companyName: string }
  | { state: "inactive" } // revoked / expired / unknown token
  | { state: "accountProblem" }; // full / no seats / company not Pro

// Only ever exposes the company name, and only for a live code.
export async function getPublicJoinState(rawToken: string): Promise<PublicJoinState> {
  const check = joinCodeTokenField.safeParse(rawToken);
  if (!check.success) return { state: "inactive" };
  try {
    const snap = await codesRef().doc(check.data).get();
    if (!snap.exists) return { state: "inactive" };
    const code = snap.data() as JoinCodeDoc;
    const companySnap = await adminDb.collection("companies").doc(code.companyId).get();
    const company = (companySnap.data() ?? {}) as CompanyPlanFields;
    const status = computeJoinCodeStatus(code, (await liveSeats(code.companyId, company)).planFull);
    if (status === "revoked" || status === "expired") return { state: "inactive" };
    if (!companySnap.exists || !isProPlan(company.planTier) || status !== "active") return { state: "accountProblem" };
    return { state: "live", companyName: company.name ?? "your company" };
  } catch (err) {
    log("public lookup", err);
    return { state: "inactive" };
  }
}
