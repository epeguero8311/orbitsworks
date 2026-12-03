// Audit 12/02 - long Reports ranges in week-aligned chunks
// (lib/reportChunks.ts). Plain Node.
// Run via: node --test test/reportChunks.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { reportChunks, mergeShiftData, DAY_MS } = await import("../lib/reportChunks.ts");

const d = (s) => new Date(s);
const key = (ms) => {
  const x = new Date(ms);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

// Mon 2026-08-31 week start; report Sep 1 - Dec 2.
function setup() {
  const weekStart = d("2026-08-31T00:00:00");
  const start = d("2026-09-01T00:00:00");
  const end = d("2026-12-02T23:59:59");
  const wideStart = d("2026-08-30T00:00:00");
  const wideEnd = new Date(end.getTime() + DAY_MS);
  return { weekStart, start, end, wideStart, wideEnd };
}

test("chunks cover the whole range with no gap or overlap", () => {
  const { weekStart, start, end, wideStart, wideEnd } = setup();
  const chunks = reportChunks(weekStart, wideStart, wideEnd, "2026-08-30", "2026-12-02", start, end);
  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].startMs, wideStart.getTime());
  assert.equal(chunks.at(-1).endMs, wideEnd.getTime());
  for (let i = 1; i < chunks.length; i++) assert.equal(chunks[i].startMs, chunks[i - 1].endMs + 1);
  // Approvals by date: contiguous keys from approvalsStart to endDate.
  assert.equal(chunks[0].startDate, "2026-08-30");
  assert.equal(chunks.at(-1).endDate, "2026-12-02");
  for (let i = 1; i < chunks.length; i++) {
    assert.equal(chunks[i].startDate, key(new Date(`${chunks[i - 1].endDate}T12:00:00`).getTime() + DAY_MS));
  }
  // Notes / exits: exactly [start, end].
  const notes = chunks.filter((c) => c.notesStartMs <= c.notesEndMs);
  assert.equal(notes[0].notesStartMs, start.getTime());
  assert.equal(notes.at(-1).notesEndMs, end.getTime());
  for (let i = 1; i < notes.length; i++) assert.equal(notes[i].notesStartMs, notes[i - 1].notesEndMs + 1);
});

test("every boundary is a week start (no overtime week is split), 4 weeks apart", () => {
  const { weekStart, start, end, wideStart, wideEnd } = setup();
  const chunks = reportChunks(weekStart, wideStart, wideEnd, "2026-08-30", "2026-12-02", start, end);
  for (const c of chunks.slice(1)) {
    const b = new Date(c.startMs);
    assert.equal(b.getDay(), 1, `boundary ${b} is a Monday`);
    assert.equal(b.getHours(), 0);
    // 4 weeks apart in calendar days (DST-proof: compare local dates).
    const days = Math.round((b.getTime() - weekStart.getTime()) / DAY_MS);
    assert.equal(days % 28, 0);
  }
  // Across the November DST change the boundary is still local midnight.
  assert.ok(chunks.some((c) => new Date(c.startMs).getMonth() === 10));
});

test("approvals cutover later than a chunk = that chunk asks for an empty date range", () => {
  const { weekStart, start, end, wideStart, wideEnd } = setup();
  const chunks = reportChunks(weekStart, wideStart, wideEnd, "2026-10-01", "2026-12-02", start, end);
  assert.equal(chunks[0].startDate, "2026-10-01");
  assert.ok(chunks[0].startDate > chunks[0].endDate);
  const covered = chunks.filter((c) => c.startDate <= c.endDate);
  assert.equal(covered[0].startDate, "2026-10-01");
});

test("mergeShiftData: union by id, overtime merged, same shape", () => {
  const doc = (id, v) => ({ id, data: () => ({ v }) });
  const empty = { clockEvents: [], approvals: [], siteExits: [], shiftNotes: [], overrideEvents: [], tipEdits: [], statusEdits: [], overtime: {}, overview: null, scheduleSessions: [] };
  const a = { ...empty, clockEvents: [doc("e1", 1), doc("e2", 2)], approvals: [doc("a1", 1)], overtime: { a1: { overtimeChanged: null, weekWorkedMinutesThrough: 5 } } };
  const b = { ...empty, clockEvents: [doc("e2", 2), doc("e3", 3)], approvals: [doc("a2", 2)], overtime: { a2: { overtimeChanged: null, weekWorkedMinutesThrough: 7 } } };
  const m = mergeShiftData([a, b]);
  assert.deepEqual(m.clockEvents.map((x) => x.id), ["e1", "e2", "e3"]);
  assert.deepEqual(m.approvals.map((x) => x.id), ["a1", "a2"]);
  assert.deepEqual(Object.keys(m.overtime).sort(), ["a1", "a2"]);
  assert.equal(m.overview, null);
});
