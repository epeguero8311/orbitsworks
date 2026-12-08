import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import * as admin from "firebase-admin";
import { z } from "zod";
import { db } from "./shared";
import { canAccessSite, hasAllSites, UNASSIGNED_SITE, type AdminAccess } from "./adminAccessModel";
import { loadAdminCaller, requirePermission } from "./adminAccess";
import { deriveStatus, getAccumulatedWorkedMs, type MinimalClockEvent } from "./clockStatus";
import { computeOvertime, overtimeDayKey, overtimeWeekKey, type OvertimeShiftInput } from "./overtime";
import { companyOvertimeSettings, shiftsFromClockEvents } from "./overtimeShifts";
import { applyAutoBreak } from "./autoBreak";
import { isDeletedShift } from "./shiftJobMatch";

// Admin Permissions (Task 4, D2-D4, D13): the server read path for admins
// the rules block from reading shift data directly (an Admin limited to some
// sites). The website's hooks turn the result back into the same shapes a
// Firestore query gives them, so each page keeps ONE hook (D2 requirement).
//
// purpose:
//  - "shifts":    only shifts on the caller's sites (rule 1: by the SHIFT's
//                 site = its clock-in's / approval's site), plus each visible
//                 shift's OT and its employee-day's FULL worked + OT totals,
//                 computed here from every site (rule 2 / D3) - plain
//                 numbers, no other sites' shift details.
//  - "export":    needs Export payroll; since Task 8 (Reports job site
//                 picker, replaces rule 3 / D4) the SAME site limit as
//                 "shifts" (Time History Excel). Never every site for a
//                 restricted admin.
//  - "analytics": everything (rule 5) - needs Analytics.
//  - "overview":  last ~8 days only (rule 5 / D13). Task 9 (A1): an Admin
//                 limited to some sites gets full records of THEIR sites
//                 only, plus `overview` - what Overview shows for every
//                 site as plain values (clocked-in list, attendance counts,
//                 site exits reduced to name / site / time) - never another
//                 site's raw clock events or site exits.
//  - "schedule":  Scheduling V1 Step 6 - the Schedule page (useScheduleClockData
//                 only). Same as "shifts", plus `scheduleSessions`: the
//                 events of other-site sessions whose clock-in matched a
//                 shift AT the caller's sites (clock-in shiftId), reduced to
//                 employeeId / type / effective time / siteId / shiftId - no
//                 photos, location, comments or notes. So a shift at their
//                 site worked from another site isn't shown as "No clock-in".
// siteIds (Task 8, "shifts" / "export" only): the Reports site picker's
// selection (job site ids + "unassigned"). It can only NARROW what the
// caller may see - a site outside their access never comes back, whatever
// is sent. Omitted = every site they can access.
// Timestamps travel as { __ts: millis } and are rebuilt on the client.

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const MAX_RANGE_MS = 400 * DAY_MS;
const PAIRING_BUFFER_MS = 2 * DAY_MS;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

const schema = z.object({
  purpose: z.enum(["shifts", "export", "analytics", "overview", "schedule"]),
  startMs: z.number().int().optional(),
  endMs: z.number().int().optional(),
  startDate: z.string().regex(DATE_KEY).optional(),
  endDate: z.string().regex(DATE_KEY).optional(),
  employeeId: z.string().trim().min(1).max(200).optional(),
  // By-shift lookups (Session review): these clock-ins' approvals, site
  // exits, notes and tip history.
  clockInEventIds: z.array(z.string().trim().min(1).max(200)).max(300).optional(),
  // Session review's override detail: these override records (by id).
  overrideEventIds: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  // Weekly-hours window start for the per-shift numbers (Approve Hours'
  // fetch start).
  weekFromMs: z.number().int().optional(),
  // Task 8: the Reports site picker's selection (site ids + "unassigned").
  // null = omitted (the callable SDK sends an undefined field as null).
  siteIds: z.array(z.string().trim().min(1).max(200)).max(1000).nullish(),
  want: z
    .object({
      clockEvents: z.boolean().optional(),
      approvals: z.boolean().optional(),
      siteExits: z.boolean().optional(),
      shiftNotes: z.boolean().optional(),
      overrideEvents: z.boolean().optional(),
      tipEdits: z.boolean().optional(),
      // Approval trail (Nov 29): one visible shift's status history.
      statusEdits: z.boolean().optional(),
      overtime: z.boolean().optional(),
    })
    .default({}),
});

type Doc = { id: string; [k: string]: unknown };

// Firestore values -> JSON (Timestamps as { __ts }), recursively.
function serialize(value: unknown): unknown {
  if (value instanceof admin.firestore.Timestamp) return { __ts: value.toMillis() };
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = serialize(v);
    return out;
  }
  return value;
}
const docOut = (d: FirebaseFirestore.DocumentSnapshot): Doc => ({ id: d.id, ...(serialize(d.data() ?? {}) as Record<string, unknown>) });

