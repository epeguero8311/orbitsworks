"use client";

import { useEffect, useRef, useState } from "react";
import { collection, onSnapshot, query, Timestamp, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/AuthContext";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import { fetchShiftData, SERVER_REFRESH_MS, pollWhileVisible } from "@/lib/shiftData";
import type { ScheduleApproval, ScheduleClockEvent } from "@/lib/scheduleStatus";

// Scheduling V1 Step 5: the clock events + timesheet approvals behind the
// Schedule's status colors and worked hours, for one range.
// - Full admins: one live listener per collection (clockEvents by raw
//   `timestamp`, timesheetApprovals by `date`) - same queries as
//   useTimesheetApprovals.
// - Site-limited admins (serverReads): the getShiftData server path, purpose
//   "schedule" (Step 6): their sites' sessions + the other-site sessions
//   whose clock-in matched a shift at their sites (minimal fields: employee,
//   type, time, site - enough for the status colors), refreshed every 30 s.
export type ScheduleClockRange = {
  startMs: number;
  endMs: number;
  startDate: string; // approvals `date` range (YYYY-MM-DD)
  endDate: string;
};

export function useScheduleClockData(range: ScheduleClockRange) {
  const { userData } = useAuth();
  const companyId = userData?.companyId ?? null;
  const { serverReads } = useAdminAccess();
  const [events, setEvents] = useState<ScheduleClockEvent[]>([]);
  const [approvals, setApprovals] = useState<Map<string, ScheduleApproval>>(new Map());
  const [loadedKey, setLoadedKey] = useState("");
  const [error, setError] = useState("");
  const requestSeq = useRef(0);
  const { startMs, endMs, startDate, endDate } = range;
  const key = `${companyId ?? ""}|${startMs}|${endMs}|${serverReads ? "s" : "l"}`;

  useEffect(() => {
    if (!companyId) return;
    if (serverReads) {
      let cancelled = false;
      const load = () => {
        const seq = ++requestSeq.current;
        const isLatest = () => !cancelled && seq === requestSeq.current;
        fetchShiftData({ purpose: "schedule", startMs, endMs, startDate, endDate, want: { clockEvents: true, approvals: true } })
          .then((res) => {
            if (!isLatest()) return;
            const own = res.clockEvents.map((d) => ({ id: d.id, ...(d.data() as Omit<ScheduleClockEvent, "id">) }));
            const otherSite: ScheduleClockEvent[] = res.scheduleSessions.map((e) => ({
              id: e.id,
              employeeId: e.employeeId,
              type: e.type as ScheduleClockEvent["type"],
              siteId: e.siteId,
              siteName: "",
              timestamp: Timestamp.fromMillis(e.ms),
              ...(typeof e.source === "string" ? { source: e.source as ScheduleClockEvent["source"] } : {}),
              systemOut: e.systemOut === true,
            }));
            setEvents([...own, ...otherSite]);
            setApprovals(new Map(res.approvals.map((d) => [d.id, d.data() as ScheduleApproval])));
            setError("");
            setLoadedKey(key);
          })
          .catch((err) => {
            console.error("Schedule clock data server load error:", err);
            if (!isLatest()) return;
            setError("Couldn't load clock-ins.");
            setLoadedKey(key);
          });
      };
      const stopPolling = pollWhileVisible(load, SERVER_REFRESH_MS);
      return () => {
        cancelled = true;
        stopPolling();
      };
    }

    const unsubEvents = onSnapshot(
      query(
        collection(db, "companies", companyId, "clockEvents"),
        where("timestamp", ">=", Timestamp.fromMillis(startMs)),
        where("timestamp", "<=", Timestamp.fromMillis(endMs))
      ),
      (snap) => {
        setEvents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ScheduleClockEvent, "id">) })));
        setError("");
        setLoadedKey(key);
      },
      (err) => {
        console.error("Schedule clock events listener error:", err);
        setError("Couldn't load clock-ins.");
        setLoadedKey(key);
      }
    );
    const unsubApprovals = onSnapshot(
      query(
        collection(db, "companies", companyId, "timesheetApprovals"),
        where("date", ">=", startDate),
        where("date", "<=", endDate)
      ),
      (snap) => setApprovals(new Map(snap.docs.map((d) => [d.id, d.data() as ScheduleApproval]))),
      (err) => console.error("Schedule approvals listener error:", err)
    );
    return () => {
      unsubEvents();
      unsubApprovals();
    };
  }, [companyId, serverReads, startMs, endMs, startDate, endDate, key]);

  return { events, approvals, loading: loadedKey !== key, error, limited: serverReads };
}
