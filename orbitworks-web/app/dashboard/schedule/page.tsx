"use client";

import { useEmployees } from "@/lib/hooks/useEmployees";
import { useSites } from "@/lib/hooks/useSites";
import { useJobs } from "@/lib/hooks/useJobs";
import { useCompanySettings } from "@/lib/hooks/useCompanySettings";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import { ScheduleTempView } from "@/components/dashboard/schedule/ScheduleTempView";

// Scheduling V1: every admin/owner can view (decision 2); only Scheduling
// can add/edit (the rules enforce it too).
export default function SchedulePage() {
  const { employees } = useEmployees();
  const { sites } = useSites();
  const { jobs } = useJobs();
  const { settings, loading } = useCompanySettings();
  const access = useAdminAccess();

  if (loading) return <p className="text-sm text-gray-600">Loading...</p>;
  return (
    <ScheduleTempView
      employees={employees}
      sites={sites}
      jobs={jobs}
      settings={{
        timeZone: settings.timeZone,
        weekStartsOn: settings.overtimeWeekStartsOn,
        weeklyOvertimeHours: settings.weeklyOvertimeThreshold,
      }}
      canEdit={access.can("scheduling")}
    />
  );
}