function effectiveMs(data: FirebaseFirestore.DocumentData): number {
  const ts = (data.adjustedTimestamp ?? data.timestamp) as admin.firestore.Timestamp | undefined;
  return ts ? ts.toMillis() : 0;
}

// "schedule" purpose: the hidden (other-site) sessions whose clock-in's
// shiftId is a shift at one of the caller's sites -> minimal event rows.
// source + systemOut (early/late statuses): systemOut = an auto clock-out,
// deactivation or stale-session close (never "Left late"). The note itself
// is never sent; same list as shiftAlerts.ts / lib/systemClockOut.ts.
type ScheduleSessionEvent = {
  id: string;
  employeeId: string;
  type: string;
  ms: number;
  siteId: string | null;
  shiftId: string | null;
  source: string | null;
  systemOut: boolean;
};
const SYSTEM_OUT_SOURCES = new Set(["autoClockOut", "employeeDeactivated"]);
const STALE_CLOSE_NOTE = "Auto-closed stale session";
function isSystemOut(data: FirebaseFirestore.DocumentData): boolean {
  if (data.type !== "out") return false;
  if (typeof data.source === "string" && SYSTEM_OUT_SOURCES.has(data.source)) return true;
  return typeof data.note === "string" && data.note.startsWith(STALE_CLOSE_NOTE);
}
async function scheduleSessionsOf(
  companyId: string,
  docs: FirebaseFirestore.QueryDocumentSnapshot[],
  sessionOf: Map<string, string | null>,
  visible: FirebaseFirestore.QueryDocumentSnapshot[],
  startMs: number,
  endMs: number,
  siteOk: (siteId: string | null | undefined) => boolean
): Promise<ScheduleSessionEvent[]> {
  const visibleIds = new Set(visible.map((d) => d.id));
  const shiftOfClockIn = new Map<string, string>();
  for (const d of docs) {
    const data = d.data();
    if (data.type !== "in" || visibleIds.has(d.id)) continue;
    if (typeof data.shiftId === "string" && data.shiftId) shiftOfClockIn.set(d.id, data.shiftId);
  }
  if (shiftOfClockIn.size === 0) return [];
  const shiftsCol = db.collection("companies").doc(companyId).collection("shifts");
  const shiftIds = [...new Set(shiftOfClockIn.values())];
  const shiftSnaps = await getAllDocs(shiftIds.map((id) => shiftsCol.doc(id)));
  const okShifts = new Set(
    shiftSnaps.filter((snap) => snap.exists && !isDeletedShift(snap.data()) && siteOk((snap.data()?.siteId as string | null | undefined) ?? null)).map((snap) => snap.id)
  );
  const sessions = new Set([...shiftOfClockIn].filter(([, shiftId]) => okShifts.has(shiftId)).map(([inId]) => inId));
  if (sessions.size === 0) return [];
  return docs
    .filter((d) => {
      const clockInId = sessionOf.get(d.id) ?? null;
      if (!clockInId || !sessions.has(clockInId) || visibleIds.has(d.id)) return false;
      const ms = (d.data().timestamp as admin.firestore.Timestamp).toMillis();
      return ms >= startMs && ms <= endMs;
    })
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        employeeId: String(data.employeeId ?? ""),
        type: String(data.type ?? ""),
        ms: effectiveMs(data),
        siteId: typeof data.siteId === "string" && data.siteId ? data.siteId : null,
        shiftId: data.type === "in" && typeof data.shiftId === "string" ? data.shiftId : null,
        source: typeof data.source === "string" ? data.source : null,
        systemOut: isSystemOut(data),
      };
    });
}

async function getAllDocs(refs: FirebaseFirestore.DocumentReference[]): Promise<FirebaseFirestore.DocumentSnapshot[]> {
  const out: FirebaseFirestore.DocumentSnapshot[] = [];
  for (let i = 0; i < refs.length; i += 100) {
    if (refs.slice(i, i + 100).length) out.push(...(await db.getAll(...refs.slice(i, i + 100))));
  }
  return out;
}

// Firestore order of two Timestamps (full precision, not just millis).
function cmpTs(a: admin.firestore.Timestamp, b: admin.firestore.Timestamp): number {
  return a.seconds !== b.seconds ? a.seconds - b.seconds : a.nanoseconds - b.nanoseconds;
}

// Bug 12/02 (B): clock events this call already loaded, so overtimeForShifts
// only reads what's outside [from, to] instead of one query per employee.
type LoadedEvents = {
  from: admin.firestore.Timestamp;
  to: admin.firestore.Timestamp;
  employeeId?: string;
  docs: FirebaseFirestore.QueryDocumentSnapshot[];
};
type OvertimeCache = {
  events?: LoadedEvents;
  // Approval data by clock-in id (undefined = no approval doc).
  approvals?: Map<string, FirebaseFirestore.DocumentData | undefined>;
};

