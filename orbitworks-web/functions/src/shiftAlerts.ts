// Scheduling V1 Step 10 (docs/scheduling-v1-plan.md): alerts for SCHEDULED
// shifts only - late, left early (both from the punch, onClockEventCreated)
// and no-show (checkShiftNoShows, every 5 minutes). Three toggles on the
// company's alerts map, all default OFF; a punch that matches no shift never
// alerts here. Same delivery as the other alerts (alerts.ts: Overview feed +
// supervisor push). Each type fires at most once per shift, ever: the alert
// id is the shift id (no date), so edits, re-matches and retries can't
// repeat it. Matching = the same shared matcher as the Schedule colors.
import { onSchedule } from "firebase-functions/v2/scheduler";
import * as admin from "firebase-admin";
import { db, localDateKey } from "./shared";
import { ALERTS_FEED_ENABLED } from "./flags";
import { maybeCreateAndPush, shiftAlertId, type ShiftAlertType } from "./alerts";
import { employeeShiftsQuery, shiftSpan, type ShiftDocData } from "./shiftJobMatch";
import { matchClockIn, matchShifts, type MatchSession } from "./shiftMatchModel";
import { shiftAddDays, zonedDayKey } from "./shiftTimeModel";
import { DEFAULT_OVERTIME_TIME_ZONE } from "./overtime";
import { formatMinutesOfDay } from "./employeeShiftAlerts";

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;
// Same padding as shiftJobMatch: events are queried on the raw timestamp.
const RAW_PAD_MS = 7 * DAY_MS;
// A punch this old when it arrives (late sync, old manual entry) never alerts.
export const SHIFT_ALERT_MAX_AGE_MS = DAY_MS;
// How long after its no-show moment a shift is still checked (covers missed
// runs; a shift added long after its start doesn't alert).
export const NO_SHOW_LOOKBACK_MS = 30 * MIN_MS;
const SHIFT_LEFT_EARLY_DEFAULT_MIN = 15;
const NO_CLOCK_IN_AFTER_DEFAULT_MIN = 15;

// Clock-outs nobody made: never "left early".
const NOT_A_REAL_OUT = new Set(["autoClockOut", "employeeDeactivated"]);
// adminClockAction closes a forgotten session with this note.
const STALE_CLOSE_NOTE = "Auto-closed stale session";

type Data = FirebaseFirestore.DocumentData;

export interface ShiftAlertSettings {
  late: boolean;
  noShow: boolean;
  leftEarly: boolean;
  leftEarlyMin: number;
  graceMin: number;
  noClockInAfterMin: number;
  timeZone: string;
}

function intOr(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : fallback;
}

// OFF unless the toggle is exactly true. Ranges mirror
// lib/validators/shiftAlerts.ts and firestore.rules.
export function shiftAlertSettings(company: Data | undefined): ShiftAlertSettings {
  const a = company?.alerts ?? {};
  const grace = company?.attendanceRules?.gracePeriodMinutes;
  return {
    late: a.shiftLateAlert === true,
    noShow: a.shiftNoShowAlert === true,
    leftEarly: a.shiftLeftEarlyAlert === true,
    leftEarlyMin: intOr(a.shiftLeftEarlyMinutes, 0, 240, SHIFT_LEFT_EARLY_DEFAULT_MIN),
    graceMin: typeof grace === "number" && Number.isFinite(grace) && grace >= 0 ? grace : 0,
    noClockInAfterMin: intOr(company?.schedulingSettings?.noClockInAfterMin, 1, 240, NO_CLOCK_IN_AFTER_DEFAULT_MIN),
    timeZone: typeof company?.timezone === "string" && company.timezone ? company.timezone : DEFAULT_OVERTIME_TIME_ZONE,
  };
}

type Session = MatchSession & { outId: string | null };

const effMs = (d: Data): number | null => (d.adjustedTimestamp ?? d.timestamp)?.toMillis?.() ?? null;

// Clock events -> sessions. A clock-in with no clock-out before the next
// clock-in ends at that next clock-in.
export function pairSessions(events: { id: string; data: Data }[]): Session[] {
  const list: { id: string; data: Data; ms: number }[] = [];
  for (const e of events) {
    const ms = effMs(e.data);
    if (ms !== null && (e.data.type === "in" || e.data.type === "out")) list.push({ ...e, ms });
  }
  // Same moment: a clock-out comes before a clock-in.
  list.sort((a, b) => a.ms - b.ms || Number(a.data.type === "in") - Number(b.data.type === "in") || (a.id < b.id ? -1 : 1));
  const out: Session[] = [];
  let open: Session | null = null;
  for (const e of list) {
    if (e.data.type === "in") {
      if (open) open.outMs = e.ms;
      open = {
        id: e.id,
        employeeId: e.data.employeeId,
        siteId: typeof e.data.siteId === "string" && e.data.siteId ? e.data.siteId : null,
        inMs: e.ms,
        outMs: null,
        outId: null,
      };
      out.push(open);
    } else if (open) {
      open.outMs = e.ms;
      open.outId = e.id;
      open = null;
    }
  }
  return out;
}

