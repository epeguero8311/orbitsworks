"use client";

import { useMemo } from "react";
import { useEmployees } from "@/lib/hooks/useEmployees";
import { useSites } from "@/lib/hooks/useSites";
import { useJobs } from "@/lib/hooks/useJobs";
import { useCompanySettings } from "@/lib/hooks/useCompanySettings";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import { businessHoursMinutes, FALLBACK_TIMES } from "@/lib/scheduleWeek";
import { ScheduleView } from "@/components/dashboard/schedule/ScheduleView";

// Scheduling V1: every admin/owner can view (decision 2); only Scheduling
// can add/edit (the rules enforce it too). Site-limited admins: their sites
// only (hotfix 12/03, replaces decision 6).
export default function SchedulePage() {
  const { employees } = useEmployees();
  const { sites } = useSites();
  const { jobs } = useJobs();
  const { settings, loading } = useCompanySettings();
  const access = useAdminAccess();
  // Hotfix 12/03 (1B/2B): a site-limited admin's Schedule = their sites only
  // (filter, Add shift picker, PDF). Every-site admins: unchanged.
  const { canSite } = access;
  const mySites = useMemo(() => sites.filter((s) => canSite(s.id)), [sites, canSite]);

  if (loading) return <p className="text-sm text-gray-600">Loading...</p>;
  return (
    <ScheduleView
      employees={employees}
      sites={mySites}
      jobs={jobs}
      settings={{
        companyName: settings.name,
        timeZone: settings.timeZone,
        weekStartsOn: settings.overtimeWeekStartsOn,
        weeklyOvertimeHours: settings.weeklyOvertimeThreshold,
        // Step 3 answer 5: business hours if the company set them, else 9-5.
        fallbackTimes: (settings.businessHoursSet && businessHoursMinutes(settings.businessHours)) || FALLBACK_TIMES,
        // Step 5: Late after = the existing grace period; Automatic Break =
        // Export Settings (pending sessions, same as Approve Hours).
        graceMin: settings.attendanceRules.gracePeriodMinutes,
        // Step 7: No clock-in after, Day view opens at, Min rest, Max day.
        ...settings.schedulingSettings,
        autoBreak: {
          minutes: settings.exportSettings.automaticBreakMinutes,
          minShiftHours: settings.exportSettings.minimumShiftHours,
        },
      }}
      canEdit={access.can("scheduling")}
      canEditShared={access.can("settings")}
      siteVisible={access.canSite}
    />
  );
}