// Bug 12/02: at the default 256MiB, a restricted admin's dashboard (many
// parallel + 30 s polling calls sharing one instance) ran it out of memory
// ("FirebaseError: internal"). concurrency 20 = fewer calls share one 1GiB
// instance. Region stays the default, as before.
export const getShiftData = onCall({ memory: "1GiB", timeoutSeconds: 120, concurrency: 20 }, async (request) => {
  const caller = await loadAdminCaller(request);
  const parsed = schema.safeParse(request.data ?? {});
  if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid request.");
  const input = parsed.data;
  const want = input.want;

  if (input.purpose === "export") requirePermission(caller, "exportPayroll");
  if (input.purpose === "analytics") requirePermission(caller, "analytics");
  // Task 8: "shifts" and "export" are limited to the caller's sites (and
  // narrowed by siteIds); "analytics" / "overview" stay every site (rule 5,
  // D13 - TASK 9 reworks "overview").
  const siteLimited =
    input.purpose === "shifts" || input.purpose === "export" || input.purpose === "overview" || input.purpose === "schedule";
  const picked = siteLimited && input.purpose !== "overview" && input.siteIds ? new Set(input.siteIds) : null;
  // Task 9: Overview numbers for every site, as plain values.
  const overviewSummary = input.purpose === "overview" && !hasAllSites(caller.access);
  const overview: OverviewSummary = { active: [], attendance: [], exits: [] };
  const seesAll = !siteLimited || (hasAllSites(caller.access) && !picked);
  const siteOk = (siteId: string | null | undefined): boolean =>
    canAccessSite(caller.access as AdminAccess, siteId) && (!picked || picked.has(siteId ? siteId : UNASSIGNED_SITE));

  let startMs = input.startMs ?? 0;
  let endMs = input.endMs ?? 0;
  if (input.purpose === "overview") {
    // D13: Overview is unfiltered, but only ever the recent window it shows.
    const now = Date.now();
    startMs = Math.max(startMs, now - 8 * DAY_MS);
    endMs = Math.min(endMs || now + DAY_MS, now + DAY_MS);
    // A range entirely before the window = nothing to show (not an error).
    if (endMs < startMs) endMs = startMs;
  }
  const hasRange = input.startMs !== undefined && input.endMs !== undefined;
  if (hasRange && (endMs < startMs || endMs - startMs > MAX_RANGE_MS)) {
    throw new HttpsError("invalid-argument", "Pick a shorter date range.");
  }

  const companyRef = db.collection("companies").doc(caller.companyId);
  const eventsCol = companyRef.collection("clockEvents");
  const approvalsCol = companyRef.collection("timesheetApprovals");

  // ---- session site resolution (rule 1) ----
  const sessionSite = new Map<string, string | null>(); // clockInId -> site
  // Bug 12/02 (A): docs this call already read, so they aren't read twice.
  const loadedEvents = new Map<string, FirebaseFirestore.DocumentData>(); // eventId -> data
  const loadedApprovals = new Map<string, FirebaseFirestore.DocumentData | undefined>(); // clockInId -> data | none
  async function resolveSessionSites(clockInIds: string[]): Promise<void> {
    const missing = [...new Set(clockInIds)].filter((id) => !sessionSite.has(id));
    if (!missing.length) return;
    const approvals = await getAllDocs(missing.map((id) => approvalsCol.doc(id)));
    const noApproval: string[] = [];
    approvals.forEach((snap, i) => {
      loadedApprovals.set(missing[i], snap.exists ? snap.data() : undefined);
      if (snap.exists) sessionSite.set(missing[i], (snap.data()?.siteId as string | null | undefined) ?? null);
      else noApproval.push(missing[i]);
    });
    // The session's site falls back to its clock-in's - usually already loaded.
    const unloaded = noApproval.filter((id) => !loadedEvents.has(id));
    const ins = await getAllDocs(unloaded.map((id) => eventsCol.doc(id)));
    ins.forEach((snap, i) => {
      if (snap.exists) loadedEvents.set(unloaded[i], snap.data() ?? {});
    });
    for (const id of noApproval) {
      const data = loadedEvents.get(id);
      sessionSite.set(id, data ? ((data.siteId as string | null | undefined) ?? null) : null);
    }
  }
  const canSee = (clockInId: string | null | undefined, fallbackSiteId?: string | null): boolean => {
    if (seesAll) return true;
    if (clockInId && sessionSite.has(clockInId)) return siteOk(sessionSite.get(clockInId));
    if (clockInId) return false;
    return siteOk(fallbackSiteId ?? null);
  };

  const out: Record<string, unknown> = {};

  // ---- clock events in range, each tied to its session's clock-in ----
  let visibleClockIns: string[] = [];
  let loadedRange: LoadedEvents | undefined;
  if (want.clockEvents && hasRange) {
    const fromTs = admin.firestore.Timestamp.fromMillis(startMs - PAIRING_BUFFER_MS);
    const toTs = admin.firestore.Timestamp.fromMillis(endMs);
    let q: FirebaseFirestore.Query = eventsCol.where("timestamp", ">=", fromTs).where("timestamp", "<=", toTs);
    if (input.employeeId) q = eventsCol.where("employeeId", "==", input.employeeId).where("timestamp", ">=", fromTs).where("timestamp", "<=", toTs);
    const snap = await q.orderBy("timestamp", "asc").get();
    for (const d of snap.docs) loadedEvents.set(d.id, d.data());
    loadedRange = { from: fromTs, to: toTs, employeeId: input.employeeId, docs: snap.docs };
    const byEmployee = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
    for (const d of snap.docs) {
      const emp = String(d.data().employeeId ?? "");
      const list = byEmployee.get(emp) ?? [];
      list.push(d);
      byEmployee.set(emp, list);
    }
    const sessionOf = new Map<string, string | null>(); // eventId -> clockInId
    for (const list of byEmployee.values()) {
      list.sort((a, b) => effectiveMs(a.data()) - effectiveMs(b.data()));
      let open: string | null = null;
      for (const d of list) {
        const type = d.data().type;
        if (type === "in") open = d.id;
        sessionOf.set(d.id, open);
        if (type === "out") open = null;
      }
    }
    await resolveSessionSites([...new Set([...sessionOf.values()].filter((v): v is string => !!v))]);
    const inRange = snap.docs.filter((d) => {
      const ms = (d.data().timestamp as admin.firestore.Timestamp).toMillis();
      return ms >= startMs && ms <= endMs;
    });
    // Restricted: only events of a known session on one of their sites.
    const visible = inRange.filter((d) => {
      const clockInId = sessionOf.get(d.id) ?? null;
      return seesAll || (!!clockInId && canSee(clockInId));
    });
    out.clockEvents = visible.map(docOut);
    if (input.purpose === "schedule") {
      out.scheduleSessions = seesAll ? [] : await scheduleSessionsOf(caller.companyId, snap.docs, sessionOf, visible, startMs, endMs, siteOk);
    }
    if (overviewSummary) Object.assign(overview, await overviewFromEvents(caller.companyId, inRange, sessionOf));
    visibleClockIns = [...new Set(visible.map((d) => sessionOf.get(d.id)).filter((v): v is string => !!v))];
  }

  // ---- approvals (by date range, or by clock-in ids) ----
  if (want.approvals) {
    let docs: FirebaseFirestore.DocumentSnapshot[] = [];
    if (input.clockInEventIds) {
      docs = (await getAllDocs(input.clockInEventIds.map((id) => approvalsCol.doc(id)))).filter((d) => d.exists);
    } else if (input.startDate && input.endDate) {
      let q: FirebaseFirestore.Query = approvalsCol.where("date", ">=", input.startDate).where("date", "<=", input.endDate);
      if (input.employeeId) q = approvalsCol.where("employeeId", "==", input.employeeId).where("date", ">=", input.startDate).where("date", "<=", input.endDate);
      docs = (await q.get()).docs;
    }
    docs.forEach((d) => {
      sessionSite.set(d.id, (d.data()?.siteId as string | null | undefined) ?? null);
      loadedApprovals.set(d.id, d.data());
    });
    out.approvals = docs.filter((d) => canSee(d.id)).map(docOut);
  }

  // ---- site exits ----
  if (want.siteExits) {
    let docs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
    const col = companyRef.collection("siteExits");
    if (input.clockInEventIds) {
      for (let i = 0; i < input.clockInEventIds.length; i += 30) {
        docs.push(...(await col.where("clockInEventId", "in", input.clockInEventIds.slice(i, i + 30)).get()).docs);
      }
    } else if (hasRange) {
      docs = (await col.where("startMs", ">=", startMs).where("startMs", "<=", endMs).orderBy("startMs", "asc").get()).docs;
    }
    await resolveSessionSites(docs.map((d) => String(d.data().clockInEventId ?? "")).filter(Boolean));
    out.siteExits = docs.filter((d) => canSee(d.data().clockInEventId as string | undefined, d.data().siteId as string | null)).map(docOut);
    if (overviewSummary) overview.exits = docs.map(exitSummary);
  }

  // ---- shift notes (employee comments tie to a shift; site notes to a site) ----
  if (want.shiftNotes) {
    let docs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
    const col = companyRef.collection("shiftNotes");
    if (input.clockInEventIds) {
      for (let i = 0; i < input.clockInEventIds.length; i += 30) {
        docs.push(...(await col.where("clockEventId", "in", input.clockInEventIds.slice(i, i + 30)).get()).docs);
      }
    } else if (hasRange) {
      docs = (
        await col
          .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(startMs))
          .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(endMs))
          .orderBy("timestamp", "asc")
          .get()
      ).docs;
    }
    await resolveSessionSites(docs.map((d) => String(d.data().clockEventId ?? "")).filter(Boolean));
    out.shiftNotes = docs.filter((d) => canSee(d.data().clockEventId as string | undefined, d.data().siteId as string | null)).map(docOut);
  }

  // ---- override events (Session review's override detail) ----
  if (want.overrideEvents && input.overrideEventIds) {
    const docs = await getAllDocs(input.overrideEventIds.map((id) => companyRef.collection("overrideEvents").doc(id)));
    out.overrideEvents = docs.filter((d) => d.exists && canSee(null, (d.data()?.siteId as string | null | undefined) ?? null)).map(docOut);
  } else if (want.overrideEvents && input.clockInEventIds) {
    const approvals = await getAllDocs(input.clockInEventIds.map((id) => approvalsCol.doc(id)));
    const ids = new Set<string>();
    approvals.forEach((a) => {
      if (!a.exists || !canSee(a.id)) return;
      for (const f of (a.data()?.flags as Array<{ overrideEventId?: string }> | undefined) ?? []) if (f.overrideEventId) ids.add(f.overrideEventId);
    });
    const docs = await getAllDocs([...ids].map((id) => companyRef.collection("overrideEvents").doc(id)));
    out.overrideEvents = docs.filter((d) => d.exists).map(docOut);
  }

  // ---- tip history of one visible shift ----
  if (want.statusEdits && input.clockInEventIds?.length === 1) {
    const id = input.clockInEventIds[0];
    await resolveSessionSites([id]);
    out.statusEdits = canSee(id) ? (await approvalsCol.doc(id).collection("statusEdits").orderBy("editedAt", "desc").get()).docs.map(docOut) : [];
  }
  if (want.tipEdits && input.clockInEventIds?.length === 1) {
    const id = input.clockInEventIds[0];
    await resolveSessionSites([id]);
    out.tipEdits = canSee(id) ? (await approvalsCol.doc(id).collection("tipEdits").orderBy("editedAt", "desc").get()).docs.map(docOut) : [];
  }

  // ---- rule 2 / D3: OT + full day totals of the visible shifts ----
  if (want.overtime && !seesAll && visibleClockIns.length) {
    out.overtime = await overtimeForShifts(caller.companyId, visibleClockIns, input.weekFromMs, {
      events: loadedRange,
      approvals: loadedApprovals,
    });
  }

  if (overviewSummary) out.overview = overview;
  return out;
});