type Span = NonNullable<ReturnType<typeof shiftSpan>> & { start: number; end: number };

function toSpan(id: string, s: ShiftDocData, timeZone: string): Span | null {
  const span = shiftSpan(id, s, timeZone);
  return span ? { ...span, start: s.start as number, end: s.end as number } : null;
}

async function loadSpans(companyId: string, employeeId: string, aroundMs: number, timeZone: string): Promise<Span[]> {
  const day = zonedDayKey(aroundMs, timeZone);
  const snap = await employeeShiftsQuery(companyId, employeeId, shiftAddDays(day, -1), shiftAddDays(day, 1)).get();
  return snap.docs.map((d) => toSpan(d.id, d.data() as ShiftDocData, timeZone)).filter((s): s is Span => !!s);
}

async function loadSessions(companyId: string, employeeId: string, aroundMs: number): Promise<Session[]> {
  // Existing index: clockEvents employeeId + timestamp ASC.
  const snap = await db
    .collection("companies")
    .doc(companyId)
    .collection("clockEvents")
    .where("employeeId", "==", employeeId)
    .where("timestamp", ">=", admin.firestore.Timestamp.fromMillis(aroundMs - RAW_PAD_MS))
    .where("timestamp", "<=", admin.firestore.Timestamp.fromMillis(aroundMs + RAW_PAD_MS))
    .orderBy("timestamp", "asc")
    .get();
  return pairSessions(snap.docs.map((d) => ({ id: d.id, data: d.data() })));
}

const timesText = (s: Span) => `${formatMinutesOfDay(s.start)} - ${formatMinutesOfDay(s.end)}`;

// Whole minutes, at least 1 (30 seconds past the limit still reads "1 min").
function minutesText(ms: number): string {
  const min = Math.max(1, Math.floor(ms / MIN_MS));
  if (min < 60) return `${min} min`;
  return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
}

async function sendShiftAlert(args: {
  companyId: string;
  alertType: ShiftAlertType;
  span: Span;
  employeeName: string;
  message: string;
  eventId: string | null;
  occurredMs: number;
}): Promise<void> {
  const { companyId, alertType, span } = args;
  const site = span.siteId
    ? (await db.collection("companies").doc(companyId).collection("jobSites").doc(span.siteId).get()).data()
    : undefined;
  await maybeCreateAndPush(
    {
      companyId,
      alertType,
      employeeId: span.employeeId,
      employeeName: args.employeeName,
      siteId: span.siteId || null,
      siteName: typeof site?.name === "string" ? site.name : null,
      message: args.message,
      eventId: args.eventId,
      employeeUpdateId: null,
      shiftId: span.id,
      dateKey: localDateKey(new Date(args.occurredMs)),
    },
    admin.firestore.Timestamp.fromMillis(args.occurredMs)
  );
}

