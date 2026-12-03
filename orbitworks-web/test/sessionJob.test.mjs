// Scheduling V1 Step 6 - readers: a session's job = approved job -> (pending)
// kept job -> scheduledJobId -> main job (lib/sessionJob.ts), and what Reports /
// exports pay with it. Plain Node, no emulator.
// Run via: node --test test/sessionJob.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { pickedSessionJobId, resolveSessionJobId, fillSessionJobIds } = await import("../lib/sessionJob.ts");
const { buildOvertimeReportRows } = await import("../lib/reportOvertime.ts");
const { buildDailyBreakdownRows, computeEmployeeRoundedTotals } = await import("../lib/reportDailyBreakdown.ts");
const { toPayrollCsv } = await import("../lib/reportUtils.ts");

const has = (id) => ["main", "foreman", "driver"].includes(id);

test("resolver: approved -> its job (null = main, scheduled ignored); pending -> kept job -> scheduled -> main", () => {
  // Approved: the frozen job, never the scheduled one.
  assert.equal(pickedSessionJobId({ status: "approved", jobId: "driver" }, "foreman"), "driver");
  assert.equal(pickedSessionJobId({ status: "approved", jobId: null }, "foreman"), null);
  assert.equal(pickedSessionJobId({ status: "approved" }, "foreman"), null);
  // Pending: a job kept on the doc (incl. null = main) wins over the shift's.
  assert.equal(pickedSessionJobId({ status: "pending", jobId: "driver" }, "foreman"), "driver");
  assert.equal(pickedSessionJobId({ status: "pending", jobId: null }, "foreman"), null);
  // Pending with no job field / no doc -> the shift's job.
  assert.equal(pickedSessionJobId({ status: "pending" }, "foreman"), "foreman");
  assert.equal(pickedSessionJobId(undefined, "foreman"), "foreman");
  assert.equal(pickedSessionJobId(undefined, null), null);
  assert.equal(pickedSessionJobId(undefined, undefined), null);
  // Existence check -> main job (or none).
  assert.equal(resolveSessionJobId(undefined, "foreman", "main", has), "foreman");
  assert.equal(resolveSessionJobId(undefined, "gone", "main", has), "main");
  assert.equal(resolveSessionJobId(undefined, null, "main", has), "main");
  assert.equal(resolveSessionJobId(undefined, null, null, has), null);
  assert.equal(resolveSessionJobId({ status: "approved", jobId: null }, "foreman", "main", has), "main");
});

test("fillSessionJobIds: per clock-in map (absent = main), explicit null pick removes an old entry", () => {
  const m = new Map([["c", "driver"]]);
  fillSessionJobIds(
    m,
    [
      { id: "a", type: "in", scheduledJobId: "foreman" },
      { id: "b", type: "in", scheduledJobId: "foreman" },
      { id: "c", type: "in", scheduledJobId: "foreman" },
      { id: "d", type: "in" },
      { id: "a-out", type: "out", scheduledJobId: "foreman" },
    ],
    new Map([
      ["b", { status: "approved", jobId: "driver" }],
      ["c", { status: "pending", jobId: null }],
    ])
  );
  assert.deepEqual([...m].sort(), [["a", "foreman"], ["b", "driver"]]);
});

// ---- Reports / exports, Overtime ON (lib/reportOvertime.ts) ----
const ct = (day, hour, minute = 0) => Date.UTC(2026, 10, day, hour + 6, minute);
const JOBS = new Map([
  ["main", { id: "main", name: "Laborer", hourlyRate: 20, active: true }],
  ["foreman", { id: "foreman", name: "Foreman", hourlyRate: 30, active: true }],
  ["driver", { id: "driver", name: "Driver", hourlyRate: 25, active: true }],
]);
const EMP = new Map([["juan", { name: "Juan", defaultJobId: "main", customRate: null, isSubcontractor: false, subcontractorName: null }]]);
const SETTINGS = {
  enabled: true,
  weeklyThresholdHours: 40,
  dailyThresholdHours: 8,
  weekStartsOn: 1,
  multiplier: 1.5,
  roundOvertimeMinutes: 0,
  automaticBreakMinutes: 0,
  minimumShiftHours: 0,
  timeZone: "America/Chicago",
};

