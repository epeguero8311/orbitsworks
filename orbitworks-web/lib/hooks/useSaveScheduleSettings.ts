"use client";

import { useCallback } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/AuthContext";
import { gearPatch, type SchedulingValues } from "@/lib/schedulingSettings";
import { schedulingValuesError } from "@/lib/validators/schedulingSettings";

// Schedule "..." > Schedule settings: writes only what changed (dotted
// paths). Returns a message when a value is refused, null when saved.
// firestore.rules enforces who may write what.
export function useSaveScheduleSettings() {
  const { userData } = useAuth();
  const companyId = userData?.companyId ?? null;
  return useCallback(
    async (current: SchedulingValues, original: SchedulingValues, canEditShared: boolean): Promise<string | null> => {
      if (!companyId) throw new Error("No company loaded.");
      const invalid = schedulingValuesError(current, original);
      if (invalid) return invalid;
      const patch = gearPatch(current, original, canEditShared);
      if (Object.keys(patch).length > 0) await updateDoc(doc(db, "companies", companyId), patch);
      return null;
    },
    [companyId]
  );
}
