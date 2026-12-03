// Scheduling V1 Step 8: draws a SchedulePdf (lib/schedulePdf.ts) with jsPDF.
// The only file that uses jspdf / jspdf-autotable, loaded on Download.
// Both are pinned in package.json: __createTable is autotable's internal
// measuring, so check the page breaks before upgrading.
import type { jsPDF } from "jspdf";
import type { RowInput, UserOptions } from "jspdf-autotable";
import type { PdfRow, SchedulePdf } from "@/lib/schedulePdf";
import { planPages } from "@/lib/schedulePdfPages";

const MARGIN = 36; // 0.5 in
const FOOTER = 20;
const LINE = 13;
const TITLE_LINE = 19;
const BLACK = 0;
const GRAY_LINE = 220;
const GRAY_FILL = 245;

// US Letter, points. Fixed widths, so every page measures the same.
const WIDTHS = {
  landscape: [110, 79, 79, 79, 79, 79, 79, 79, 57],
  portrait: [75, 110, 90, 60, 100, 45, 60],
};

function bodyRow(row: PdfRow, columns: number): RowInput {
  if (row.kind === "group") return [{ content: row.text, colSpan: columns, styles: { fontStyle: "bold", fillColor: GRAY_FILL } }];
  return row.kind === "total" ? row.cells.map((content) => ({ content, styles: { fontStyle: "bold" as const } })) : row.cells;
}

export async function renderSchedulePdf(pdf: SchedulePdf): Promise<jsPDF> {
  const [{ jsPDF }, { autoTable, __createTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: pdf.orientation, unit: "pt", format: "letter" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const bottom = MARGIN + FOOTER;
  const usable = width - MARGIN * 2;

  // Name / week on the left, company / printed date on the right, every page.
  const wrap = (text: string, size: number, bold: boolean, max: number): string[] => {
    doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size);
    return doc.splitTextToSize(text, max);
  };
  const titleLines = wrap(pdf.left[0] ?? "", 15, true, usable * 0.6);
  const leftLines = pdf.left.slice(1).flatMap((t) => wrap(t, 10, false, usable * 0.6));
  const rightLines = pdf.right.flatMap((t) => wrap(t, 10, false, usable * 0.36));
  const top = MARGIN + Math.max(titleLines.length * TITLE_LINE + leftLines.length * LINE, rightLines.length * LINE) + 10;

  const base: UserOptions = {
    head: [pdf.columns],
    startY: top,
    margin: { top, left: MARGIN, right: MARGIN, bottom },
    theme: "grid",
    rowPageBreak: "avoid",
    showHead: "everyPage",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: 4,
      textColor: BLACK,
      lineColor: GRAY_LINE,
      lineWidth: 0.5,
      overflow: "linebreak",
    },
    headStyles: { fillColor: GRAY_FILL, textColor: BLACK, fontStyle: "bold" },
    columnStyles: Object.fromEntries(WIDTHS[pdf.orientation].map((cellWidth, i) => [i, { cellWidth }])),
  };
  const toBody = (rows: PdfRow[]) => rows.map((r) => bodyRow(r, pdf.columns.length));

  const measured = __createTable(doc, { ...base, body: toBody(pdf.rows) });
  const headHeight = measured.head.reduce((h, r) => h + r.height, 0);
  const room = height - top - bottom - headHeight - 2;
  const pages = planPages(
    pdf.rows,
    measured.body.map((r) => r.height),
    room
  );
  let y = top; // end of the table
  pages.forEach((rows, i) => {
    if (i > 0) doc.addPage();
    autoTable(doc, {
      ...base,
      body: toBody(rows),
      didDrawPage: (data) => {
        y = data.cursor?.y ?? top;
      },
    });
  });

  if (pdf.note) {
    const lines = wrap(pdf.note, 9, false, usable);
    if (y + 16 + lines.length * LINE > height - bottom) {
      doc.addPage();
      y = top;
    }
    doc.setTextColor(BLACK).text(lines, MARGIN, y + 16);
  }

  const count = doc.getNumberOfPages();
  for (let p = 1; p <= count; p++) {
    doc.setPage(p).setTextColor(BLACK);
    doc.setFont("helvetica", "bold").setFontSize(15);
    titleLines.forEach((t, i) => doc.text(t, MARGIN, MARGIN + 12 + i * TITLE_LINE));
    doc.setFont("helvetica", "normal").setFontSize(10);
    leftLines.forEach((t, i) => doc.text(t, MARGIN, MARGIN + titleLines.length * TITLE_LINE + 9 + i * LINE));
    rightLines.forEach((t, i) => doc.text(t, width - MARGIN, MARGIN + 12 + i * LINE, { align: "right" }));
    doc.setFontSize(9).text(`Page ${p} of ${count}`, width - MARGIN, height - MARGIN, { align: "right" });
  }
  return doc;
}

export async function downloadSchedulePdf(pdf: SchedulePdf): Promise<void> {
  (await renderSchedulePdf(pdf)).save(pdf.fileName);
}