// ---- Task 9 (A1): Overview as plain values, every site ----
export type OverviewActive = {
  employeeId: string;
  employeeName: string;
  status: "working" | "break";
  siteId: string | null;
  siteName: string;
  // Effective time of the employee's latest event (what Overview sorts by).
  sinceMs: number;
  // Current shift's worked time (breaks excluded), same rule as the website.
  workedMinutes: number;
};
export type OverviewSummary = {
  active: OverviewActive[];
  // Company-time-zone day ("YYYY-MM-DD") -> distinct employees who clocked in.
  attendance: { dayKey: string; count: number }[];
  // Site exits, only what the Overview card shows.
  exits: Record<string, unknown>[];
};

const EXIT_FIELDS = ["employeeId", "employeeName", "siteName", "kind", "startMs", "endMs", "endReason", "onBreak", "offReason"];
function exitSummary(d: FirebaseFirestore.DocumentSnapshot): Record<string, unknown> {
  const data = d.data() ?? {};
  const out: Record<string, unknown> = { id: d.id };
  for (const k of EXIT_FIELDS) if (k in data) out[k] = data[k];
  return out;
}

async function overviewFromEvents(
  companyId: string,
  events: FirebaseFirestore.QueryDocumentSnapshot[],
  sessionOf: Map<string, string | null>
): Promise<Pick<OverviewSummary, "active" | "attendance">> {
  const companyData = (await db.collection("companies").doc(companyId).get()).data() ?? {};
  const timeZone = companyOvertimeSettings(companyData as Record<string, unknown>).timeZone;
  const byId = new Map(events.map((d) => [d.id, d]));
  const byEmployee = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
  const attendance = new Map<string, Set<string>>();
  for (const d of events) {
    const data = d.data();
    const emp = String(data.employeeId ?? "");
    if (!emp) continue;
    const list = byEmployee.get(emp) ?? [];
    list.push(d);
    byEmployee.set(emp, list);
    if (data.type === "in") {
      const day = overtimeDayKey(effectiveMs(data), timeZone);
      const set = attendance.get(day) ?? new Set<string>();
      set.add(emp);
      attendance.set(day, set);
    }
  }
  const now = new Date();
  const active: OverviewActive[] = [];
  for (const [employeeId, list] of byEmployee) {
    const latest = list.reduce((a, b) => (effectiveMs(b.data()) > effectiveMs(a.data()) ? b : a));
    const status = deriveStatus(latest.data().type);
    if (status === "out") continue;
    const clockInId = sessionOf.get(latest.id) ?? null;
    const site = (clockInId && byId.get(clockInId)?.data()) || latest.data();
    const minimal = list.map((d) => ({ id: d.id, ...(d.data() as Omit<MinimalClockEvent, "id">) }));
    active.push({
      employeeId,
      employeeName: String(latest.data().employeeName ?? ""),
      status: status === "break" ? "break" : "working",
      siteId: (site.siteId as string | null | undefined) ?? null,
      siteName: String(site.siteName ?? ""),
      sinceMs: effectiveMs(latest.data()),
      workedMinutes: Math.round(getAccumulatedWorkedMs(minimal, now) / MINUTE_MS),
    });
  }
  return {
    active: active.sort((a, b) => b.sinceMs - a.sinceMs),
    attendance: [...attendance.entries()].map(([dayKey, set]) => ({ dayKey, count: set.size })).sort((a, b) => (a.dayKey < b.dayKey ? -1 : 1)),
  };
}

