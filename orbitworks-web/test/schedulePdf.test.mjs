// Scheduling V1 Step 8 - lib/schedulePdf.ts (what goes in the PDFs) and
// lib/schedulePdfPages.ts (page breaks). Plain Node.
// Run via: node --test test/schedulePdf.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { buildEmployeePdf, buildLocationPdf, emptyText, employeeOptions, locationOptions, pdfFileName, toAscii } = await import(
  "../lib/schedulePdf.ts"
);
const { planPages } = await import("../lib/schedulePdfPages.ts");

const H = (h, m = 0) => h * 60 + m;
const E = (id, name, jobId = null, extra = {}) => ({ id, name, active: true, assignedSiteIds: [], jobId, ...extra });
const S = (employeeId, siteId, day, start, end, extra = {}) => ({ employeeId, siteId, jobId: null, day, start, end, breakMin: 0, ...extra });
const JOBS = { bar: "Bartender", cook: "Cook", srv: "Server" };
const base = (over = {}) => ({
  weekStart: "2026-11-30", // Monday
  shifts: [],
  employees: [E("ana", "Ana Reyes", "bar"), E("luis", "Luis Peña", "cook"), E("zoe", "Zoe Tate"), E("ben", "Ben Ash", "bar")],
  sites: [
    { id: "A", name: "Gilded Oyster", active: true },
    { id: "B", name: "Harbor House", active: true },
    { id: "C", name: "Old Pier", active: false },
  ],
  jobName: (id) => JOBS[id],
  companyName: "Crescent Krewe",
  timeZone: "America/Chicago",
  nowMs: Date.UTC(2026, 10, 30, 18),
  ...over,
});
const bar = { jobId: "bar" };
const rowOf = (pdf, name) => pdf.rows.find((r) => r.kind === "row" && r.cells[0] === name);
const total = (pdf) => pdf.rows.at(-1).cells;
const names = (pdf) => pdf.rows.filter((r) => r.kind === "row").map((r) => r.cells[0]);
const strings = (pdf) => [
  pdf.fileName,
  ...pdf.left,
  ...pdf.right,
  ...pdf.columns,
  pdf.note ?? "",
  ...pdf.rows.flatMap((r) => (r.kind === "group" ? [r.text] : r.cells)).flatMap((c) => c.split("\n")),
];

// ---- location ----

test("location: only people and shifts at that location, this week only", () => {
  const pdf = buildLocationPdf(
    base({
      shifts: [
        S("ana", "A", "2026-11-30", H(9), H(17), bar),
        S("ana", "B", "2026-12-01", H(9), H(17), bar),
        S("luis", "B", "2026-11-30", H(9), H(17), { jobId: "cook" }),
        S("ben", "A", "2026-11-29", H(9), H(17), bar), // previous week
        S("ben", "A", "2026-12-07", H(9), H(17), bar), // next week
        S("gone", "A", "2026-11-30", H(9), H(17)), // deleted employee
      ],
    }),
    "A"
  );
  assert.deepEqual(names(pdf), ["Ana Reyes"]);
  assert.deepEqual(rowOf(pdf, "Ana Reyes").cells, ["Ana Reyes", "9a-5p", "", "", "", "", "", "", "8 h"]);
  assert.deepEqual(total(pdf), ["Total", "8 h", "0 h", "0 h", "0 h", "0 h", "0 h", "0 h", "8 h"]);
  assert.equal(pdf.orientation, "landscape");
  assert.deepEqual(pdf.left, ["Gilded Oyster", "Week of Nov 30 - Dec 6, 2026"]);
  assert.deepEqual(pdf.right, ["Crescent Krewe", "Printed: Nov 30, 2026"]);
  assert.equal(pdf.fileName, "Gilded-Oyster_week-of_Nov-30.pdf");
});

test("location: groups alphabetical, Other last, names A-Z", () => {
  const day = "2026-11-30";
  const pdf = buildLocationPdf(
    base({
      shifts: ["zoe", "luis", "ben", "ana"].map((id) =>
        S(id, "A", day, H(9), H(17), { jobId: { ana: "bar", ben: "bar", luis: "cook", zoe: null }[id] })
      ),
    }),
    "A"
  );
  assert.deepEqual(
    pdf.rows.map((r) => (r.kind === "group" ? `[${r.text}]` : r.cells[0])),
    ["[Bartender]", "Ana Reyes", "Ben Ash", "[Cook]", "Luis Pena", "[Other]", "Zoe Tate", "Total"]
  );
});

