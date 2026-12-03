// Scheduling V1 Step 5 - lib/shiftMatch.ts (punch -> shift matching) + the
// Step 6 functions copy (functions/src/shiftMatchModel.ts) giving the same
// answers. Plain Node. Run via: node --test test/shiftMatch.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const web = await import("../lib/shiftMatch.ts");
const FN_URL = new URL("../functions/src/shiftMatchModel.ts", import.meta.url);

const H = 3_600_000;
const M = 60_000;
const T0 = Date.UTC(2026, 11, 1, 15); // a shift start
const S = (id, start, end, extra = {}) => ({ id, employeeId: "e1", siteId: "A", startMs: start, endMs: end, ...extra });
const SE = (id, inMs, outMs, extra = {}) => ({ id, employeeId: "e1", siteId: "A", inMs, outMs, ...extra });

// Shared cases: [name, fn(impl) -> actual, expected]
const CASES = [
  ["60 min early matches, 61 min early does not", (m) => [
    m.matchClockIn({ employeeId: "e1", siteId: "A", ms: T0 - 60 * M }, [S("s1", T0, T0 + 8 * H)])?.id ?? null,
    m.matchClockIn({ employeeId: "e1", siteId: "A", ms: T0 - 61 * M }, [S("s1", T0, T0 + 8 * H)])?.id ?? null,
  ], ["s1", null]],
  ["up to the shift end, not after", (m) => [
    m.matchClockIn({ employeeId: "e1", siteId: "A", ms: T0 + 8 * H }, [S("s1", T0, T0 + 8 * H)])?.id ?? null,
    m.matchClockIn({ employeeId: "e1", siteId: "A", ms: T0 + 8 * H + 1 }, [S("s1", T0, T0 + 8 * H)])?.id ?? null,
  ], ["s1", null]],
  ["other employee never matches; site is not required", (m) => [
    m.matchClockIn({ employeeId: "e2", siteId: "A", ms: T0 }, [S("s1", T0, T0 + H)])?.id ?? null,
    m.matchClockIn({ employeeId: "e1", siteId: "Z", ms: T0 }, [S("s1", T0, T0 + H)])?.id ?? null,
  ], [null, "s1"]],
  ["overlap: the punch's site wins, else the earlier start", (m) => [
    m.matchClockIn({ employeeId: "e1", siteId: "B", ms: T0 + H }, [S("a", T0, T0 + 8 * H), S("b", T0 + H, T0 + 5 * H, { siteId: "B" })])?.id,
    m.matchClockIn({ employeeId: "e1", siteId: "Z", ms: T0 + H }, [S("b", T0 + H, T0 + 5 * H, { siteId: "B" }), S("a", T0, T0 + 8 * H)])?.id,
    m.matchClockIn({ employeeId: "e1", siteId: null, ms: T0 + H }, [S("b", T0 + H, T0 + 5 * H, { siteId: "B" }), S("a", T0, T0 + 8 * H)])?.id,
  ], ["b", "a", "a"]],
  ["one session over back-to-back shifts counts for both (covered)", (m) => {
    const r = m.matchShifts([SE("x", T0 - 5 * M, T0 + 8 * H)], [S("s1", T0, T0 + 4 * H), S("s2", T0 + 4 * H, T0 + 8 * H)]);
    return [[...r.byShift.entries()].map(([k, v]) => `${k}:${v.sessionId}:${v.via}`).sort(), r.unmatchedSessionIds];
  }, [["s1:x:clockIn", "s2:x:covered"], []]],
  ["overnight shift: clock-in late at night matches; no session -> unmatched list", (m) => {
    const r = m.matchShifts(
      [SE("night", T0 + 7 * H + 2 * M, null), SE("stray", T0 - 10 * H, T0 - 9 * H)],
      [S("n1", T0 + 7 * H, T0 + 15 * H)]
    );
    return [r.byShift.get("n1")?.sessionId, r.unmatchedSessionIds];
  }, ["night", ["stray"]]],
  ["two clock-ins on one shift: the earlier keeps it, the later is not 'no shift'", (m) => {
    const r = m.matchShifts([SE("b", T0 + 4 * H, T0 + 8 * H), SE("a", T0, T0 + 3 * H)], [S("s1", T0, T0 + 8 * H)]);
    return [r.byShift.get("s1")?.sessionId, r.unmatchedSessionIds];
  }, ["a", []]],
  ["a session that ended before the start does not cover", (m) => {
    const r = m.matchShifts([SE("x", T0 - 5 * H, T0 - 2 * H)], [S("s1", T0, T0 + H)]);
    return [r.byShift.size, r.unmatchedSessionIds];
  }, [0, ["x"]]],
  ["Dec 2 fix: an open session never covers a shift that hasn't started (nowMs); a started one still is", (m) => {
    const sessions = [SE("open", T0 - 2 * 24 * H, null)];
    const shifts = [S("past", T0 - 24 * H, T0 - 16 * H), S("future", T0 + 24 * H, T0 + 32 * H)];
    const now = T0;
    const r = m.matchShifts(sessions, shifts, now);
    const noLimit = m.matchShifts(sessions, shifts);
    return [[...r.byShift.keys()].sort(), r.unmatchedSessionIds, [...noLimit.byShift.keys()].sort()];
  }, [["past"], [], ["future", "past"]]],
  ["Dec 2 fix: a real clock-in up to 60 min early still matches a shift that hasn't started", (m) => {
    const r = m.matchShifts([SE("early", T0 - 10 * M, null)], [S("s1", T0, T0 + 8 * H)], T0 - 5 * M);
    return r.byShift.get("s1");
  }, { sessionId: "early", via: "clockIn" }],
  ["Dec 2 fix: covered at exactly the start time counts", (m) => {
    const r = m.matchShifts([SE("x", T0 - H, null)], [S("s1", T0 - 30 * M, T0), S("s2", T0, T0 + H)], T0);
    return r.byShift.get("s2")?.via ?? null;
  }, "covered"],
  // 12/02: same day, however early (Leila: 9:54 AM punch, 11 AM - 5 PM shift).
  ["12/02: a punch the same day matches however early (dayStartMs); before that day's midnight it doesn't", (m) => {
    const day0 = T0 - 9 * H; // the shift day's midnight (T0 = 9 AM there)
    const s = S("s1", T0 + 2 * H, T0 + 8 * H, { dayStartMs: day0 }); // 11 AM - 5 PM
    const p = (ms) => m.matchClockIn({ employeeId: "e1", siteId: "A", ms }, [s])?.id ?? null;
    return [p(T0 + 54 * M), p(day0), p(day0 - 1), p(T0 + 8 * H + 1), m.matchWindowStart(s) === day0];
  }, ["s1", "s1", null, null, true]],
  ["12/02: an early-morning shift still takes a punch 60 min before it from the day before", (m) => {
    const day0 = T0 - 9 * H;
    const s = S("s1", day0 + 15 * M, day0 + 8 * H, { dayStartMs: day0 }); // 12:15 AM shift
    return m.matchClockIn({ employeeId: "e1", siteId: "A", ms: day0 - 30 * M }, [s])?.id ?? null;
  }, "s1"],
  ["12/02: two shifts that day -> the current one, else the nearest upcoming (even at another site)", (m) => {
    const day0 = T0 - 9 * H;
    const am = S("am", T0, T0 + 3 * H, { dayStartMs: day0 }); // 9 - 12
    const pm = S("pm", T0 + 5 * H, T0 + 9 * H, { dayStartMs: day0, siteId: "B" }); // 2 - 6 at B
    const p = (ms, siteId) => m.matchClockIn({ employeeId: "e1", siteId, ms }, [pm, am])?.id ?? null;
    return [p(T0 - 2 * H, "B"), p(T0 + H, "B"), p(T0 + 4 * H, "A"), p(T0 + 6 * H, "A")];
  }, ["am", "am", "pm", "pm"]],
  ["12/02: overlapping current shifts -> the punch's site, else the earlier start", (m) => {
    const day0 = T0 - 9 * H;
    const a = S("a", T0, T0 + 8 * H, { dayStartMs: day0 });
    const b = S("b", T0 + H, T0 + 5 * H, { dayStartMs: day0, siteId: "B" });
    return [
      m.matchClockIn({ employeeId: "e1", siteId: "B", ms: T0 + 2 * H }, [a, b])?.id,
      m.matchClockIn({ employeeId: "e1", siteId: "Z", ms: T0 + 2 * H }, [b, a])?.id,
    ];
  }, ["b", "a"]],
  ["12/02: early punch matched by clock-in shows on the shift (matchShifts), not as worked-no-shift", (m) => {
    const day0 = T0 - 9 * H;
    const r = m.matchShifts([SE("leila", T0 + 54 * M, null)], [S("s1", T0 + 2 * H, T0 + 8 * H, { dayStartMs: day0 })], T0 + 54 * M);
    return [r.byShift.get("s1"), r.unmatchedSessionIds];
  }, [{ sessionId: "leila", via: "clockIn" }, []]],
  ["12/02: a session over before the shift starts never works it (6-7 AM for 9 AM = worked no shift + no clock-in)", (m) => {
    const day0 = T0 - 9 * H;
    const r = m.matchShifts([SE("x", day0 + 6 * H, day0 + 7 * H)], [S("s1", T0, T0 + 8 * H, { dayStartMs: day0 })]);
    const stillIn = m.matchShifts([SE("y", day0 + 6 * H, T0 + H)], [S("s1", T0, T0 + 8 * H, { dayStartMs: day0 })]);
    return [r.byShift.size, r.unmatchedSessionIds, stillIn.byShift.get("s1")?.via];
  }, [0, ["x"], "clockIn"]],
  ["12/02 shiftLastOut: latest out of the sessions overlapping the shift; open wins; outside ones ignored", (m) => {
    const s = S("s1", T0, T0 + 8 * H);
    return [
      m.shiftLastOut(s, [SE("a", T0, T0 + 3 * H), SE("b", T0 + 4 * H, T0 + 6 * H), SE("x", T0 + 9 * H, T0 + 10 * H)]),
      m.shiftLastOut(s, [SE("a", T0, T0 + 3 * H), SE("b", T0 + 4 * H, null)]),
      m.shiftLastOut(s, [SE("early", T0 - 3 * H, T0 - H)]),
      m.shiftLastOut(s, [SE("other", T0, T0 + H, { employeeId: "e2" })]),
    ];
  }, [{ outMs: T0 + 6 * H, open: false }, { outMs: null, open: true }, { outMs: null, open: false }, { outMs: null, open: false }]],
  ["12/02 clockOutShift: only the shift's last clock-out gets it; back-to-back -> the later shift", (m) => {
    const s1 = S("s1", T0, T0 + 4 * H);
    const s2 = S("s2", T0 + 4 * H, T0 + 8 * H);
    const lunch = [SE("a", T0, T0 + 2 * H), SE("b", T0 + 3 * H, T0 + 3.5 * H)];
    const long = [SE("c", T0, T0 + 6 * H)];
    return [
      m.clockOutShift(lunch[0], lunch, [s1])?.id ?? null, // came back -> not the end
      m.clockOutShift(lunch[1], lunch, [s1])?.id ?? null,
      m.clockOutShift(long[0], long, [s1, s2])?.id ?? null,
      m.clockOutShift(SE("open", T0, null), [], [s1])?.id ?? null,
    ];
  }, [null, "s1", "s2", null]],
];

