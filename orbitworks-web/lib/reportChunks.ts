import type { DocLike, ShiftDataResult } from "@/lib/shiftData";

// Audit 12/02: a restricted admin's long Reports range is loaded in chunks
// of whole overtime weeks (lib/hooks/useReports.ts), one call at a time,
// instead of one call holding months of events.

export const REPORT_CHUNK_WEEKS = 4;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type ReportChunk = {
  // Clock events + approvals + overtime (inclusive ms range).
  startMs: number;
  endMs: number;
  // Approvals by date key (inclusive).
  startDate: string;
  endDate: string;
  // Notes / site exits: the report range part inside this chunk (inclusive);
  // notesStartMs > notesEndMs = none in this chunk.
  notesStartMs: number;
  notesEndMs: number;
};

const dateKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function addDays(d: Date, days: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + days); // local days (DST-safe)
  return out;
}

// weekStart: local midnight starting the overtime week of the report's first
// day. Chunks: [wideStart, weekStart + 4 weeks), then every 4 weeks, the
// last one ending at wideEnd. Boundaries are always a week start, so no
// overtime week is split. Together the chunks cover exactly what one call
// would: events [wideStart, wideEnd], approvals [approvalsStart, endDate],
// notes / exits [start, end] - with no overlap.
export function reportChunks(
  weekStart: Date,
  wideStart: Date,
  wideEnd: Date,
  approvalsStart: string,
  endDate: string,
  start: Date,
  end: Date,
  chunkWeeks: number = REPORT_CHUNK_WEEKS
): ReportChunk[] {
  const chunks: ReportChunk[] = [];
  let from = wideStart;
  let fromKey = approvalsStart;
  for (let k = 1; ; k++) {
    const boundary = addDays(weekStart, 7 * chunkWeeks * k);
    const last = boundary.getTime() > wideEnd.getTime();
    const endMs = last ? wideEnd.getTime() : boundary.getTime() - 1;
    const chunkEndDate = last ? endDate : dateKey(addDays(boundary, -1));
    chunks.push({
      startMs: from.getTime(),
      endMs,
      startDate: fromKey,
      endDate: chunkEndDate,
      notesStartMs: Math.max(start.getTime(), from.getTime()),
      notesEndMs: Math.min(end.getTime(), endMs),
    });
    if (last) break;
    from = boundary;
    fromKey = dateKey(boundary) > approvalsStart ? dateKey(boundary) : approvalsStart;
  }
  return chunks;
}

function uniqueById(lists: DocLike[][]): DocLike[] {
  const seen = new Set<string>();
  const out: DocLike[] = [];
  for (const list of lists) {
    for (const d of list) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      out.push(d);
    }
  }
  return out;
}

// Chunk results -> one result, same shape as a single call.
export function mergeShiftData(parts: ShiftDataResult[]): ShiftDataResult {
  return {
    clockEvents: uniqueById(parts.map((p) => p.clockEvents)),
    approvals: uniqueById(parts.map((p) => p.approvals)),
    siteExits: uniqueById(parts.map((p) => p.siteExits)),
    shiftNotes: uniqueById(parts.map((p) => p.shiftNotes)),
    overrideEvents: uniqueById(parts.map((p) => p.overrideEvents)),
    tipEdits: uniqueById(parts.map((p) => p.tipEdits)),
    statusEdits: uniqueById(parts.map((p) => p.statusEdits)),
    overtime: Object.assign({}, ...parts.map((p) => p.overtime)),
    overview: null,
    scheduleSessions: parts.flatMap((p) => p.scheduleSessions),
  };
}
