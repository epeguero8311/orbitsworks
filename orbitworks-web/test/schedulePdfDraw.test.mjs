// Scheduling V1 Step 8 - smoke test: lib/schedulePdfDraw.ts with the real
// jsPDF + autotable. Plain Node. Run via: node --test test/schedulePdfDraw.test.mjs
import "./helpers/aliasHooks.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { buildEmployeePdf, buildLocationPdf } = await import("../lib/schedulePdf.ts");
const { renderSchedulePdf } = await import("../lib/schedulePdfDraw.ts");

const JOBS = ["Bartender", "Busser", "Cook", "Dishwasher", "Host", "Server"];
const people = Array.from({ length: 300 }, (_, i) => ({
  id: `e${i}`,
  name: `Person Number${String(i).padStart(3, "0")}`,
  active: true,
  assignedSiteIds: [],
  jobId: JOBS[i % JOBS.length],
}));
const days = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
const input = {
  weekStart: "2026-11-30",
  employees: people,
  // Rows of different heights: some split shifts, some other jobs.
  shifts: people.flatMap((p, i) =>
    days.flatMap((day, d) => [
      { employeeId: p.id, siteId: "A", jobId: (i + d) % 5 ? p.jobId : "Server", day, start: 540, end: 840, breakMin: i % 2 ? 30 : 0 },
      ...((i + d) % 7 ? [] : [{ employeeId: p.id, siteId: "A", jobId: p.jobId, day, start: 1020, end: 1560, breakMin: 30 }]),
    ])
  ),
  sites: [{ id: "A", name: "Gilded Oyster", active: true }],
  jobName: (id) => id,
  companyName: "Crescent Krewe",
  timeZone: "America/Chicago",
  nowMs: Date.UTC(2026, 10, 30, 18),
};

// The strings drawn on each page, in order.
const pageTexts = (doc) =>
  doc.internal.pages.slice(1).map((ops) => [...ops.join("\n").matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1].replace(/\\(.)/g, "$1")));

test("300 people: several pages, header on each, Page 1 of N, no lone title, everyone once", async () => {
  const doc = await renderSchedulePdf(buildLocationPdf(input, "A"));
  const n = doc.getNumberOfPages();
  assert.ok(n > 5, `${n} pages`);
  assert.equal(Math.round(doc.internal.pageSize.getWidth()), 792);
  const pages = pageTexts(doc);
  const titles = new Set([...JOBS, ...JOBS.map((j) => `${j} (cont.)`)]);
  const seen = [];
  pages.forEach((texts, i) => {
    for (const t of ["Gilded Oyster", "Week of Nov 30 - Dec 6, 2026", "Crescent Krewe", "Employee", "Mon Nov 30", "Hours", `Page ${i + 1} of ${n}`]) {
      assert.equal(texts.filter((x) => x === t).length, 1, `page ${i + 1}: ${t}`);
    }
    const body = texts.slice(0, texts.indexOf("Gilded Oyster")); // header + footer are drawn last
    assert.ok(!titles.has(body.at(-1)), `page ${i + 1} ends with a title`);
    if (i < n - 1 || body.some((t) => /Person/.test(t))) assert.ok(titles.has(body[9]), `page ${i + 1} starts with a title, got ${body[9]}`);
    seen.push(...body.filter((t) => /^Person/.test(t)));
  });
  assert.equal(new Set(seen).size, 300);
  assert.equal(seen.length, 300); // no name printed twice = no row split across pages
  assert.equal(pages.flat().filter((t) => t === "Total").length, 1);
});

test("employee PDF: portrait Letter, one page, with the note", async () => {
  const overlap = { ...input, shifts: [...input.shifts, { ...input.shifts[0], siteId: "B", start: 600, end: 900 }] };
  const pdf = buildEmployeePdf(overlap, "e0");
  assert.ok(pdf.note);
  const doc = await renderSchedulePdf(pdf);
  assert.equal(Math.round(doc.internal.pageSize.getWidth()), 612);
  const [texts] = pageTexts(doc);
  assert.equal(doc.getNumberOfPages(), 1);
  for (const t of ["Person Number000", "Bartender", "Off", pdf.note, "Page 1 of 1"]) assert.ok(texts.includes(t), t);
});

test("very long names and a row taller than a page still render", async () => {
  const long = "Extraordinarily Long Name ".repeat(12).trim();
  const huge = Array.from({ length: 60 }, (_, i) => ({ employeeId: "h", siteId: "A", jobId: null, day: "2026-11-30", start: i * 10, end: i * 10 + 10, breakMin: 0 }));
  const doc = await renderSchedulePdf(
    buildLocationPdf(
      {
        ...input,
        employees: [{ id: "h", name: long, active: true, assignedSiteIds: [], jobId: null }],
        sites: [{ id: "A", name: long, active: true }],
        companyName: long,
        shifts: huge,
      },
      "A"
    )
  );
  const all = pageTexts(doc).flat();
  assert.ok(all.includes("12a-12:10a"));
  assert.ok(all.includes("9:50a-10a"));
  assert.ok(doc.output("arraybuffer").byteLength > 1000);
});
