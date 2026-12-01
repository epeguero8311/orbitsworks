// Scheduling V1 Step 8: which rows go on which page. Pure (tested alone);
// lib/schedulePdfDraw.ts measures the heights.
import type { PdfRow } from "@/lib/schedulePdf";

// `heights[i]` = height of rows[i]; `room` = space for rows on one page (under
// the repeated table header). A row is never split when it fits on a page, a
// group's title stays with its first row, and a group that goes on to the
// next page gets its title again with "(cont.)". A row taller than a page
// still gets printed (the drawing splits it).
export function planPages(rows: PdfRow[], heights: number[], room: number): PdfRow[][] {
  const pages: PdfRow[][] = [];
  let page: PdfRow[] = [];
  let used = 0;
  let group: { text: string; height: number } | null = null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let need = heights[i];
    // A title already on this page was placed together with this row.
    const keptWithTitle = page.at(-1)?.kind === "group";
    if (row.kind === "group") {
      group = { text: row.text, height: heights[i] };
      need += heights[i + 1] ?? 0;
    } else if (row.kind === "total") group = null;
    if (page.length > 0 && !keptWithTitle && used + need > room) {
      pages.push(page);
      page = [];
      used = 0;
      if (group && row.kind === "row") {
        page.push({ kind: "group", text: `${group.text} (cont.)` });
        used = group.height;
      }
    }
    page.push(row);
    used += heights[i];
  }
  if (page.length > 0) pages.push(page);
  return pages;
}
