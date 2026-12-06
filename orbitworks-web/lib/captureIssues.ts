// Punch capture fix (12/06): what the system couldn't capture on a punch
// that was recorded anyway (ClockEvent.captureIssues). Shown in Approve
// Hours as a "Corruption Error" - a system fault, never the employee's.
//
// Same list as functions/src/captureIssues.ts (the functions package can't
// import from here) - keep both in sync by hand.

export const CAPTURE_ISSUES = [
  "photoUploadFailed",
  "imageCorrupted",
  "photoTooOld",
  "photoMissing",
  "pinNotVerified",
  "pinCheckFailed",
  "employeeInactive",
  "timestampIssue",
] as const;

export type CaptureIssue = (typeof CAPTURE_ISSUES)[number];

export const CORRUPTION_ERROR_LABEL = "Corruption Error";

// Approve Hours wording (sentence case, one line each).
export const CAPTURE_ISSUE_LABEL: Record<CaptureIssue, string> = {
  photoUploadFailed: "Photo didn't upload from the device",
  imageCorrupted: "Photo file was damaged",
  photoTooOld: "Photo reached the server late",
  photoMissing: "Photo was lost on the device before it could upload",
  pinNotVerified: "PIN couldn't be checked (the device no longer had it)",
  pinCheckFailed: "PIN check didn't pass when it synced (the PIN may have changed)",
  employeeInactive: "Employee's account was inactive when it synced",
  timestampIssue: "Device clock was wrong - the time was estimated",
};

// Known issues only, each once, in CAPTURE_ISSUES order.
export function captureIssuesOf(event: { captureIssues?: unknown } | null | undefined): CaptureIssue[] {
  const raw = event && Array.isArray(event.captureIssues) ? event.captureIssues : [];
  const set = new Set(raw.filter((v): v is CaptureIssue => typeof v === "string" && (CAPTURE_ISSUES as readonly string[]).includes(v)));
  return CAPTURE_ISSUES.filter((i) => set.has(i));
}

export function hasCaptureIssues(event: { captureIssues?: unknown } | null | undefined): boolean {
  return captureIssuesOf(event).length > 0;
}
