// Scheduling V1 Step 5 - lib/shiftMatch.ts (punch -> shift matching) + the
// Step 6 functions copy (functions/src/shiftMatchModel.ts) giving the same
// answers. Plain Node. Run via: node --test test/shiftMatch.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const web = await import("../lib/shiftMatch.ts");
const FN_URL = new URL("../functions/src/shiftMatchModel.ts", import.meta.url);
const hasCopy = existsSync(FN_URL);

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
];

for (const [name, run, expected] of CASES) {
  test(`match: ${name}`, () => assert.deepEqual(run(web), expected));
}

test("parity: functions/src/shiftMatchModel.ts is an exact copy (after its 3-line header)", { skip: hasCopy ? false : "functions copy is added in Step 6" }, () => {
  const a = readFileSync(new URL("../lib/shiftMatch.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const b = readFileSync(FN_URL, "utf8").replace(/\r\n/g, "\n");
  assert.equal(b.split("\n").slice(3).join("\n"), a);
});

test("parity: the functions copy gives the same answers on every case", { skip: hasCopy ? false : "functions copy is added in Step 6" }, async () => {
  const fn = await import(FN_URL.href);
  for (const [name, run] of CASES) assert.deepEqual(run(fn), run(web), name);
});
