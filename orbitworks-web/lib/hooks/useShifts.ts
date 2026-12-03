"use client";

import { useCallback, useEffect, useState } from "react";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/AuthContext";
import { shiftConverter } from "@/lib/firebase/converters";
import { shiftInputSchema, type ShiftInput } from "@/lib/validators/shift";
import type { Shift } from "@/lib/types";
import { BATCH_LIMIT, chunk } from "@/lib/scheduleWeek";
import { isDeletedShift } from "@/lib/scheduleStatus";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import { UNASSIGNED_SITE } from "@/lib/adminAccess";

// Hotfix 12/03 (site access, 1B/2B): an Admin limited to some sites may only
// read shifts AT their sites (firestore.rules adminSiteOk), so every read
// filters siteId in [their sites] (Firestore "in" takes up to 30 values ->
// one query per 30 sites). null = every site (no filter). A shift always has
// a site, so "unassigned" never matches one.
const IN_LIMIT = 30;
const NO_SHIFTS: Shift[] = [];
function siteChunksOf(sites: "all" | string[], limited: boolean): string[][] | null {
  if (!limited || sites === "all") return null;
  return chunk([...new Set(sites.filter((s) => s !== UNASSIGNED_SITE))].sort(), IN_LIMIT);
}

// Scheduling V1: the ONE listener on companies/{c}/shifts for a day range
// (inclusive YYYY-MM-DD, company time zone), plus the writes. Writes go
// straight to Firestore; firestore.rules (validShift + hasPerm('sch')) is
// what really enforces who may write and the shape.
export type ShiftPatch = Pick<ShiftInput, "employeeId" | "siteId" | "jobId" | "start" | "end" | "breakMin">;

// A batched add that failed part-way: `written` shifts were saved before it.
export class ShiftBatchError extends Error {
  constructor(public written: number, original: unknown) {
    super(original instanceof Error ? original.message : "Write failed.");
    this.name = "ShiftBatchError";
  }
}

function newGroupId(): string {
  return doc(collection(db, "_")).id;
}

