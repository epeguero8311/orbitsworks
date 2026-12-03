// TODO(Phase 10): RATE LIMIT getInviteInfo along with acceptEmployeeInvite,
// joinCompany and getJoinInfo (public, unauthenticated): per-IP / per-token
// limits and App Check before prod.
import { kioskRecordsQuery, withoutKiosks } from "./lib/kioskCounts";
import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import { db } from "./shared";
import { CONSENT_VERSIONS } from "./consentVersions";
import { getInviteInfoSchema } from "./employeeInviteValidators";
import { MIN_SIGNUP_AGE } from "./joinCompanyValidators";
import { EmployeeInviteDoc, InviteInfoResult } from "./employeeInviteTypes";
import { inviteProblem, InviteCompany, InviteEmployeeRow } from "./lib/employeeInviteChecks";
import { buildInvitePrefill, PrefillRow } from "./lib/invitePrefill";
import type { JoinInfoSubcontractor } from "./getJoinInfo";
import { ipAllowed, TOO_MANY_MESSAGE } from "./lib/publicRateLimit";

// ---- Employee App: what an email invite link shows before sign-up ----
//
// Public, no auth. Same answer shape as getJoinInfo, so the app's sign-up
// screens are one flow for both (decision: same screens as the QR join):
//   - { status: "active", ... }  the invite can be used right now
//   - { status: "inactive" }     everything else: bad token, not found,
//     expired, revoked, used, company not Core/Pro or past due, no seat,
//     existing row inactive or already linked. The reason is never sent.
// A Firestore failure throws a plain "internal" (the app offers Retry).
//
// Phase 5d autofill: the active answer also carries prefill (the invited
// email, the row's or invite's name, plus the row's birthday /
// subcontractor for "Invite to app") - see lib/invitePrefill.ts. This replaces decision M1's "never the
// email": the link is a 256-bit secret mailed to that address, and the app
// shows the email read-only. Still sent ONLY for a usable invite (inactive
// says nothing), and still never counts, caps, PIN, phone, rate, other
// ids or anything about other employees. Never logs the token.
//
// Subcontractors: the company's own active ones (decision N1); the app
// adds "the company itself" as the default.

export interface InviteInfoHooks {
  beforeLookup?: () => Promise<void>;
}

const INACTIVE: InviteInfoResult = { status: "inactive" };

function log(step: string, err: unknown) {
  const code = (err as { code?: unknown } | undefined)?.code;
  console.error("[getInviteInfo] failed", { step, code: typeof code === "string" || typeof code === "number" ? code : "unknown" });
}

export async function runGetInviteInfo(raw: unknown, hooks: InviteInfoHooks = {}): Promise<InviteInfoResult> {
  const parsed = getInviteInfoSchema.safeParse(raw);
  if (!parsed.success) return INACTIVE;

  try {
    if (hooks.beforeLookup) await hooks.beforeLookup();

    const inviteSnap = await db.collection("employeeInvites").doc(parsed.data.token).get();
    if (!inviteSnap.exists) return INACTIVE;
    const invite = inviteSnap.data() as EmployeeInviteDoc;
    if (typeof invite.companyId !== "string" || !invite.companyId) return INACTIVE;

    const companyRef = db.collection("companies").doc(invite.companyId);
    const employeesRef = companyRef.collection("employees");
    const [companySnap, rowSnap, counts] = await Promise.all([
      companyRef.get(),
      invite.kind === "existingEmployee" && invite.employeeId ? employeesRef.doc(invite.employeeId).get() : Promise.resolve(null),
      invite.kind === "newPerson"
        ? Promise.all([employeesRef.where("active", "==", true).count().get(), employeesRef.count().get(), kioskRecordsQuery(employeesRef).get()]).then(([a, t, k]) =>
            withoutKiosks({ active: a.data().count, total: t.data().count }, k)
          )
        : Promise.resolve(undefined),
    ]);
    const company = companySnap.exists ? (companySnap.data() as InviteCompany) : undefined;
    const row = rowSnap && rowSnap.exists ? (rowSnap.data() as InviteEmployeeRow & PrefillRow) : undefined;
    if (inviteProblem({ invite, company, row, counts })) return INACTIVE;

    const subsSnap = await companyRef.collection("subcontractors").get();
    const subcontractors: JoinInfoSubcontractor[] = subsSnap.docs
      .filter((s) => s.get("active") !== false)
      .map((s) => ({ id: s.id, name: String(s.get("name") ?? "").trim() }))
      .filter((s) => s.name.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      status: "active",
      companyName: company?.name ?? "your company",
      subcontractors,
      privacyPolicyVersion: CONSENT_VERSIONS.privacyPolicyVersion,
      biometricConsentVersion: CONSENT_VERSIONS.biometricConsentVersion,
      biometricConsentText: CONSENT_VERSIONS.biometricConsentText,
      minSignupAge: MIN_SIGNUP_AGE,
      // null if it couldn't be built - the app shows the empty form.
      prefill: buildInvitePrefill({ invite, row, subcontractorIds: subcontractors.map((x) => x.id) }),
    };
  } catch (err) {
    log("lookup", err);
    throw new HttpsError("internal", "Couldn't load this invite. Try again.");
  }
}

export const getInviteInfo = onCall(async (request) => {
  try {
    // prod-readiness item 8: lookups per network.
    if (!(await ipAllowed("ipInfo", request.rawRequest))) {
      throw new HttpsError("resource-exhausted", TOO_MANY_MESSAGE, { reason: "tooMany" });
    }
    return await runGetInviteInfo(request.data);
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    log("unexpected", err);
    throw new HttpsError("internal", "Couldn't load this invite. Try again.");
  }
});
