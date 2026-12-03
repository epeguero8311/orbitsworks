"use client";

import { useCallback, useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import type { ShiftLike } from "@/lib/scheduling";

// Hotfix 12/03 (site access, 1B): an Admin limited to some sites only reads
// their sites' shifts, but row hours, overtime and the shift modal warnings
// still count every site (like Approve Hours' day totals). getScheduleBusy
// returns the OTHER sites' shifts as times only (no site / job / id). They
// are never drawn on the grid, never in Issues, Copy or PDF.
// Every-site admins: always empty, no call.
export const OTHER_SITE = "__other_site__";
export const OTHER_SITE_NAME = "another job site";

type BusyRow = { employeeId: string; day: string; start: number; end: number; breakMin: number };
const REFRESH_MS = 60_000;

function toShiftLike(rows: BusyRow[]): ShiftLike[] {
  return rows.map((r) => ({ employeeId: r.employeeId, siteId: OTHER_SITE, day: r.day, start: r.start, end: r.end, breakMin: r.breakMin }));
}

async function fetchBusy(fromDay: string, toDay: string, employeeId?: string): Promise<ShiftLike[]> {
  const call = httpsCallable<{ fromDay: string; toDay: string; employeeId?: string }, { busy: BusyRow[] }>(functions, "getScheduleBusy");
  const res = await call(employeeId ? { fromDay, toDay, employeeId } : { fromDay, toDay });
  return toShiftLike(res.data.busy ?? []);
}

export function useScheduleBusy(range: { from: string; to: string } | null) {
  const { serverReads } = useAdminAccess();
  const [state, setState] = useState<{ key: string; busy: ShiftLike[] }>({ key: "", busy: [] });
  const from = range?.from ?? null;
  const to = range?.to ?? null;
  const key = serverReads && from && to ? `${from}|${to}` : "";

  useEffect(() => {
    if (!key) return;
    const [f, t] = key.split("|");
    let alive = true;
    const load = () =>
      fetchBusy(f, t)
        .then((busy) => alive && setState({ key, busy }))
        .catch((err) => console.error("Couldn't load other sites' hours:", err));
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [key]);

  // One employee over a wider range (the shift modal's warnings).
  const loadEmployeeBusy = useCallback(
    async (employeeId: string, fromDay: string, toDay: string): Promise<ShiftLike[]> =>
      serverReads ? fetchBusy(fromDay, toDay, employeeId) : [],
    [serverReads]
  );

  return { busy: key && state.key === key ? state.busy : [], loadEmployeeBusy };
}