// Per visible clock-in (rule 2 / D3), computed from EVERY site's shifts of
// that employee with the shared overtime function - only numbers come back,
// never another site's shift details:
//  - overtimeMinutes / dayKey / dayWorkedMinutes / dayOvertimeMinutes
//    (Overtime ON): the shift's OT (frozen if approved, rule 11) and its
//    day's full worked + OT.
//  - overtimeChanged (Overtime ON): on an approved shift with frozen OT, the
//    OT it would have now with the SAME settings it was approved with - the
//    re-approve warning, same rule as lib/approvalsOvertime.ts.
//  - weekWorkedMinutesThrough: net worked minutes from weekFromMs through
//    this shift (all sites) - the Overtime warning's weekly hours, same
//    window and Automatic Break as Approve Hours.
//  - workedMinutes (Task 8 H1, closed shifts only): this shift's net worked
//    minutes from the same all-sites run (Overtime ON: the day's Automatic
//    Break lands once per day, on the full day), so a site-narrowed Reports
//    view shows the same worked hours as the full view.
export type ServerShiftNumbers = {
  workedMinutes?: number;
  overtimeMinutes?: number;
  dayKey?: string;
  dayWorkedMinutes?: number;
  dayOvertimeMinutes?: number;
  overtimeChanged: { frozenMinutes: number; liveMinutes: number } | null;
  weekWorkedMinutesThrough: number;
};