test("location: columns start on the week's first day (Monday, Sunday)", () => {
  const mon = buildLocationPdf(base(), "A").columns;
  assert.deepEqual(mon, ["Employee", "Mon Nov 30", "Tue Dec 1", "Wed Dec 2", "Thu Dec 3", "Fri Dec 4", "Sat Dec 5", "Sun Dec 6", "Hours"]);
  const sun = buildLocationPdf(base({ weekStart: "2026-11-29", shifts: [S("ana", "A", "2026-11-29", H(9), H(17), bar)] }), "A");
  assert.equal(sun.columns[1], "Sun Nov 29");
  assert.equal(sun.columns[7], "Sat Dec 5");
  assert.equal(rowOf(sun, "Ana Reyes").cells[1], "9a-5p");
  assert.equal(sun.fileName, "Gilded-Oyster_week-of_Nov-29.pdf");
});

test("location: overnight belongs to its start day", () => {
  const pdf = buildLocationPdf(
    base({
      shifts: [
        S("ana", "A", "2026-12-06", H(20), H(28), { ...bar, breakMin: 30 }), // last day, ends next week
        S("ben", "A", "2026-11-29", H(20), H(28), bar), // starts last week, ends this one
        S("luis", "A", "2026-11-30", H(16), H(24), { jobId: "cook" }), // ends at midnight
      ],
    }),
    "A"
  );
  assert.deepEqual(names(pdf), ["Ana Reyes", "Luis Pena"]);
  assert.equal(rowOf(pdf, "Ana Reyes").cells[7], "8p-4a\n(next day)\n30m break");
  assert.equal(rowOf(pdf, "Ana Reyes").cells[8], "7.5 h");
  assert.equal(rowOf(pdf, "Luis Pena").cells[1], "4p-12a"); // same rule as the chips
});

test("location: split shift in one cell by start; breaks and other jobs", () => {
  const d = "2026-11-30";
  const pdf = buildLocationPdf(
    base({
      shifts: [
        S("luis", "A", d, H(17), H(22), { jobId: "srv", breakMin: 90 }),
        S("luis", "A", d, H(9), H(14), { jobId: "cook" }),
        S("ana", "A", d, H(9), H(12), { jobId: null }),
        S("ben", "A", d, H(9), H(12), { jobId: "deleted" }),
        S("zoe", "A", d, H(9), H(12), { jobId: "srv" }),
        S("zoe", "A", "2026-12-01", H(9), H(12)),
      ],
    }),
    "A"
  );
  assert.equal(rowOf(pdf, "Luis Pena").cells[1], "9a-2p\n5p-10p\n1.5h break\nas Server");
  assert.equal(rowOf(pdf, "Luis Pena").cells[8], "8.5 h");
  assert.equal(rowOf(pdf, "Ana Reyes").cells[1], "9a-12p\nas Custom rate");
  assert.equal(rowOf(pdf, "Ben Ash").cells[1], "9a-12p\nas Unknown job");
  assert.equal(rowOf(pdf, "Zoe Tate").cells[1], "9a-12p\nas Server");
  assert.equal(rowOf(pdf, "Zoe Tate").cells[2], "9a-12p");
});

test("location: different people are never merged; one person's overlap counts once", () => {
  const d = "2026-11-30";
  const pdf = buildLocationPdf(
    base({
      shifts: [
        S("ana", "A", d, H(9), H(17), bar),
        S("ben", "A", d, H(9), H(17), bar),
        S("luis", "A", d, H(9), H(13), { jobId: "cook" }),
        S("luis", "A", d, H(12), H(15), { jobId: "cook" }), // 9-15 = 6 h
        S("luis", "B", d, H(15), H(20), { jobId: "cook" }), // other location
      ],
    }),
    "A"
  );
  assert.equal(rowOf(pdf, "Luis Pena").cells[8], "6 h");
  assert.deepEqual(total(pdf), ["Total", "22 h", "0 h", "0 h", "0 h", "0 h", "0 h", "0 h", "22 h"]);
  assert.equal(pdf.note, null);
});

test("location: overnight overlapping the next day - week total once, with a note", () => {
  const pdf = buildLocationPdf(
    base({ shifts: [S("ana", "A", "2026-11-30", H(20), H(30), bar), S("ana", "A", "2026-12-01", H(5), H(13), bar)] }),
    "A"
  );
  assert.deepEqual(total(pdf).slice(1, 3), ["10 h", "8 h"]);
  assert.equal(total(pdf)[8], "17 h");
  assert.match(pdf.note, /day totals add up to more than the week total/);
});

