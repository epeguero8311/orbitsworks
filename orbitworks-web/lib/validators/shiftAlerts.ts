import { z } from "zod";

// Scheduling V1 Step 10: the shift alert fields in the company's alerts map,
// checked before Settings saves. firestore.rules checks them again
// (validCompanyShiftAlerts); functions/src/shiftAlerts.ts reads them.

const MINUTES_MSG = "Left early: minutes must be a whole number from 0 to 240.";

export const shiftAlertsSchema = z.object({
  shiftLateAlert: z.boolean(),
  shiftNoShowAlert: z.boolean(),
  shiftLeftEarlyAlert: z.boolean(),
  shiftLeftEarlyMinutes: z.number({ error: MINUTES_MSG }).int(MINUTES_MSG).min(0, MINUTES_MSG).max(240, MINUTES_MSG),
  shiftEarlyClockInAlert: z.boolean(),
  shiftLeftLateAlert: z.boolean(),
});

// First problem to show, or null. The other alert keys are left alone.
export function shiftAlertsError(alerts: unknown): string | null {
  const r = shiftAlertsSchema.safeParse(alerts);
  return r.success ? null : (r.error.issues[0]?.message ?? "Check the shift alerts.");
}
