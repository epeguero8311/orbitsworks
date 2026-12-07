import { httpsCallable } from "firebase/functions";
import { Timestamp } from "firebase/firestore";
import { functions } from "@/lib/firebase";

// Admin Permissions (Task 4, D2): the client side of the getShiftData server
// call (functions/src/shiftReads.ts). Hooks of an Admin limited to some
// sites load shift data through here instead of a Firestore query, and get
// back the SAME shape a query gives them ({ id, data() } docs with real
// Timestamps), so each page keeps one hook and one set of components.

export type ShiftDataPurpose = "shifts" | "export" | "analytics" | "overview" | "schedule";

export type ShiftDataRequest = {
  purpose: ShiftDataPurpose;
  startMs?: number;
  endMs?: number;
  startDate?: string;
  endDate?: string;
  employeeId?: string;
  clockInEventIds?: string[];
  overrideEventIds?: string[];
  weekFromMs?: number;
  // Task 8 ("shifts" / "export"): the Reports site picker's selection (job
  // site ids + "unassigned"). The server only ever narrows with it - never
  // past the caller's own site access. Omitted = all their sites.
  siteIds?: string[];
  want: {
    clockEvents?: boolean;
    approvals?: boolean;
    siteExits?: boolean;
    shiftNotes?: boolean;
    overrideEvents?: boolean;
    tipEdits?: boolean;
    statusEdits?: boolean;
    overtime?: boolean;
  };
};

// Same subset of a Firestore DocumentSnapshot the hooks use.
export type DocLike = { id: string; data: () => Record<string, unknown> };

// Rule 2 / D3: a visible shift's numbers computed from EVERY site
// (functions/src/shiftReads.ts overtimeForShifts). The OT fields are only
// there with Overtime ON.
export type ServerShiftOvertime = {
  overtimeMinutes?: number;
  dayKey?: string;
  dayWorkedMinutes?: number;
  dayOvertimeMinutes?: number;
  // Re-approve warning: approved OT vs what it would be now (same settings).
  overtimeChanged: { frozenMinutes: number; liveMinutes: number } | null;
  // Net worked minutes from weekFromMs through this shift, all sites.
  weekWorkedMinutesThrough: number;
  // Task 8 (H1): this shift's own net worked minutes from the same
  // all-sites run (closed shifts only) - Overtime ON puts the Automatic
  // Break once on the FULL day, so a narrowed view must not recompute it.
  workedMinutes?: number;
};

// Task 9 (A1): what Overview shows, for every site, as plain values
// (functions/src/shiftReads.ts overviewFromEvents) - an Admin limited to
// some sites never gets another site's raw clock events or site exits.
export type OverviewActive = {
  employeeId: string;
  employeeName: string;
  status: "working" | "break";
  siteId: string | null;
  siteName: string;
  sinceMs: number;
  workedMinutes: number;
};
export type OverviewSummary = {
  active: OverviewActive[];
  attendance: { dayKey: string; count: number }[];
  exits: Record<string, unknown>[];
};

export type ShiftDataResult = {
  clockEvents: DocLike[];
  approvals: DocLike[];
  siteExits: DocLike[];
  shiftNotes: DocLike[];
  overrideEvents: DocLike[];
  tipEdits: DocLike[];
  statusEdits: DocLike[];
  overtime: Record<string, ServerShiftOvertime>;
  // Task 9: only on purpose "overview" for an Admin limited to some sites.
  overview: OverviewSummary | null;
  // Scheduling V1 Step 6: only on purpose "schedule" for an Admin limited to
  // some sites - other-site sessions whose clock-in matched a shift at their
  // sites, minimal fields (functions/src/shiftReads.ts).
  scheduleSessions: ScheduleSessionEvent[];
};

export type ScheduleSessionEvent = {
  id: string;
  employeeId: string;
  type: string;
  ms: number; // effective time
  siteId: string | null;
  shiftId: string | null;
  // Early/late statuses: the clock-out's source and whether it is a system
  // one (auto clock-out, deactivation, stale close). Absent on an older
  // server = not a system clock-out.
  source?: string | null;
  systemOut?: boolean;
};

// { __ts: millis } (server) -> Timestamp, recursively.
export function reviveTimestamps(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reviveTimestamps);
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length === 1 && keys[0] === "__ts" && typeof obj.__ts === "number") return Timestamp.fromMillis(obj.__ts);
    const out: Record<string, unknown> = {};
    for (const k of keys) out[k] = reviveTimestamps(obj[k]);
    return out;
  }
  return value;
}

export function toDocs(raw: unknown): DocLike[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r) => {
    const { id, ...rest } = reviveTimestamps(r) as { id: string } & Record<string, unknown>;
    return { id, data: () => rest };
  });
}

// Bug 12/02: a dashboard load fired 7+ parallel calls, several the same.
// Identical requests in flight share one server call; the entry is cleared
// when it settles (success OR failure), so nothing is cached past that.
const inFlight = new Map<string, Promise<Record<string, unknown>>>();

// Same key whatever the field order (want included).
function stableKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableKey).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableKey(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

// "Now"-based windows rounded to the minute so polling hooks send identical
// requests: start rounds DOWN and end rounds UP, so a window only ever grows
// (never cuts off the newest events).
const MINUTE_MS = 60_000;
export const floorToMinute = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS;
export const ceilToMinute = (ms: number): number => Math.ceil(ms / MINUTE_MS) * MINUTE_MS;

export async function fetchShiftData(req: ShiftDataRequest): Promise<ShiftDataResult> {
  // The callable SDK turns an undefined field into null - leave unset
  // optional fields out entirely (Task 8: siteIds undefined = no narrowing).
  const body = Object.fromEntries(Object.entries(req).filter(([, v]) => v !== undefined));
  const key = stableKey(body);
  let pending = inFlight.get(key);
  if (!pending) {
    const fn = httpsCallable(functions, "getShiftData");
    const call = fn(body).then((r) => r.data as Record<string, unknown>);
    pending = call;
    inFlight.set(key, call);
    const clear = () => {
      if (inFlight.get(key) === call) inFlight.delete(key);
    };
    call.then(clear, clear);
  }
  const res = await pending;
  // Each caller gets its own doc objects (toDocs builds new ones).
  return {
    clockEvents: toDocs(res.clockEvents),
    approvals: toDocs(res.approvals),
    siteExits: toDocs(res.siteExits),
    shiftNotes: toDocs(res.shiftNotes),
    overrideEvents: toDocs(res.overrideEvents),
    tipEdits: toDocs(res.tipEdits),
    statusEdits: toDocs(res.statusEdits),
    overtime: structuredClone((res.overtime as Record<string, ServerShiftOvertime> | undefined) ?? {}),
    overview: structuredClone((res.overview as OverviewSummary | undefined) ?? null),
    scheduleSessions: structuredClone((res.scheduleSessions as ScheduleSessionEvent[] | undefined) ?? []),
  };
}

// How often a server-loaded page refreshes (instead of a live listener).
export const SERVER_REFRESH_MS = 30_000;
// Audit 12/02: Overview / dashboard cards refresh every 60 s.
export const OVERVIEW_REFRESH_MS = 60_000;

// Audit 12/02: polling pauses while the tab is hidden (lib/visiblePoll.ts).
export { pollWhileVisible } from "@/lib/visiblePoll";