test("location: inactive employee and inactive site still print; unknown site and empty week don't break", () => {
  const employees = [E("ana", "Ana Reyes", "bar", { active: false })];
  const pdf = buildLocationPdf(base({ employees, shifts: [S("ana", "C", "2026-11-30", H(9), H(17), bar)] }), "C");
  assert.deepEqual(names(pdf), ["Ana Reyes"]);
  assert.equal(pdf.left[0], "Old Pier");
  const empty = buildLocationPdf(base(), "nope");
  assert.equal(empty.left[0], "Unknown site");
  assert.deepEqual(empty.rows.length, 1);
  assert.equal(total(empty)[8], "0 h");
});

// ---- employee ----

test("employee: every day, Off days, split shift, two locations counted once", () => {
  const pdf = buildEmployeePdf(
    base({
      shifts: [
        S("ana", "A", "2026-11-30", H(17), H(26), { ...bar, breakMin: 30 }),
        S("ana", "B", "2026-12-03", H(12), H(18), { jobId: "srv", breakMin: 30 }),
        S("ana", "A", "2026-12-03", H(10), H(14), bar),
        S("ana", "A", "2026-12-04", H(17), H(21), bar),
        S("ana", "A", "2026-12-04", H(9), H(13), bar),
        S("ana", "A", "2026-12-07", H(9), H(13), bar), // next week
        S("ana", "A", "2026-11-29", H(9), H(13), bar), // previous week
        S("ben", "A", "2026-12-01", H(9), H(13), bar),
      ],
    }),
    "ana"
  );
  assert.deepEqual(pdf.rows.map((r) => r.cells), [
    ["Mon, Nov 30", "Gilded Oyster", "Bartender", "5:00 PM", "2:00 AM (next day)", "30m", "8.5 h"],
    ["Tue, Dec 1", "Off", "", "", "", "", ""],
    ["Wed, Dec 2", "Off", "", "", "", "", ""],
    ["Thu, Dec 3", "Gilded Oyster", "Bartender", "10:00 AM", "2:00 PM", "None", "4 h"],
    ["Thu, Dec 3", "Harbor House", "as Server", "12:00 PM", "6:00 PM", "30m", "5.5 h"],
    ["Fri, Dec 4", "Gilded Oyster", "Bartender", "9:00 AM", "1:00 PM", "None", "4 h"],
    ["Fri, Dec 4", "Gilded Oyster", "Bartender", "5:00 PM", "9:00 PM", "None", "4 h"],
    ["Sat, Dec 5", "Off", "", "", "", "", ""],
    ["Sun, Dec 6", "Off", "", "", "", "", ""],
    ["Total", "", "", "", "", "", "24 h"], // rows add up to 26 h
  ]);
  assert.match(pdf.note, /rows add up to more than the total/);
  assert.equal(pdf.orientation, "portrait");
  assert.deepEqual(pdf.left, ["Ana Reyes", "Bartender", "Week of Nov 30 - Dec 6, 2026"]);
  assert.equal(pdf.fileName, "Ana-Reyes_week-of_Nov-30.pdf");
});

test("employee: no overlap = no note; week starting Sunday", () => {
  const pdf = buildEmployeePdf(base({ weekStart: "2026-11-29", shifts: [S("ana", "A", "2026-11-29", H(9), H(13), bar)] }), "ana");
  assert.equal(pdf.note, null);
  assert.equal(pdf.rows[0].cells[0], "Sun, Nov 29");
  assert.equal(pdf.rows[6].cells[0], "Sat, Dec 5");
});

