"use client";

import ManualClockForm from "@/components/dashboard/time/ManualClockForm";
import ClockEventLookup from "@/components/dashboard/time/ClockEventLookup";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";

export default function TimeTrackingPage() {
  // Hotfix 12/03 (7B): manual clock in / out / break = Approve hours (adminClockAction).
  const canApprove = useAdminAccess().can("approveHours");
  return (
    <div>
      <h1 className="text-xl font-semibold text-gray-950">Time Tracking</h1>
      <p className="mt-1 text-sm text-gray-600">
        View clock events, and manually clock an employee in, out, or on a
        break when the normal selfie or app flow isn't available.
      </p>

      {canApprove && <ManualClockForm />}
      <ClockEventLookup />
    </div>
  );
}
