"use client";

import type { Dispatch, SetStateAction } from "react";
import type { AttendanceRules } from "@/lib/hooks/useCompanySettings";
import type { SchedulingSettings, SchedulingValues } from "@/lib/schedulingSettings";
import { SchedulingFields } from "@/components/dashboard/settings/SchedulingFields";

// Settings > Scheduling. Late after and Overtime after are the same state as
// General > Grace period and Export Settings > Weekly overtime after.
export function SchedulingCard({
  schedulingSettings,
  setSchedulingSettings,
  attendanceRules,
  setAttendanceRules,
  otThreshold,
  setOtThreshold,
}: {
  schedulingSettings: SchedulingSettings;
  setSchedulingSettings: Dispatch<SetStateAction<SchedulingSettings>>;
  attendanceRules: AttendanceRules;
  setAttendanceRules: Dispatch<SetStateAction<AttendanceRules>>;
  otThreshold: string;
  setOtThreshold: (value: string) => void;
}) {
  const values: SchedulingValues = {
    ...schedulingSettings,
    lateAfterMin: attendanceRules.gracePeriodMinutes,
    overtimeAfterHours: otThreshold ? parseFloat(otThreshold) : 40,
  };

  function change({ lateAfterMin, overtimeAfterHours, ...rest }: Partial<SchedulingValues>) {
    if (lateAfterMin !== undefined) setAttendanceRules((prev) => ({ ...prev, gracePeriodMinutes: lateAfterMin }));
    if (overtimeAfterHours !== undefined) setOtThreshold(String(overtimeAfterHours));
    if (Object.keys(rest).length > 0) setSchedulingSettings((prev) => ({ ...prev, ...rest }));
  }

  return <SchedulingFields values={values} onChange={change} cards />;
}