test("employee: no title, custom rate, typed title, unknown job / site, inactive, every break label", () => {
  const d = "2026-11-30";
  const one = (employee, shift) => {
    const pdf = buildEmployeePdf(base({ employees: [employee], shifts: [shift] }), employee.id);
    return { pdf, cells: pdf.rows[0].cells };
  };
  const none = one(E("x", "X"), S("x", "A", d, 0, 60));
  assert.equal(none.cells[2], "-");
  assert.deepEqual(none.pdf.left, ["X", "Week of Nov 30 - Dec 6, 2026"]);
  assert.equal(one(E("x", "X"), S("x", "A", d, 0, 60, { jobId: "srv" })).cells[2], "as Server");
  assert.equal(one(E("x", "X", "bar"), S("x", "A", d, 0, 60)).cells[2], "as Custom rate");
  assert.equal(one(E("x", "X", null, { jobTitle: "Helper" }), S("x", "A", d, 0, 60)).cells[2], "Helper");
  const odd = one(E("x", "X", "bar", { active: false }), S("x", "zz", d, 0, 60, { jobId: "zz" })).cells;
  assert.deepEqual(odd.slice(1, 3), ["Unknown site", "as Unknown job"]);
  for (const [breakMin, label] of [[0, "None"], [15, "15m"], [30, "30m"], [45, "45m"], [60, "1h"], [90, "1.5h"], [120, "2h"]]) {
    assert.equal(one(E("x", "X"), S("x", "A", d, H(8), H(16), { breakMin })).cells[5], label);
  }
});

test("employee: empty week = seven Off rows", () => {
  const pdf = buildEmployeePdf(base(), "ana");
  assert.equal(pdf.rows.filter((r) => r.cells[1] === "Off").length, 7);
  assert.equal(total(pdf)[6], "0 h");
});

test("printed date is the company's day, near midnight", () => {
  const at = (nowMs, timeZone) => buildEmployeePdf(base({ nowMs, timeZone }), "ana").right[1];
  const t = Date.UTC(2026, 11, 1, 5, 59); // Nov 30 11:59 PM in Chicago
  assert.equal(at(t, "America/Chicago"), "Printed: Nov 30, 2026");
  assert.equal(at(t + 60_000, "America/Chicago"), "Printed: Dec 1, 2026");
  assert.equal(at(t, "Asia/Tokyo"), "Printed: Dec 1, 2026");
});

test("no company name = only the printed date", () => {
  assert.deepEqual(buildEmployeePdf(base({ companyName: null }), "ana").right, ["Printed: Nov 30, 2026"]);
});

// ---- modal ----

test("pickers: active sites + sites with shifts; people with shifts; kept ones", () => {
  const input = base({ shifts: [S("zoe", "C", "2026-11-30", 0, 60), S("ana", "A", "2026-11-30", 0, 60), S("ben", "A", "2026-12-07", 0, 60)] });
  assert.deepEqual(locationOptions(input).map((o) => o.name), ["Gilded Oyster", "Harbor House", "Old Pier"]);
  assert.deepEqual(locationOptions(base()).map((o) => o.name), ["Gilded Oyster", "Harbor House"]);
  assert.deepEqual(locationOptions(base(), ["C"]).map((o) => o.name), ["Gilded Oyster", "Harbor House", "Old Pier"]);
  assert.deepEqual(employeeOptions(input).map((o) => o.name), ["Ana Reyes", "Zoe Tate"]);
  assert.deepEqual(employeeOptions(input, ["ben", ""]).map((o) => o.name), ["Ana Reyes", "Ben Ash", "Zoe Tate"]);
  // A deleted site can't be picked.
  assert.equal(locationOptions(base({ shifts: [S("ana", "gone", "2026-11-30", 0, 60)] })).length, 2);
});

test("empty texts", () => {
  const input = base({ shifts: [S("ana", "A", "2026-11-30", 0, 60)] });
  assert.equal(emptyText(input, "location", "A"), "");
  assert.equal(emptyText(input, "location", "B"), "No one is scheduled at Harbor House this week");
  assert.equal(emptyText(input, "location", ""), "");
  assert.equal(emptyText(input, "employee", "ana"), "");
  assert.equal(emptyText(input, "employee", "ben"), "Ben Ash has no shifts this week");
  assert.equal(emptyText(input, "employee", ""), "");
  assert.equal(emptyText(base(), "employee", ""), "No one is scheduled this week");
  assert.equal(emptyText(base(), "employee", "ben"), "Ben Ash has no shifts this week");
});

// ---- ASCII + file names ----

test("toAscii", () => {
  for (const [from, to] of [
    ["Peña", "Pena"],
    ["Peña", "Pena"],
    ["O’Neill “Bo”", "O'Neill \"Bo\""],
    ["9–5 — x…", "9-5 - x..."],
    ["Søren Łukasz Straße Ægir cœur", "Soren Lukasz Strasse AEgir coeur"],
    ["Đorđe Ðð Þþ ı", "Dorde Dd Thth i"],
    ["a b c\td\ne", "a b c d e"],
    ["李明", "??"],
    ["한", "?"], // Hangul: one letter, one "?"
    ["Café \u{1F354}", "Cafe ?"],
    ["a​b", "ab"],
    ["• → x", "? ? x"],
    ["plain ~ text", "plain ~ text"],
  ]) {
    assert.equal(toAscii(from), to);
  }
});

