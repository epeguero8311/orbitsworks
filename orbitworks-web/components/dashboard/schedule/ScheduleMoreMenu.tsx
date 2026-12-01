"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Ellipsis, FileDown, Settings } from "lucide-react";

// Toolbar "..." menu. Copy last week + Schedule settings need the
// Scheduling permission; read-only admins only see Download PDF.
export function ScheduleMoreMenu({
  canEdit,
  onCopyLastWeek,
  onDownloadPdf,
  onSettings,
}: {
  canEdit: boolean;
  onCopyLastWeek: () => void;
  onDownloadPdf: () => void;
  onSettings: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm";
  const enabled = `${item} text-gray-950 hover:bg-gray-50`;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="More schedule actions"
        aria-expanded={open}
        className="rounded-md border border-gray-200 p-1.5 text-gray-600 hover:border-gray-300"
      >
        <Ellipsis className="h-4 w-4" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1 w-56 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
          {canEdit && (
            <button
              type="button"
              role="menuitem"
              className={enabled}
              onClick={() => {
                setOpen(false);
                onCopyLastWeek();
              }}
            >
              <Copy className="h-4 w-4 text-gray-600" />
              Copy last week
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className={enabled}
            onClick={() => {
              setOpen(false);
              onDownloadPdf();
            }}
          >
            <FileDown className="h-4 w-4 text-gray-600" />
            Download PDF
          </button>
          {canEdit && (
            <button
              type="button"
              role="menuitem"
              className={enabled}
              onClick={() => {
                setOpen(false);
                onSettings();
              }}
            >
              <Settings className="h-4 w-4 text-gray-600" />
              Schedule settings
            </button>
          )}
        </div>
      )}
    </div>
  );
}
