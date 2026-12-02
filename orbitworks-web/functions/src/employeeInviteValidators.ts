import { z } from "zod";
import { emailField, employeeNameField, idField, isRealPastDate, joinCompanySchema, joinTokenField } from "./joinCompanyValidators";

// ---- Employee App email invite inputs (Phase 3B) ----
//
// Every invite callable parses its input with one of these BEFORE touching
// Firebase. The website's lib/validators/employeeInvite.ts has the same
// rules for the admin form - keep both in sync by hand.

// 32 random bytes as base64url = 43 chars. Same accepted range as crew
// code tokens, so the app's link check is one rule for both.
export const INVITE_TOKEN_BYTES = 32;
export const inviteTokenField = joinTokenField;

// Admin: create an invite. companyId always comes from the caller's
// claims, never the body.
//   existingEmployee - "Invite to app" on an employee row. The row's own
//                      sites are kept, so there is no siteId.
//   newPerson        - "Invite new person". siteId null = no site yet.
//                      fullName is required on the website form; optional
//                      here only so a page opened before the name box
//                      existed still works (the person then types it).
export const createEmployeeInviteSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("existingEmployee"), employeeId: idField, email: emailField }),
  z.object({ kind: z.literal("newPerson"), email: emailField, fullName: employeeNameField.optional(), siteId: idField.nullable() }),
]);
export type CreateEmployeeInviteInput = z.infer<typeof createEmployeeInviteSchema>;

// Admin: resend / revoke / remove one invite.
export const employeeInviteTokenSchema = z.object({ token: inviteTokenField });

// Public: what an invite link shows before sign-up. Anything that fails
// this is answered "no longer active", same as getJoinInfo.
export const getInviteInfoSchema = z.object({ token: inviteTokenField });

// Public: the sign-up itself. Exactly the QR sign-up fields (same name,
// email, password, consent, birthday, subcontractor and selfie rules); only
// the token means an invite instead of a crew code.
//
// fullName is only used for a newPerson invite that has no name saved (sent
// before the name box existed). Otherwise the server writes the name from
// the employee row / invite and ignores this one (lib/inviteName.ts).
// nameFromPrefill (Phase 5d): app builds up to 1.1.6 may still send it.
// Accepted, never used. Boolean only.
export const acceptEmployeeInviteSchema = joinCompanySchema.extend({
  token: inviteTokenField,
  nameFromPrefill: z.boolean().optional().default(false),
});
export type AcceptEmployeeInviteInput = z.infer<typeof acceptEmployeeInviteSchema>;

// Phase 5d: the autofill getInviteInfo sends (types: InvitePrefill). Built
// from the server's own docs, then cleaned with this before it leaves:
// a bad email drops the whole prefill (the app shows the empty form); any
// other bad field just becomes null (that box starts empty).
export const invitePrefillSchema = z.object({
  email: emailField,
  fullName: employeeNameField.nullable().catch(null),
  birthday: z
    .string()
    .refine((v) => isRealPastDate(v))
    .nullable()
    .catch(null),
  subcontractorId: idField.nullable().catch(null),
});

// Error reasons the app maps to screens (details.reason on the HttpsError).
// The app's lib/validators/joinSignup.js mapJoinError knows these names.
//   inviteInactive  bad / unknown / expired / revoked / already used link
//   inviteUnusable  existing-row invite whose row is now inactive or
//                   already has a login (re-checked at accept)
//   emailMismatch   sign-up email isn't the invited email
export const INVITE_ERRORS = {
  inviteInactive: "This invite is no longer active. Ask your admin to send a new one.",
  inviteUnusable: "This invite can't be used anymore. Ask your admin to send a new one.",
  emailMismatch: "Use the email address this invite was sent to.",
} as const;
export type InviteErrorReason = keyof typeof INVITE_ERRORS;