for (const [name, run, expected] of CASES) {
  test(`match: ${name}`, () => assert.deepEqual(run(web), expected));
}

test("parity: functions/src/shiftMatchModel.ts is an exact copy (after its 3-line header)", () => {
  const a = readFileSync(new URL("../lib/shiftMatch.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const b = readFileSync(FN_URL, "utf8").replace(/\r\n/g, "\n");
  assert.equal(b.split("\n").slice(3).join("\n"), a);
});

test("parity: the functions copy gives the same answers on every case", async () => {
  const fn = await import(FN_URL.href);
  for (const [name, run] of CASES) assert.deepEqual(run(fn), run(web), name);
});

// ---- Step 6: lib/shiftTime.ts (zonedMs) + its functions copy ----
const TIME_URL = new URL("../functions/src/shiftTimeModel.ts", import.meta.url);
const webTime = await import("../lib/shiftTime.ts");
const { companyLocalToIso } = await import("../lib/joinCodes/time.ts");

// The old web zonedMs (Step 5), kept here to prove the move changed nothing.
function oldZonedMs(day, minutes, tz) {
  const d = webTime.shiftAddDays(day, Math.floor(minutes / 1440));
  const m = ((minutes % 1440) + 1440) % 1440;
  const iso = companyLocalToIso(`${d}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, tz);
  return iso ? Date.parse(iso) : NaN;
}
const TIME_CASES = [];
for (const tz of ["America/Chicago", "America/New_York", "America/Los_Angeles", "UTC"]) {
  for (const day of ["2026-03-07", "2026-03-08", "2026-03-09", "2026-07-01", "2026-10-31", "2026-11-01", "2026-11-02", "2026-12-31"]) {
    for (const min of [0, 59, 60, 119, 120, 150, 179, 180, 540, 1020, 1439, 1440, 1500, 1620, 2879]) TIME_CASES.push([day, min, tz]);
  }
}

test("shiftTime: zonedMs gives exactly what the Step 5 web zonedMs gave (DST days, overnight)", () => {
  for (const [day, min, tz] of TIME_CASES) assert.equal(webTime.zonedMs(day, min, tz), oldZonedMs(day, min, tz), `${day} ${min} ${tz}`);
});

test("shiftTime: CST/CDT spot checks + zonedDayKey", () => {
  assert.equal(webTime.zonedMs("2026-12-01", 540, "America/Chicago"), Date.parse("2026-12-01T15:00:00Z"));
  assert.equal(webTime.zonedMs("2026-07-01", 1500, "America/Chicago"), Date.parse("2026-07-02T06:00:00Z"));
  assert.ok(Number.isNaN(webTime.zonedMs("bad", 0, "America/Chicago")));
  assert.equal(webTime.zonedDayKey(Date.parse("2026-12-02T05:30:00Z"), "America/Chicago"), "2026-12-01");
  assert.equal(webTime.zonedDayKey(Date.parse("2026-12-02T06:30:00Z"), "America/Chicago"), "2026-12-02");
});

test("parity: functions/src/shiftTimeModel.ts is an exact copy (after its 3-line header)", () => {
  const a = readFileSync(new URL("../lib/shiftTime.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const b = readFileSync(TIME_URL, "utf8").replace(/\r\n/g, "\n");
  assert.equal(b.split("\n").slice(3).join("\n"), a);
});

test("parity: the functions time copy gives the same ms and day keys", async () => {
  const fn = await import(TIME_URL.href);
  for (const [day, min, tz] of TIME_CASES) {
    const ms = webTime.zonedMs(day, min, tz);
    assert.equal(fn.zonedMs(day, min, tz), ms);
    assert.equal(fn.zonedDayKey(ms, tz), webTime.zonedDayKey(ms, tz));
  }
});
