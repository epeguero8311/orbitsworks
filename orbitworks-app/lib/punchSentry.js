import * as Sentry from "@sentry/react-native";

// Punch capture fix (12/06): one Sentry message per punch that was sent
// flagged, skipped (backoff) or held, on the Employee App / Kiosk queues -
// same pattern as the supervisor queue's "queueSync:photoDropped". The
// user id and companyId tags are also set globally by AuthContext; the
// companyId tag is repeated here so a kiosk event (no user doc) has it.
// Never a PIN, a photo, a name or a location - only the step, the reason
// and counts.
//
//   area  - "employeePunch" | "kioskPunch" | "employeeComment"
//   event - e.g. "sentFlagged", "skipped", "held", "photoAttachFailed"
export function reportPunchIssue(area, event, { companyId, requestId, action, reason, attempts, issues } = {}) {
  try {
    Sentry.captureMessage(`${area}:${event}`, {
      level: "warning",
      tags: {
        area,
        event,
        reason: reason ? String(reason).slice(0, 60) : "none",
        ...(companyId ? { companyId } : {}),
      },
      contexts: {
        punch: {
          requestId: requestId || null,
          action: action || null,
          attempts: Number.isFinite(attempts) ? attempts : null,
          issues: Array.isArray(issues) ? issues.join(",") : null,
        },
      },
    });
  } catch {
    // Sentry must never affect a punch.
  }
}

// The short reason of an error (server reason, else its code), for tags.
export function errorReason(err) {
  return String((err && err.details && err.details.reason) || (err && err.code) || (err && err.message) || "error").slice(0, 60);
}
