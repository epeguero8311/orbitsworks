import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import { z } from "zod";
import { db } from "./shared";
import { canAccessSite, hasAllSites } from "./adminAccessModel";
import { loadAdminCaller } from "./adminAccess";
import { isDeletedShift } from "./shiftJobMatch";

// Hotfix 12/03 (site access, 1B): an Admin limited to some sites reads only
// THEIR sites' shifts (firestore.rules adminSiteOk). Their Schedule still
// counts every site in row hours, overtime and the shift modal warnings
// (like Approve Hours' day totals, rule 2), so this returns the OTHER sites'
// live shifts reduced to employee + day + times + planned break: no id,
// site, job, repeat group or author. Every-site admins get nothing (they
// read the shifts directly).
export type BusyShift = { employeeId: string; day: string; start: number; end: number; breakMin: number };

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 70;
const DAY_MS = 24 * 60 * 60 * 1000;

const schema = z.object({
  fromDay: z.string().regex(DATE_KEY),
  toDay: z.string().regex(DATE_KEY),
  employeeId: z.string().min(1).max(200).optional(),
});

export function busyFrom(
  docs: Array<Record<string, unknown>>,
  siteOk: (siteId: string | null) => boolean
): BusyShift[] {
  const out: BusyShift[] = [];
  for (const d of docs) {
    if (isDeletedShift(d)) continue;
    const siteId = typeof d.siteId === "string" ? d.siteId : null;
    if (siteOk(siteId)) continue; // their own sites come from their direct read
    if (typeof d.employeeId !== "string" || typeof d.day !== "string") continue;
    if (typeof d.start !== "number" || typeof d.end !== "number") continue;
    out.push({
      employeeId: d.employeeId,
      day: d.day,
      start: d.start,
      end: d.end,
      breakMin: typeof d.breakMin === "number" ? d.breakMin : 0,
    });
  }
  return out;
}

export const getScheduleBusy = onCall(async (request): Promise<{ busy: BusyShift[] }> => {
  const caller = await loadAdminCaller(request);
  const parsed = schema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid request.");
  const { fromDay, toDay, employeeId } = parsed.data;
  const span = (Date.parse(toDay + "T00:00:00Z") - Date.parse(fromDay + "T00:00:00Z")) / DAY_MS;
  if (!(span >= 0) || span > MAX_DAYS) throw new HttpsError("invalid-argument", "Pick a shorter date range.");
  if (hasAllSites(caller.access)) return { busy: [] };

  let q: FirebaseFirestore.Query = db.collection("companies").doc(caller.companyId).collection("shifts");
  if (employeeId) q = q.where("employeeId", "==", employeeId);
  q = q.where("day", ">=", fromDay).where("day", "<=", toDay);
  const snap = await q.get();
  return { busy: busyFrom(snap.docs.map((d) => d.data()), (siteId) => canAccessSite(caller.access, siteId)) };
});