// Called by onClockEventCreated after the clock-in was matched. Returns true
// when the toggle for this punch is ON and the punch belongs to a scheduled
// shift: the business-hours late / early alert is then skipped, so nobody
// gets two alerts for one punch. false = everything stays as before.
export async function checkShiftPunch(
  companyId: string,
  eventId: string,
  data: Data,
  nowMs: number = Date.now()
): Promise<boolean> {
  if (!ALERTS_FEED_ENABLED.value()) return false;
  if (data?.type !== "in" && data?.type !== "out") return false;
  if (typeof companyId !== "string" || !companyId) return false;
  const employeeId = data.employeeId;
  if (typeof employeeId !== "string" || !employeeId) return false;
  const isIn = data.type === "in";
  if (!isIn && NOT_A_REAL_OUT.has(data.source)) return false;
  if (!isIn && typeof data.note === "string" && data.note.startsWith(STALE_CLOSE_NOTE)) return false;
  const punchMs = effMs(data);
  if (punchMs === null) return false;

  const settings = shiftAlertSettings((await db.collection("companies").doc(companyId).get()).data());
  if (isIn ? !settings.late : !settings.leftEarly) return false;

  const [sessions, spans] = await Promise.all([
    loadSessions(companyId, employeeId, punchMs),
    loadSpans(companyId, employeeId, punchMs, settings.timeZone),
  ]);
  const session = sessions.find((s) => (isIn ? s.id === eventId : s.outId === eventId));
  if (!session) return false;
  // The clock-out may be on a later day than the clock-in.
  if (!isIn && zonedDayKey(session.inMs, settings.timeZone) !== zonedDayKey(punchMs, settings.timeZone)) {
    const have = new Set(spans.map((s) => s.id));
    for (const s of await loadSpans(companyId, employeeId, session.inMs, settings.timeZone)) {
      if (!have.has(s.id)) spans.push(s);
    }
  }

  const { byShift } = matchShifts(sessions, spans);
  const own = matchClockIn({ employeeId, siteId: session.siteId, ms: session.inMs }, spans);
  const mine = spans.filter((s) => s.id === own?.id || byShift.get(s.id)?.sessionId === session.id);
  if (mine.length === 0) return false;
  if (nowMs - punchMs >= SHIFT_ALERT_MAX_AGE_MS) return true;

  const employeeName = typeof data.employeeName === "string" && data.employeeName ? data.employeeName : "An employee";
  const base = { companyId, employeeName, eventId, occurredMs: punchMs };
  if (isIn) {
    // Late only for the shift this clock-in holds: coming back later in the
    // same shift (clocked out for lunch) is not late.
    const span = mine.find((s) => s.id === own?.id);
    if (!span || byShift.get(span.id)?.sessionId !== session.id) return true;
    const lateMs = session.inMs - span.startMs;
    if (lateMs <= settings.graceMin * MIN_MS) return true;
    const message = `Clocked in ${minutesText(lateMs)} late for the ${timesText(span)} shift`;
    await sendShiftAlert({ ...base, alertType: "shiftLate", span, message });
    return true;
  }
  for (const span of mine) {
    const earlyMs = span.endMs - punchMs;
    if (earlyMs <= settings.leftEarlyMin * MIN_MS) continue;
    const message = `Clocked out ${minutesText(earlyMs)} before the end of the ${timesText(span)} shift`;
    await sendShiftAlert({ ...base, alertType: "shiftLeftEarly", span, message });
  }
  return true;
}

// One company's no-shows at nowMs: shifts whose "No clock-in after" moment
// passed in the last NO_SHOW_LOOKBACK_MS and that nobody worked.
export async function sweepShiftNoShows(companyId: string, company: Data, nowMs: number = Date.now()): Promise<void> {
  const settings = shiftAlertSettings(company);
  if (!settings.noShow) return;
  const waitMs = settings.noClockInAfterMin * MIN_MS;
  const newestStart = nowMs - waitMs;
  const oldestStart = newestStart - NO_SHOW_LOOKBACK_MS;
  const days = new Set([oldestStart, newestStart].map((ms) => zonedDayKey(ms, settings.timeZone)));
  for (const day of days) {
    const snap = await db.collection("companies").doc(companyId).collection("shifts").where("day", "==", day).get();
    for (const doc of snap.docs) {
      const span = toSpan(doc.id, doc.data() as ShiftDocData, settings.timeZone);
      if (!span || span.startMs > newestStart || span.startMs <= oldestStart) continue;
      try {
        await checkNoShow(companyId, span, settings, nowMs);
      } catch (err) {
        console.warn("No-show check failed for shift", { companyId, shiftId: doc.id, error: String(err) });
      }
    }
  }
}

async function checkNoShow(companyId: string, span: Span, settings: ShiftAlertSettings, nowMs: number): Promise<void> {
  const companyRef = db.collection("companies").doc(companyId);
  // Cheap first: a clock-in saved on this shift, or already alerted.
  const matched = await companyRef.collection("clockEvents").where("shiftId", "==", span.id).limit(1).get();
  if (!matched.empty) return;
  if ((await companyRef.collection("alerts").doc(shiftAlertId("shiftNoShow", span.id)).get()).exists) return;
  const employee = (await companyRef.collection("employees").doc(span.employeeId).get()).data();
  if (!employee || employee.active === false) return;
  const [sessions, spans] = await Promise.all([
    loadSessions(companyId, span.employeeId, span.startMs),
    loadSpans(companyId, span.employeeId, span.startMs, settings.timeZone),
  ]);
  // The shared matcher, incl. a session that covers back-to-back shifts.
  if (matchShifts(sessions, spans).byShift.has(span.id)) return;
  await sendShiftAlert({
    companyId,
    alertType: "shiftNoShow",
    span,
    employeeName: typeof employee.name === "string" && employee.name ? employee.name : "An employee",
    message: `No clock-in for the ${timesText(span)} shift`,
    eventId: null,
    occurredMs: nowMs,
  });
}

// Only companies with the No-show toggle ON are read.
export const checkShiftNoShows = onSchedule("every 5 minutes", async () => {
  if (!ALERTS_FEED_ENABLED.value()) return;
  const companies = await db.collection("companies").where("alerts.shiftNoShowAlert", "==", true).get();
  for (const c of companies.docs) {
    try {
      await sweepShiftNoShows(c.id, c.data());
    } catch (err) {
      console.warn("No-show sweep failed for company", { companyId: c.id, error: String(err) });
    }
  }
});
