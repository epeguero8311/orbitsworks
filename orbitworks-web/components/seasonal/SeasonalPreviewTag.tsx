"use client";

import { seasonalPreviewLabel, type SeasonalPreview } from "@/lib/seasonal/preview";

// Holiday UI PREVIEW tag (localhost only; the layout renders it only when
// NODE_ENV is development): a small corner label so a preview is never
// mistaken for the real thing.
export function SeasonalPreviewTag({ preview, companyEnabled }: { preview: SeasonalPreview; companyEnabled: boolean }) {
  return (
    <div className="pointer-events-none fixed bottom-3 right-3 z-50 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 shadow-sm print:hidden">
      {seasonalPreviewLabel(preview, companyEnabled)}
    </div>
  );
}
