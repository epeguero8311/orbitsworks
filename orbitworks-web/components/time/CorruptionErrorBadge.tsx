import type { ClockEvent } from "@/lib/types";
import { CAPTURE_ISSUE_LABEL, CORRUPTION_ERROR_LABEL, captureIssuesOf } from "@/lib/captureIssues";

// Punch capture fix (12/06): a red "Corruption Error" pill on a punch the
// system recorded without capturing everything (ClockEvent.captureIssues).
// Sits next to the Adjusted pill; hover lists what went wrong. Nothing when
// the punch has no capture issues.
export function CorruptionErrorBadge({ event }: { event: Pick<ClockEvent, "captureIssues"> }) {
  const issues = captureIssuesOf(event);
  if (issues.length === 0) return null;
  const detail = issues.map((i) => CAPTURE_ISSUE_LABEL[i]).join("\n");
  return (
    <span
      title={detail}
      aria-label={`${CORRUPTION_ERROR_LABEL}: ${issues.map((i) => CAPTURE_ISSUE_LABEL[i]).join(", ")}`}
      className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700"
    >
      {CORRUPTION_ERROR_LABEL}
    </span>
  );
}