test("Reports (Overtime ON): a pending session with a scheduled job pays that job's rate; approved keeps its frozen job", () => {
  const shifts = [
    { id: "pend", employeeId: "juan", startMs: ct(9, 8), endMs: ct(9, 12), breakMs: 0 },
    { id: "appr", employeeId: "juan", startMs: ct(10, 8), endMs: ct(10, 12), breakMs: 0 },
    { id: "none", employeeId: "juan", startMs: ct(11, 8), endMs: ct(11, 12), breakMs: 0 },
  ];
  const jobIdByClockInId = new Map();
  fillSessionJobIds(
    jobIdByClockInId,
    [
      { id: "pend", type: "in", scheduledJobId: "foreman" },
      // Approved as Driver; its shift's job later changed to Foreman.
      { id: "appr", type: "in", scheduledJobId: "foreman" },
      { id: "none", type: "in" },
    ],
    new Map([
      ["pend", { status: "pending" }],
      ["appr", { status: "approved", jobId: "driver" }],
      ["none", { status: "pending" }],
    ])
  );
  const rows = buildOvertimeReportRows({
    shifts,
    employees: EMP,
    jobs: JOBS,
    jobIdByClockInId,
    autoBreakByClockInId: new Map(),
    settings: SETTINGS,
    roundDailyMinutes: 0,
    startDate: "2026-11-09",
    endDate: "2026-11-15",
  });
  const by = Object.fromEntries(rows.map((r) => [r.date, r]));
  assert.deepEqual([by["2026-11-09"].jobId, by["2026-11-09"].rate, by["2026-11-09"].pay], ["foreman", 30, 120]);
  assert.deepEqual([by["2026-11-10"].jobId, by["2026-11-10"].rate, by["2026-11-10"].pay], ["driver", 25, 100]);
  assert.deepEqual([by["2026-11-11"].jobId, by["2026-11-11"].rate, by["2026-11-11"].pay], ["main", 20, 80]);
});

// ---- Overtime OFF: Daily breakdown + Payroll CSV (W9) ----
const SUMMARY = [{ employeeId: "juan", employeeName: "Juan", totalHours: 24, totalBreakHours: 0, sessionCount: 3, openSessions: 0, hourlyRate: 20, estimatedPay: 480, tips: 0, jobId: "main" }];
const DJOBS = [...JOBS.values()];

test("Overtime OFF daily breakdown: scheduled-job day, approved-job day and plain day each pay their own rate; on-screen pick still wins", () => {
  const hours = new Map([["juan__2026-11-09", 8], ["juan__2026-11-10", 8], ["juan__2026-11-11", 8]]);
  // useReports approvedJobIdByEmployeeDay: Nov 9 = pending session voting its
  // shift's job, Nov 10 = an approved Driver session, Nov 11 = no vote.
  const dayJobs = new Map([["juan__2026-11-09", "foreman"], ["juan__2026-11-10", "driver"]]);
  const rows = buildDailyBreakdownRows(SUMMARY, hours, new Map(), DJOBS, {}, 0, new Map(), dayJobs);
  const by = Object.fromEntries(rows.map((r) => [r.date, r]));
  assert.deepEqual([by["2026-11-09"].jobLabel, by["2026-11-09"].rate, by["2026-11-09"].pay], ["Foreman", 30, 240]);
  assert.deepEqual([by["2026-11-10"].jobLabel, by["2026-11-10"].rate, by["2026-11-10"].pay], ["Driver", 25, 200]);
  assert.deepEqual([by["2026-11-11"].jobLabel, by["2026-11-11"].rate, by["2026-11-11"].pay], ["Laborer", 20, 160]);
  // The Reports page's own job pick for a day still overrides it.
  const picked = buildDailyBreakdownRows(SUMMARY, hours, new Map(), DJOBS, { "juan__2026-11-09": "main" }, 0, new Map(), dayJobs);
  assert.equal(picked.find((r) => r.date === "2026-11-09").rate, 20);
  // No day jobs passed = exactly the old behavior (main rate everywhere).
  const old = buildDailyBreakdownRows(SUMMARY, hours, new Map(), DJOBS, {}, 0);
  assert.deepEqual(old.map((r) => r.rate), [20, 20, 20]);

  // Payroll CSV (Overtime OFF): daily rows + the employee's Estimated Pay follow.
  const totals = computeEmployeeRoundedTotals(rows, 0);
  const lines = toPayrollCsv(SUMMARY, "2026-11-09", "2026-11-15", rows, totals).split("\n");
  assert.ok(lines.some((l) => l.includes('"Foreman","30.00"') && l.includes('"240.00"')), "Foreman day in CSV");
  assert.ok(lines.some((l) => l.includes('"Driver","25.00"') && l.includes('"200.00"')), "Driver day in CSV");
  assert.ok(lines.some((l) => l.includes('"Laborer","20.00"') && l.includes('"160.00"')), "main job day in CSV");
  assert.ok(lines[2].includes('"600.00"'), `summary pay 240 + 200 + 160: ${lines[2]}`);
});
