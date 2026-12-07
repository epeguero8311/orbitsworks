import { z } from "zod";
import { overtimeSettingsSchema } from "@/lib/validators/overtimeSettings";
import {
  LATE_AFTER_MAX_MIN,
  SCHEDULING_RANGES,
  type SchedulingSettings,
  type SchedulingValues,
} from "@/lib/schedulingSettings";

// Scheduling V1 Step 7: the Schedule settings, checked before either screen
// (Schedule gear, Settings > Scheduling) writes the company doc.
// firestore.rules checks the new map again (validCompanySchedulingSettings).

function whole(label: string, min: number, max: number) {
  const msg = `${label} must be a whole number from ${min} to ${max}.`;
  return z.number({ error: msg }).int(msg).min(min, msg).max(max, msg);
}

const R = SCHEDULING_RANGES;
const OPENS_AT_MSG = "Day view opens at must be a half-hour time.";

export const schedulingSettingsSchema = z.strictObject({
  noClockInAfterMin: whole("No clock-in after", R.noClockInAfterMin.min, R.noClockInAfterMin.max),
  earlyClockOutAfterMin: whole("Early clock-out after", R.earlyClockOutAfterMin.min, R.earlyClockOutAfterMin.max),
  earlyClockInAfterMin: whole("Early after", R.earlyClockInAfterMin.min, R.earlyClockInAfterMin.max),
  leftLateAfterMin: whole("Left late after", R.leftLateAfterMin.min, R.leftLateAfterMin.max),
  dayViewOpensAtMin: z
    .number({ error: OPENS_AT_MSG })
    .int(OPENS_AT_MSG)
    .min(R.dayViewOpensAtMin.min, OPENS_AT_MSG)
    .max(R.dayViewOpensAtMin.max, OPENS_AT_MSG)
    .multipleOf(R.dayViewOpensAtMin.step, OPENS_AT_MSG),
  minRestHours: whole("Min rest between shifts", R.minRestHours.min, R.minRestHours.max),
  maxDayHours: whole("Max hours in a day", R.maxDayHours.min, R.maxDayHours.max),
});

export const lateAfterSchema = whole("Late after", 0, LATE_AFTER_MAX_MIN);

// First problem to show, or null. Late after / Overtime after are only
// checked when changed, so an older saved value never blocks a save. (The
// Settings page leaves Overtime after out: overtimeSettingsSchema has it.)
export function schedulingValuesError(
  current: SchedulingSettings & Partial<SchedulingValues>,
  original: Partial<SchedulingValues>
): string | null {
  const { lateAfterMin, overtimeAfterHours, ...settings } = current;
  const results = [schedulingSettingsSchema.safeParse(settings).error];
  const extra: (z.ZodError | undefined)[] = [];
  if (lateAfterMin !== original.lateAfterMin) extra.push(lateAfterSchema.safeParse(lateAfterMin).error);
  if (overtimeAfterHours !== original.overtimeAfterHours) {
    extra.push(overtimeSettingsSchema.shape.weeklyOvertimeThreshold.safeParse(overtimeAfterHours).error);
  }
  const bad = [...results, ...extra].find((e) => e);
  return bad ? (bad.issues[0]?.message ?? "Check the Scheduling settings.") : null;
}