export function useShifts(range: { from: string; to: string } | null) {
  const { userData, currentUser } = useAuth();
  const companyId = userData?.companyId ?? null;
  const { serverReads, access } = useAdminAccess();
  // Stable key for the effect below ("" = limited to no site at all).
  const siteKey = (() => {
    const chunks = siteChunksOf(access.sites, serverReads);
    return chunks === null ? null : chunks.map((c) => c.join(",")).join("|");
  })();
  // `shifts` = live shifts only (everything that counts); `deletedShifts` =
  // soft-deleted ones, for display on the grid only.
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [deletedShifts, setDeletedShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const from = range?.from ?? null;
  const to = range?.to ?? null;

  useEffect(() => {
    if (!companyId || !from || !to) return;
    const base = collection(db, "companies", companyId, "shifts").withConverter(shiftConverter);
    const chunks: (string[] | null)[] = siteKey === null ? [null] : siteKey === "" ? [] : siteKey.split("|").map((c) => c.split(","));
    if (chunks.length === 0) return; // limited to no site: nothing to read (see noSites below)
    // One listener per site chunk (one for every-site admins), merged.
    const parts = new Map<number, Shift[]>();
    const publish = () => {
      if (parts.size < chunks.length) return; // wait for every chunk's first snapshot
      const all = [...parts.values()].flat();
      setShifts(all.filter((s) => !isDeletedShift(s)));
      setDeletedShifts(all.filter(isDeletedShift));
      setLoading(false);
    };
    const unsubs = chunks.map((sites, i) =>
      onSnapshot(
        sites === null
          ? query(base, where("day", ">=", from), where("day", "<=", to))
          : query(base, where("siteId", "in", sites), where("day", ">=", from), where("day", "<=", to)),
        (snap) => {
          parts.set(i, snap.docs.map((d) => d.data()));
          publish();
        },
        (err) => {
          console.error("Shifts listener error:", err);
          setLoading(false);
        }
      )
    );
    return () => unsubs.forEach((u) => u());
  }, [companyId, from, to, siteKey]);

  // Extra where() for the one-off reads below: none, or one query per chunk.
  const siteFilters = useCallback((): (string[] | null)[] => {
    if (siteKey === null) return [null];
    if (siteKey === "") return [];
    return siteKey.split("|").map((c) => c.split(","));
  }, [siteKey]);

  const col = useCallback(() => {
    if (!companyId) throw new Error("No company.");
    return collection(db, "companies", companyId, "shifts");
  }, [companyId]);

  const uid = useCallback(() => {
    if (!currentUser) throw new Error("Not signed in.");
    return currentUser.uid;
  }, [currentUser]);

  // One-off read of one employee's shifts in a day range (warnings look
  // past the shown week). Step 6: indexed range query (shifts employeeId +
  // day) - the same shape the server's punch -> shift match uses
  // (functions/src/shiftJobMatch.ts employeeShiftsQuery).
  const loadEmployeeShifts = useCallback(
    async (employeeId: string, fromDay: string, toDay: string): Promise<Shift[]> => {
      const snaps = await Promise.all(
        siteFilters().map((sites) =>
          getDocs(
            sites === null
              ? query(col().withConverter(shiftConverter), where("employeeId", "==", employeeId), where("day", ">=", fromDay), where("day", "<=", toDay))
              : query(
                  col().withConverter(shiftConverter),
                  where("employeeId", "==", employeeId),
                  where("siteId", "in", sites),
                  where("day", ">=", fromDay),
                  where("day", "<=", toDay)
                )
          )
        )
      );
      return snaps.flatMap((snap) => snap.docs.map((d) => d.data())).filter((s) => !isDeletedShift(s));
    },
    [col, siteFilters]
  );

  const loadRepeatGroup = useCallback(
    async (repeatGroupId: string): Promise<Shift[]> => {
      // Site-limited: only the group's shifts at their sites ("This and
      // following" never touches another site's shift).
      const snaps = await Promise.all(
        siteFilters().map((sites) =>
          getDocs(
            sites === null
              ? query(col().withConverter(shiftConverter), where("repeatGroupId", "==", repeatGroupId))
              : query(col().withConverter(shiftConverter), where("repeatGroupId", "==", repeatGroupId), where("siteId", "in", sites))
          )
        )
      );
      return snaps.flatMap((snap) => snap.docs.map((d) => d.data())).filter((s) => !isDeletedShift(s));
    },
    [col, siteFilters]
  );

  // The one add path: every input parsed by shiftInputSchema, same doc
  // shape. Written in batches of 500 (Firestore's limit), one after another;
  // if one fails, the error says how many were already written.
  const addShiftInputs = useCallback(
    async (inputs: ShiftInput[]) => {
      if (inputs.length === 0) return;
      const me = uid();
      let written = 0;
      for (const part of chunk(inputs, BATCH_LIMIT)) {
        const batch = writeBatch(db);
        for (const raw of part) {
          const input = shiftInputSchema.parse(raw);
          batch.set(doc(col()), {
            ...input,
            repeatGroupId: input.repeatGroupId ?? null,
            companyId: companyId!,
            createdBy: me,
            updatedBy: me,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        try {
          await batch.commit();
        } catch (err) {
          throw new ShiftBatchError(written, err);
        }
        written += part.length;
      }
    },
    [col, companyId, uid]
  );

  // Add one shift per day (a repeat = several days, one shared
  // repeatGroupId).
  const addShifts = useCallback(
    async (base: Omit<ShiftInput, "day" | "repeatGroupId">, days: string[]) => {
      if (days.length === 0) return;
      const repeatGroupId = days.length > 1 ? newGroupId() : null;
      await addShiftInputs(days.map((day) => ({ ...base, day, repeatGroupId })));
    },
    [addShiftInputs]
  );

  // Just this shift (date may change).
  const updateShift = useCallback(
    async (shift: Shift, input: ShiftInput) => {
      const parsed = shiftInputSchema.parse({ ...input, repeatGroupId: shift.repeatGroupId ?? null });
      const batch = writeBatch(db);
      batch.update(doc(col(), shift.id), { ...parsed, updatedBy: uid(), updatedAt: serverTimestamp() });
      await batch.commit();
    },
    [col, uid]
  );

  // This and following: same patch on every shift, each keeps its own day.
  const updateShifts = useCallback(
    async (targets: Shift[], patch: ShiftPatch) => {
      const me = uid();
      const batch = writeBatch(db);
      for (const s of targets) {
        const parsed = shiftInputSchema.parse({ ...patch, day: s.day, repeatGroupId: s.repeatGroupId ?? null });
        batch.update(doc(col(), s.id), { ...parsed, updatedBy: me, updatedAt: serverTimestamp() });
      }
      await batch.commit();
    },
    [col, uid]
  );

  // Soft delete: the doc stays, marked with who + when (firestore.rules
  // allow no hard delete). Batches of 500 like the adds.
  const deleteShifts = useCallback(
    async (ids: string[]) => {
      const me = uid();
      const name = (userData?.name || currentUser?.email || "").slice(0, 200);
      for (const part of chunk(ids, BATCH_LIMIT)) {
        const batch = writeBatch(db);
        for (const id of part) {
          batch.update(doc(col(), id), {
            deletedAt: serverTimestamp(),
            deletedBy: me,
            deletedByName: name,
            updatedBy: me,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    },
    [col, uid, userData?.name, currentUser?.email]
  );

  // An admin limited to no site at all reads nothing.
  const noSites = siteKey === "";
  return {
    shifts: noSites ? NO_SHIFTS : shifts,
    deletedShifts: noSites ? NO_SHIFTS : deletedShifts,
    loading: noSites ? false : loading,
    addShifts, addShiftInputs, updateShift, updateShifts, deleteShifts, loadEmployeeShifts, loadRepeatGroup };
}

export type ShiftsApi = ReturnType<typeof useShifts>;
