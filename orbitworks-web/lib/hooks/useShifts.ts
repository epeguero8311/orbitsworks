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
  // `shifts` = live shifts only (everything that counts); `deletedShifts` =
  // soft-deleted ones, for display on the grid only.
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [deletedShifts, setDeletedShifts] = useState<Shift[]>([]);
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
        const all = snap.docs.map((d) => d.data());
        setShifts(all.filter((s) => !isDeletedShift(s)));
        setDeletedShifts(all.filter(isDeletedShift));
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
  // past the shown week). Step 6: indexed range query (shifts employeeId +
  // day) - the same shape the server's punch -> shift match uses
  // (functions/src/shiftJobMatch.ts employeeShiftsQuery).
  const loadEmployeeShifts = useCallback(
    async (employeeId: string, fromDay: string, toDay: string): Promise<Shift[]> => {
      const snap = await getDocs(
        query(
          col().withConverter(shiftConverter),
          where("employeeId", "==", employeeId),
          where("day", ">=", fromDay),
          where("day", "<=", toDay)
        )
      );
      return snap.docs.map((d) => d.data()).filter((s) => !isDeletedShift(s));
    },
    [col]
  );

  const loadRepeatGroup = useCallback(
    async (repeatGroupId: string): Promise<Shift[]> => {
      const snap = await getDocs(query(col().withConverter(shiftConverter), where("repeatGroupId", "==", repeatGroupId)));
      return snap.docs.map((d) => d.data()).filter((s) => !isDeletedShift(s));
    },
    [col]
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

  return { shifts, deletedShifts, loading, addShifts, addShiftInputs, updateShift, updateShifts, deleteShifts, loadEmployeeShifts, loadRepeatGroup };
}

export type ShiftsApi = ReturnType<typeof useShifts>;
