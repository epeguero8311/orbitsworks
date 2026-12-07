// A clock-out nobody made by hand: auto clock-out, the deactivation
// clock-out, or the stale-session close (adminClockAction writes it with
// the note below). These never count as "Left late" (Schedule color,
// Approve Hours flag, alert). Same list as functions/src/shiftAlerts.ts
// (NOT_A_REAL_OUT + STALE_CLOSE_NOTE). Pure - plain-Node tests import it.
export const SYSTEM_OUT_SOURCES: ReadonlySet<string> = new Set(["autoClockOut", "employeeDeactivated"]);
export const STALE_CLOSE_NOTE = "Auto-closed stale session";

export function isSystemClockOut(e: { source?: unknown; note?: unknown } | null | undefined): boolean {
  if (!e) return false;
  if (typeof e.source === "string" && SYSTEM_OUT_SOURCES.has(e.source)) return true;
  return typeof e.note === "string" && e.note.startsWith(STALE_CLOSE_NOTE);
}
