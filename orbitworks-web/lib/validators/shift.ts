import { z } from "zod";
import type { ShiftBreakMinutes } from "@/lib/types";

// Scheduling V1: one shift's saved fields (companies/{c}/shifts/{id}), checked
// on the client right before a shift is written. firestore.rules validShift()
// checks the same shape again, so a write that skips this is still refused -
// keep the two in sync by hand. These are SHAPE checks only: every scheduling
// rule (double-booked, short rest, overtime...) is a warning, never a block.

export const SHIFT_BREAK_MINUTES: readonly ShiftBreakMinutes[] = [0, 15, 30, 45, 60, 90, 120];
export const MINUTES_PER_DAY = 1440;
// A shift can't be longer than 24 h (end - start <= 1440).
export const MAX_SHIFT_MINUTES = 1440;

export const SHIFT_ERRORS = {
  employee: "Pick an employee.",
  site: "Pick a job site.",
  day: "Pick a date.",
  start: "Pick a start time.",
  end: "Pick an end time.",
  sameTime: "Start and end can't be the same time.",
  tooLong: "A shift can't be longer than 24 hours.",
  breakMin: "Pick a break length from the list.",
} as const;

const id = (message: string) => z.string().trim().min(1, message).max(200);

// YYYY-MM-DD that is a real calendar date.
const dayKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, SHIFT_ERRORS.day)
  .refine((v) => {
    const [y, m, d] = v.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }, SHIFT_ERRORS.day);

// The fields an admin edits (no ids/audit fields - the hook adds those).
export const shiftInputSchema = z
  .object({
    employeeId: id(SHIFT_ERRORS.employee),
    siteId: id(SHIFT_ERRORS.site),
    jobId: z.string().trim().min(1).max(200).nullable(),
    day: dayKey,
    start: z.number({ error: SHIFT_ERRORS.start }).int().min(0, SHIFT_ERRORS.start).max(MINUTES_PER_DAY - 1, SHIFT_ERRORS.start),
    end: z.number({ error: SHIFT_ERRORS.end }).int().min(1, SHIFT_ERRORS.end).max(2 * MINUTES_PER_DAY - 1, SHIFT_ERRORS.end),
    breakMin: z
      .number()
      .refine((v): v is ShiftBreakMinutes => (SHIFT_BREAK_MINUTES as readonly number[]).includes(v), SHIFT_ERRORS.breakMin),
    repeatGroupId: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .superRefine((s, ctx) => {
    if (s.end <= s.start) ctx.addIssue({ code: "custom", path: ["end"], message: SHIFT_ERRORS.sameTime });
    else if (s.end - s.start > MAX_SHIFT_MINUTES) ctx.addIssue({ code: "custom", path: ["end"], message: SHIFT_ERRORS.tooLong });
  });

export type ShiftInput = z.infer<typeof shiftInputSchema>;

// The modal picks end as a clock time (0..1439); "end before start = ends
// next day" (spec). Same time = invalid (caught by the schema above).
export function endMinutesFromClock(start: number, endClock: number): number {
  return endClock < start ? endClock + MINUTES_PER_DAY : endClock;
}
