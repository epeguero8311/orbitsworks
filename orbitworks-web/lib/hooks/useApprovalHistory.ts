"use client";

import { useEffect, useState } from "react";
import { collection, getDocs, orderBy, query } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/AuthContext";
import type { StatusEdit } from "@/lib/types";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import { fetchShiftData } from "@/lib/shiftData";

// Approval trail (Emilio, Nov 29): one session's Pending <-> Approved
// history (newest first) - who approved it, who set it back to Pending, who
// approved it again. Loaded only when the (i) next to the Approved/Pending
// tag is opened; `version` (the current status) re-fetches after a change.
// Same pattern as useTipHistory (statusEdits: server-written, admin read).
export function useApprovalHistory(clockInEventId: string, open: boolean, version: string) {
  const { userData } = useAuth();
  const companyId = userData?.companyId;
  const requestKey = `${companyId}/${clockInEventId}/${version}`;
  const [result, setResult] = useState<{ key: string; edits: StatusEdit[]; error: string | null } | null>(null);
  // Restricted admins read it through the server (site-checked).
  const { serverReads } = useAdminAccess();

  useEffect(() => {
    if (!open || !companyId) return;
    let cancelled = false;
    const load = serverReads
      ? fetchShiftData({ purpose: "shifts", clockInEventIds: [clockInEventId], want: { statusEdits: true } }).then((r) => ({ docs: r.statusEdits }))
      : getDocs(
          query(
            collection(db, "companies", companyId, "timesheetApprovals", clockInEventId, "statusEdits"),
            orderBy("editedAt", "desc")
          )
        );
    load
      .then((snap) => {
        if (cancelled) return;
        setResult({
          key: requestKey,
          edits: snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StatusEdit, "id">) })),
          error: null,
        });
      })
      .catch((err) => {
        console.error("Failed to load approval history:", err);
        if (!cancelled) setResult({ key: requestKey, edits: [], error: "Couldn't load the approval history." });
      });
    return () => {
      cancelled = true;
    };
  }, [open, companyId, clockInEventId, requestKey, serverReads]);

  return {
    edits: result?.edits ?? [],
    loading: open && result?.key !== requestKey,
    error: result?.key === requestKey ? result.error : null,
  };
}
