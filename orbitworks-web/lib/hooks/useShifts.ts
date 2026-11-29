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

// Scheduling V1: the ONE listener on companies/{c}/shifts for a day range
// (inclusive YYYY-MM-DD, company time zone), plus the writes. Writes go
// straight to Firestore; firestore.rules (validShift + hasPerm('sch')) is
// what really enforces who may write and the shape.
export type ShiftPatch = Pick<ShiftInput, "employeeId" | "siteId" | "jobId" | "start" | "end" | "breakMin">;

function newGroupId(): string {
  return doc(collection(db, "_")).id;
}

export function useShifts(range: { from: string; to: string } | null) {
  const { userData, currentUser } = useAuth();
  const companyId = userData?.companyId ?? null;
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const from = range?.from ?? null;
  const to = range?.to ?? null;

  useEffect(() => {
    if (!companyId || !from || !to) return;
    const q = query(
      collection(db, "companies", companyId, "shifts").withConverter(shiftConverter),
      where("day", ">=", from),
      where("day", "<=", to)
    );
    return onSnapshot(
      q,
      (snap) => {
        setShifts(snap.docs.map((d) => d.data()));
        setLoading(false);
      },
      (err) => {
        console.error("Shifts listener error:", err);
        setLoading(false);
      }
    );
  }, [companyId, from, to]);

  const col = useCallback(() => {
    if (!companyId) throw new Error("No company.");
    return collection(db, "companies", companyId, "shifts");
  }, [companyId]);

  const uid = useCallback(() => {
    if (!currentUser) throw new Error("Not signed in.");
    return currentUser.uid;
  }, [currentUser]);

  // One-off read of one employee's shifts in a day range (warnings look
  // past the shown week). Equality on employeeId only, day filtered here -
  // no composite index needed.
  const loadEmployeeShifts = useCallback(
    async (employeeId: string, fromDay: string, toDay: string): Promise<Shift[]> => {
      const snap = await getDocs(query(col().withConverter(shiftConverter), where("employeeId", "==", employeeId)));
      return snap.docs.map((d) => d.data()).filter((s) => s.day >= fromDay && s.day <= toDay);
    },
    [col]
  );

  const loadRepeatGroup = useCallback(
    async (repeatGroupId: string): Promise<Shift[]> => {
      const snap = await getDocs(query(col().withConverter(shiftConverter), where("repeatGroupId", "==", repeatGroupId)));
      return snap.docs.map((d) => d.data());
    },
    [col]
  );

  // Add one shift per day (a repeat = several days, one batch, one shared
  // repeatGroupId).
  const addShifts = useCallback(
    async (base: Omit<ShiftInput, "day" | "repeatGroupId">, days: string[]) => {
      if (days.length === 0) return;
      const me = uid();
      const repeatGroupId = days.length > 1 ? newGroupId() : null;
      const batch = writeBatch(db);
      for (const day of days) {
        const input = shiftInputSchema.parse({ ...base, day, repeatGroupId });
        batch.set(doc(col()), {
          ...input,
          repeatGroupId,
          companyId: companyId!,
          createdBy: me,
          updatedBy: me,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    },
    [col, companyId, uid]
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

  const deleteShifts = useCallback(
    async (ids: string[]) => {
      const batch = writeBatch(db);
      for (const id of ids) batch.delete(doc(col(), id));
      await batch.commit();
    },
    [col]
  );

  return { shifts, loading, addShifts, updateShift, updateShifts, deleteShifts, loadEmployeeShifts, loadRepeatGroup };
}

export type ShiftsApi = ReturnType<typeof useShifts>;