test("no built string has a character outside 0x20-0x7E", () => {
  const input = base({
    employees: [
      E("a", "José 李明 – “Pepé”", "j"),
      E("b", "Ольга \u{1F600}"),
      E("c", "Zoë Ł", null, { jobTitle: "Som’lier" }),
    ],
    sites: [{ id: "A", name: "Café 東京", active: true }],
    jobName: (id) => (id === "j" ? "Maître d’hôtel" : "Équipe →"),
    companyName: "Crescent™ Krewe…",
    shifts: ["a", "b", "c"].flatMap((id) => [
      S(id, "A", "2026-11-30", H(20), H(28), { jobId: "other", breakMin: 30 }),
      S(id, "A", "2026-12-01", H(1), H(9)),
    ]),
  });
  for (const pdf of [buildLocationPdf(input, "A"), ...["a", "b", "c"].map((id) => buildEmployeePdf(input, id))]) {
    for (const s of strings(pdf)) assert.match(s, /^[\x20-\x7E]*$/);
  }
});

test("no pay in a PDF", () => {
  const employees = [E("ana", "Ana Reyes", null, { hourlyRate: 23.5 })];
  const input = base({ employees, shifts: [S("ana", "A", "2026-11-30", 0, 60, bar)] });
  for (const pdf of [buildLocationPdf(input, "A"), buildEmployeePdf(input, "ana")]) {
    for (const s of strings(pdf)) assert.doesNotMatch(s, /\$|23\.5/);
  }
});

test("file names", () => {
  const f = (name, fallback = "employee") => pdfFileName(name, "2026-11-30", fallback);
  assert.equal(f("Luis Peña"), "Luis-Pena_week-of_Nov-30.pdf");
  assert.equal(f('A/B\\C: <"x"> | y?*'), "ABC-x-y_week-of_Nov-30.pdf");
  assert.equal(f("李明"), "employee_week-of_Nov-30.pdf");
  assert.equal(f("東京", "location"), "location_week-of_Nov-30.pdf");
  assert.equal(f(""), "employee_week-of_Nov-30.pdf");
  assert.equal(f(" ..Bo  -  Jr.. "), "Bo-Jr_week-of_Nov-30.pdf");
  assert.equal(f("x".repeat(300)), `${"x".repeat(60)}_week-of_Nov-30.pdf`);
  assert.equal(pdfFileName("A", "2026-12-06", "x"), "A_week-of_Dec-6.pdf");
});

// ---- page breaks ----

const g = (text) => ({ kind: "group", text });
const r = (t) => ({ kind: "row", cells: [t] });
const T = { kind: "total", cells: ["Total"] };
const show = (pages) => pages.map((p) => p.map((x) => (x.kind === "group" ? `[${x.text}]` : x.cells[0])));

test("pages: a title is never left alone; a group that goes on says (cont.)", () => {
  const rows = [g("A"), r("a1"), r("a2"), g("B"), r("b1"), r("b2"), r("b3"), r("b4"), T];
  assert.deepEqual(show(planPages(rows, rows.map(() => 10), 40)), [
    ["[A]", "a1", "a2"], // [B] would fit, b1 wouldn't
    ["[B]", "b1", "b2", "b3"],
    ["[B (cont.)]", "b4", "Total"],
  ]);
});

test("pages: exact fit, total alone needs no title, empty list", () => {
  const rows = [g("A"), r("a1"), T];
  assert.deepEqual(show(planPages(rows, [10, 10, 10], 30)), [["[A]", "a1", "Total"]]);
  assert.deepEqual(show(planPages(rows, [10, 10, 10], 20)), [["[A]", "a1"], ["Total"]]);
  assert.deepEqual(planPages([], [], 20), []);
});

test("pages: a row taller than a page is kept, nothing is lost or repeated", () => {
  const rows = [g("A"), r("a1"), r("huge"), r("a3"), T];
  const pages = show(planPages(rows, [10, 10, 100, 10, 10], 40));
  assert.deepEqual(pages, [["[A]", "a1"], ["[A (cont.)]", "huge"], ["[A (cont.)]", "a3", "Total"]]);
});
