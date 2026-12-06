import { z } from "zod";

// ---- employeeClockPunch input (Employee App clock in/out/breaks) ----
//
// Hand-kept copy of functions/src/employeeClockValidators.ts (the functions
// package can't import from here) - keep both in sync by hand. The server's
// copy is the one that runs; this one documents the same contract for the
// website (punch capture fix 12/06: brought fully back in sync).

export const EMPLOYEE_CLOCK_ACTIONS = ["in", "out", "breakStart", "breakEnd"] as const;
export type EmployeeClockAction = (typeof EMPLOYEE_CLOCK_ACTIONS)[number];

export const clockRequestIdField = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Invalid request id");

export const clockPinField = z.string().regex(/^\d{4}$/, "Enter your 4-digit PIN.");

export const clockPhotoPathField = z
  .string()
  .max(512)
  .regex(/^companies\/[A-Za-z0-9_-]{1,128}\/clockEvents\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_.-]{1,128}\.jpg$/, "Invalid photo");

const idField = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

export const PHONE_CAPTURE_ISSUE_VALUES = ["photoUploadFailed", "pinNotVerified"] as const;
export const phoneCaptureIssuesField = z
  .array(z.enum(PHONE_CAPTURE_ISSUE_VALUES))
  .max(PHONE_CAPTURE_ISSUE_VALUES.length)
  .optional()
  .catch(undefined);

// ---- Phase 6: where the punch happened ----
//
// The phone's fix for this punch: lat/lng, accuracy (meters, may be null
// on some phones) and fixAtMs (when the phone got the fix, phone clock).
// Accuracy above LOCATION_ACCURACY_MAX_M is not a real fix. Only used for
// display and Pro site detection, never to decide whether a punch counts.
export const LOCATION_ACCURACY_MAX_M = 100000;

export const punchLocationSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    accuracyM: z.number().finite().min(0).max(LOCATION_ACCURACY_MAX_M).nullable(),
    fixAtMs: z.number().int().positive(),
  })
  .strict();

export type PunchLocation = z.infer<typeof punchLocationSchema>;

export const employeeClockPunchSchema = z
  .object({
    action: z.enum(EMPLOYEE_CLOCK_ACTIONS),
    requestId: clockRequestIdField,
    pin: clockPinField.optional(),
    photoPath: clockPhotoPathField.optional(),
    companyId: idField.optional(),
    employeeId: idField.optional(),
    // true = only check the PIN (before the camera opens); nothing is
    // written. The real punch still checks the PIN itself.
    checkPinOnly: z.literal(true).optional(),
    // Phase 4 offline punches: when the employee made this punch on the
    // phone (ms since epoch). Present only for a punch that was queued on
    // the phone and is being sent later; the server then uses this time
    // (within limits) instead of its own and tags the event "synced late".
    queuedAtMs: z.number().int().positive().optional(),
    // Fast sync (see employeeClockQueued.ts): how long the queued punch
    // waited on the phone, by its uptime clock in the same app run.
    waitMs: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
    // When the phone expected the punch to be: last server time it saw +
    // uptime since. Only used to set phoneClockOff.
    expectedAtMs: z.number().int().positive().optional(),
    // B (2026-11-21): the phone's last server contact before the punch
    // (server time it saw, kept across restarts) - time-not-proven and
    // clock-set-back flags. Never rejects anything.
    lastServerMs: z.number().int().positive().optional(),
    // B: a queued clock in/out whose face photo the phone lost. Recorded
    // anyway, without a photo, and flagged "photo missing, face not checked".
    photoMissing: z.literal(true).optional(),
    // Phase 6. Missing = an older app (no location step). null = the phone
    // tried and had no fix. A bad value also becomes null - a location
    // problem never rejects a punch.
    location: punchLocationSchema.nullable().optional().catch(null),
    // Punch capture fix (12/06, captureIssues.ts): what the phone itself
    // couldn't capture (photoUploadFailed, pinNotVerified). Queued punches
    // only; an unknown value is dropped, never a refused punch.
    captureIssues: phoneCaptureIssuesField,
  })
  .refine(
    (v) => v.queuedAtMs !== undefined || (v.waitMs === undefined && v.expectedAtMs === undefined && v.lastServerMs === undefined),
    {
      message: "waitMs, expectedAtMs and lastServerMs only come with a queued time.",
      path: ["waitMs"],
    }
  )
  .refine((v) => v.photoMissing !== true || (v.queuedAtMs !== undefined && (v.action === "in" || v.action === "out")), {
    message: "Only a queued clock in or out can be sent without its photo.",
    path: ["photoMissing"],
  })
  .refine((v) => v.captureIssues === undefined || v.queuedAtMs !== undefined, {
    message: "captureIssues only come with a queued time.",
    path: ["captureIssues"],
  })
  // Punch capture fix: a QUEUED clock in/out may come without its PIN (the
  // phone lost it - recorded with pinNotVerified). A live one needs it.
  // Never a PIN on a break.
  .refine((v) => (v.action === "in" || v.action === "out" ? v.queuedAtMs !== undefined || v.pin !== undefined : v.pin === undefined), {
    message: "A PIN is needed to clock in or out, and never for a break.",
    path: ["pin"],
  })
  .refine((v) => v.checkPinOnly !== true || v.queuedAtMs === undefined, {
    message: "A PIN check never carries a queued time.",
    path: ["queuedAtMs"],
  })
  .refine((v) => v.checkPinOnly !== true || v.action === "in" || v.action === "out", {
    message: "Only clock in and out check a PIN.",
    path: ["checkPinOnly"],
  })
  // Punch capture fix: a QUEUED clock in/out may come without its photo
  // (upload failed - recorded with photoUploadFailed). A live one needs it.
  // Never a photo on a break, a PIN check or with photoMissing.
  .refine((v) => photoPathAllowed(v), {
    message: "A photo is needed to clock in or out (unless the phone couldn't send it), and never for a break or a PIN check.",
    path: ["photoPath"],
  });

function photoPathAllowed(v: { action: string; checkPinOnly?: true; photoMissing?: true; queuedAtMs?: number; photoPath?: string }): boolean {
  const takesPhoto = (v.action === "in" || v.action === "out") && v.checkPinOnly !== true && v.photoMissing !== true;
  if (!takesPhoto) return v.photoPath === undefined;
  return v.queuedAtMs !== undefined || v.photoPath !== undefined;
}

// attachClockPhoto (punch capture fix, 12/06): attach a photo that uploaded
// after its punch was recorded. Who it is comes from the login's claims;
// the photo is always the punch's own path.
export const attachClockPhotoSchema = z.object({ requestId: clockRequestIdField }).strict();

export type EmployeeClockPunchInput = z.infer<typeof employeeClockPunchSchema>;

// ---- getMyPinVerifier input (Employee App PIN check on the phone) ----
// Takes nothing: who it is comes from the login's claims only.
export const getMyPinVerifierSchema = z.object({}).strict();

// ---- getMyPin input (Phase 10 A1: "Show PIN" on the Settings tab) ----
// Takes nothing either: only ever the signed-in employee's own PIN.
export const getMyPinSchema = z.object({}).strict();