type FrozenSettings = {
  weeklyThresholdHours: number;
  dailyThresholdHours: number;
  weekStartsOn: number;
  multiplier: number;
  roundOvertimeMinutes: 0 | 5 | 15 | 30;
  timeZone: string;
};

type ApprovalNumbers = {
  status?: string;
  autoBreakMinutesApplied?: number;
  autoBreakMinShiftHoursApplied?: number;
  overtimeApplied?: { overtimeMinutes?: number; settings?: FrozenSettings };
};

const NO_RATES = () => ({ rate: null, overtimeRate: null });

// Bug 12/02 (B): each employee's clock events in their window (raw timestamp,
// inclusive), in the order a per-employee "timestamp asc" query returns them
// (timestamp, then doc id). Reuses the events the call already loaded and
// reads only the parts of the windows outside them - at most two range
// queries in all, instead of one query per employee.
async function overtimeWindowEvents(
  eventsCol: FirebaseFirestore.CollectionReference,
  windows: Map<string, { from: admin.firestore.Timestamp; to: admin.firestore.Timestamp }>,
  loaded?: LoadedEvents
): Promise<Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>> {
  const out = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
  if (!windows.size) return out;
  const usable = !!loaded && (!loaded.employeeId || [...windows.keys()].every((e) => e === loaded.employeeId));
  if (!loaded || !usable) {
    // No usable loaded range: one query per employee (the old way).
    for (const [employeeId, w] of windows) {
      const snap = await eventsCol
        .where("employeeId", "==", employeeId)
        .where("timestamp", ">=", w.from)
        .where("timestamp", "<=", w.to)
        .orderBy("timestamp", "asc")
        .get();
      out.set(employeeId, snap.docs);
    }
    return out;
  }
  let lo = loaded.from;
  let hi = loaded.to;
  for (const w of windows.values()) {
    if (cmpTs(w.from, lo) < 0) lo = w.from;
    if (cmpTs(w.to, hi) > 0) hi = w.to;
  }
  const base: FirebaseFirestore.Query = loaded.employeeId ? eventsCol.where("employeeId", "==", loaded.employeeId) : eventsCol;
  const pool = [...loaded.docs];
  if (cmpTs(lo, loaded.from) < 0) {
    pool.push(...(await base.where("timestamp", ">=", lo).where("timestamp", "<", loaded.from).orderBy("timestamp", "asc").get()).docs);
  }
  if (cmpTs(hi, loaded.to) > 0) {
    pool.push(...(await base.where("timestamp", ">", loaded.to).where("timestamp", "<=", hi).orderBy("timestamp", "asc").get()).docs);
  }
  for (const d of pool) {
    const data = d.data();
    const employeeId = typeof data.employeeId === "string" ? data.employeeId : "";
    const w = windows.get(employeeId);
    const ts = data.timestamp as admin.firestore.Timestamp | undefined;
    if (!w || !(ts instanceof admin.firestore.Timestamp) || cmpTs(ts, w.from) < 0 || cmpTs(ts, w.to) > 0) continue;
    const list = out.get(employeeId) ?? [];
    list.push(d);
    out.set(employeeId, list);
  }
  for (const list of out.values()) {
    list.sort((a, b) => cmpTs(a.data().timestamp, b.data().timestamp) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  return out;
}

export async function overtimeForShifts(
  companyId: string,
  clockInIds: string[],
  weekFromMs?: number,
  cache: OvertimeCache = {}
): Promise<Record<string, ServerShiftNumbers>> {
  const companyRef = db.collection("companies").doc(companyId);
  const ot = companyOvertimeSettings(((await companyRef.get()).data() ?? {}) as Record<string, unknown>);
  const result: Record<string, ServerShiftNumbers> = {};
  const eventsCol = companyRef.collection("clockEvents");
  const approvalsCol = companyRef.collection("timesheetApprovals");

  // Visible clock-ins: from the call's loaded events when there (always, from
  // getShiftData), else read.
  const loadedById = new Map((cache.events?.docs ?? []).map((d) => [d.id, d]));
  const unloadedIns = clockInIds.filter((id) => !loadedById.has(id));
  const fetchedIns = new Map((await getAllDocs(unloadedIns.map((id) => eventsCol.doc(id)))).map((s) => [s.id, s]));
  const ins = clockInIds.map((id) => loadedById.get(id) ?? fetchedIns.get(id)).filter((s): s is FirebaseFirestore.DocumentSnapshot => !!s);

  // employee -> visible clock-ins (with their effective start)
  const byEmployee = new Map<string, { id: string; ms: number }[]>();
  for (const snap of ins) {
    const d = snap.data();
    if (!d || d.type !== "in" || typeof d.employeeId !== "string") continue;
    const list = byEmployee.get(d.employeeId) ?? [];
    list.push({ id: snap.id, ms: effectiveMs(d) });
    byEmployee.set(d.employeeId, list);
  }

  const weekStartOf = (ms: number) =>
    Date.parse(`${overtimeWeekKey(overtimeDayKey(ms, ot.timeZone), ot.weekStartsOn)}T00:00:00Z`);

  // Each employee's window (raw timestamp, inclusive): whole OT weeks of every
  // visible shift + the weekly-hours window.
  const windows = new Map<string, { from: admin.firestore.Timestamp; to: admin.firestore.Timestamp }>();
  for (const [employeeId, visible] of byEmployee) {
    const minMs = Math.min(...visible.map((v) => v.ms));
    const maxMs = Math.max(...visible.map((v) => v.ms));
    const fromMs = Math.min(weekStartOf(minMs), weekFromMs ?? minMs) - DAY_MS;
    const toMs = weekStartOf(maxMs) + 8 * DAY_MS;
    windows.set(employeeId, { from: admin.firestore.Timestamp.fromMillis(fromMs), to: admin.firestore.Timestamp.fromMillis(toMs) });
  }
  const eventsByEmployee = await overtimeWindowEvents(eventsCol, windows, cache.events);

  for (const [employeeId, visible] of byEmployee) {
    const events: MinimalClockEvent[] = (eventsByEmployee.get(employeeId) ?? [])
      .map((d) => ({ id: d.id, ...(d.data() as Omit<MinimalClockEvent, "id">) }))
      .filter((e) => ["in", "out", "breakStart", "breakEnd"].includes(e.type));
    const allShifts = shiftsFromClockEvents(events);
    // Approvals this call already read are reused; the rest in one getAll.
    const knownApprovals = cache.approvals ?? new Map<string, FirebaseFirestore.DocumentData | undefined>();
    const unknown = allShifts.map((s) => s.id).filter((id) => !knownApprovals.has(id));
    const fetched = new Map((await getAllDocs(unknown.map((id) => approvalsCol.doc(id)))).map((a) => [a.id, a.data()]));
    const approvals = new Map(
      allShifts.map((s) => [s.id, (knownApprovals.has(s.id) ? knownApprovals.get(s.id) : fetched.get(s.id)) as ApprovalNumbers | undefined])
    );
    // Declined (12/08): out of OT, worked totals and the re-approve check.
    const shifts = allShifts.filter((s) => approvals.get(s.id)?.status !== "declined");
    const baseInputs: OvertimeShiftInput[] = shifts.map((s) => {
      const a = approvals.get(s.id);
      return a?.status === "approved"
        ? { ...s, autoBreak: { minutes: a.autoBreakMinutesApplied ?? 0, minimumShiftHours: a.autoBreakMinShiftHoursApplied ?? 0 } }
        : s;
    });

    // Net worked per shift: Overtime ON = the OT run's (Automatic Break once
    // per day); OFF = per shift, frozen settings when approved (as Approve Hours).
    const workedMsById = new Map<string, number>();
    let otRun: ReturnType<typeof computeOvertime> | null = null;
    if (ot.enabled) {
      const withFrozen = baseInputs.map((input) => {
        const a = approvals.get(input.id);
        const m = a?.status === "approved" ? a.overtimeApplied?.overtimeMinutes : undefined;
        return typeof m === "number" ? { ...input, frozenOvertimeMs: m * MINUTE_MS } : input;
      });
      otRun = computeOvertime(withFrozen, ot, NO_RATES);
      for (const s of otRun.shifts) if (!s.incomplete) workedMsById.set(s.id, s.workedMs);
    } else {
      for (const s of shifts) {
        if (s.endMs === null) continue;
        const a = approvals.get(s.id);
        const approved = a?.status === "approved";
        const { netMs } = applyAutoBreak(
          s.endMs - s.startMs,
          s.breakMs,
          true,
          approved ? a?.autoBreakMinutesApplied ?? 0 : ot.automaticBreakMinutes,
          approved ? a?.autoBreakMinShiftHoursApplied ?? 0 : ot.minimumShiftHours
        );
        workedMsById.set(s.id, netMs);
      }
    }

    const liveBySnapshot = new Map<string, Map<string, number>>();
    const liveOvertimeMs = (snapshot: FrozenSettings, id: string): number | null => {
      const key = JSON.stringify(snapshot);
      let byId = liveBySnapshot.get(key);
      if (!byId) {
        const live = computeOvertime(baseInputs, { ...ot, enabled: true, ...snapshot }, NO_RATES);
        byId = new Map(live.shifts.map((x) => [x.id, x.overtimeMs]));
        liveBySnapshot.set(key, byId);
      }
      return byId.get(id) ?? null;
    };

    for (const v of visible) {
      const numbers: ServerShiftNumbers = { overtimeChanged: null, weekWorkedMinutesThrough: 0 };
      // Weekly hours: every closed shift from weekFromMs through this one.
      const from = weekFromMs ?? weekStartOf(v.ms);
      let weekMs = 0;
      for (const s of shifts) if (s.startMs >= from && s.startMs <= v.ms) weekMs += workedMsById.get(s.id) ?? 0;
      numbers.weekWorkedMinutesThrough = Math.round(weekMs / MINUTE_MS);
      const ownWorkedMs = workedMsById.get(v.id);
      if (ownWorkedMs !== undefined) numbers.workedMinutes = Math.round(ownWorkedMs / MINUTE_MS);
      if (otRun) {
        const s = otRun.shifts.find((x) => x.id === v.id);
        if (s) {
          const day = otRun.days.find((x) => x.dayKey === s.dayKey);
          numbers.overtimeMinutes = Math.round(s.overtimeMs / MINUTE_MS);
          numbers.dayKey = s.dayKey;
          numbers.dayWorkedMinutes = Math.round((day?.workedMs ?? 0) / MINUTE_MS);
          numbers.dayOvertimeMinutes = Math.round((day?.overtimeMs ?? 0) / MINUTE_MS);
        }
        const a = approvals.get(v.id);
        const frozen = a?.status === "approved" ? a.overtimeApplied : undefined;
        if (frozen && typeof frozen.overtimeMinutes === "number" && frozen.settings) {
          const live = liveOvertimeMs(frozen.settings, v.id);
          if (live !== null) {
            const liveMinutes = Math.round(live / MINUTE_MS);
            if (Math.abs(liveMinutes - frozen.overtimeMinutes) >= 1) {
              numbers.overtimeChanged = { frozenMinutes: frozen.overtimeMinutes, liveMinutes };
            }
          }
        }
      }
      result[v.id] = numbers;
    }
  }
  return result;
}
