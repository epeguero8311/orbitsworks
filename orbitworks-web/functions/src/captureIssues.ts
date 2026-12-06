// ---- Punch capture fix (12/06): a punch needs only WHO + WHEN ----
//
// A queued punch (Employee App phone or Kiosk tablet) is recorded whenever
// the server can confirm WHO (the login's claims + the employee doc) and
// WHEN (queuedAtMs). Every other check that fails - photo, PIN, account
// state, the phone's clock - no longer refuses the punch: it adds one of
// these to the event's captureIssues, the admin gets a punchCorruption
// ("Corruption Error") alert listing them, and Approve Hours shows them on
// the punch. Every punch goes to Approvals before payroll anyway.
//
// The wording is a SYSTEM fault, never the employee's misconduct.
//
// Same list as the website's lib/captureIssues.ts (this package can't import
// across the web boundary) - keep both in sync by hand.

export const CAPTURE_ISSUES = [
  // The phone tried to upload the photo and gave up (it keeps trying and
  // attaches it later with attachClockPhoto).
  "photoUploadFailed",
  // The uploaded file was not a usable image (wrong type, empty, too big).
  "imageCorrupted",
  // The photo is this punch's own file but reached the server more than
  // PHOTO_MAX_AGE_MS before the punch did. Kept on the punch.
  "photoTooOld",
  // The phone lost the photo before it could upload (B, 2026-11-21).
  "photoMissing",
  // No PIN could be checked: the phone no longer had it (keychain lost it,
  // or the punch was saved by an older build that deleted it).
  "pinNotVerified",
  // The PIN sent with the punch didn't pass the check when it synced (or
  // the 5-a-day wrong-PIN cap was reached, so it wasn't checked).
  "pinCheckFailed",
  // The employee was inactive when the punch reached the server.
  "employeeInactive",
  // The phone's clock put the punch in the future: the time was replaced
  // (expectedAtMs or the server's time) and the phone's own time kept.
  "timestampIssue",
] as const;

export type CaptureIssue = (typeof CAPTURE_ISSUES)[number];

// What the phone itself may report (it only knows about these two).
export const PHONE_CAPTURE_ISSUES = ["photoUploadFailed", "pinNotVerified"] as const;

// The photo issues attachClockPhoto clears once the photo is on the punch.
export const PHOTO_ISSUES: readonly CaptureIssue[] = ["photoUploadFailed", "imageCorrupted", "photoTooOld", "photoMissing"];

// Plain words for the alert and Approve Hours (system fault wording).
export const CAPTURE_ISSUE_TEXT: Record<CaptureIssue, string> = {
  photoUploadFailed: "the photo didn't upload from the device",
  imageCorrupted: "the photo file was damaged",
  photoTooOld: "the photo reached the server late",
  photoMissing: "the photo was lost on the device before it could upload",
  pinNotVerified: "the PIN couldn't be checked (the device no longer had it)",
  pinCheckFailed: "the PIN check didn't pass when it synced (the PIN may have changed)",
  employeeInactive: "the employee's account was inactive when it synced",
  timestampIssue: "the device's clock was wrong - the time was estimated",
};

export function isCaptureIssue(v: unknown): v is CaptureIssue {
  return typeof v === "string" && (CAPTURE_ISSUES as readonly string[]).includes(v);
}

// Known issues only, each once, in CAPTURE_ISSUES order.
export function normalizeIssues(list: readonly unknown[]): CaptureIssue[] {
  const set = new Set(list.filter(isCaptureIssue));
  return CAPTURE_ISSUES.filter((i) => set.has(i));
}

// "Corruption Error" alert text.
export function corruptionMessage(name: string, actionText: string, whenText: string, issues: readonly CaptureIssue[]): string {
  const items = issues.map((i) => CAPTURE_ISSUE_TEXT[i]).join("; ");
  return `${name}'s ${actionText} at ${whenText} was recorded, but the system couldn't capture everything: ${items}. Check it in Approve Hours.`;
}

// wrongAccount on a queued punch: not recorded (WHO can't be confirmed),
// kept on the device, the admin is told.
export function heldPunchMessage(name: string, actionText: string, whenText: string): string {
  return `A ${actionText} at ${whenText} for ${name} is saved on the device but couldn't be recorded: the app login no longer matches this employee. It stays on the device and sends once the login is fixed.`;
}
