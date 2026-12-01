"use client";

import { useState } from "react";
import {
  buildEmployeePdf,
  buildLocationPdf,
  emptyText,
  employeeOptions,
  locationOptions,
  type PdfKind,
  type SchedulePdfInput,
} from "@/lib/schedulePdf";
import { downloadSchedulePdf } from "@/lib/schedulePdfDraw";

// Schedule "..." > Download PDF: everyone who can see the Schedule, read-only
// admins too. Uses the shown week; the role / search / "Only people with
// shifts" filters don't change it.
export function SchedulePdfModal({
  data,
  weekLabel,
  loading,
  defaultSiteId,
  defaultEmployeeId,
  onClose,
}: {
  data: Omit<SchedulePdfInput, "nowMs">;
  weekLabel: string;
  loading: boolean; // shifts still loading
  defaultSiteId: string | null; // the Job site filter
  defaultEmployeeId: string | null; // the "show only" person
  onClose: () => void;
}) {
  const [kind, setKind] = useState<PdfKind>(defaultEmployeeId && !defaultSiteId ? "employee" : "location");
  const [siteId, setSiteId] = useState(defaultSiteId ?? "");
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const id = kind === "location" ? siteId : employeeId;
  const options =
    kind === "location"
      ? locationOptions(data, [defaultSiteId ?? "", siteId])
      : employeeOptions(data, [defaultEmployeeId ?? "", employeeId]);
  const note = loading ? "" : emptyText(data, kind, id);
  const ready = !loading && !note && options.some((o) => o.id === id);

  async function handleDownload() {
    setBusy(true);
    setError("");
    try {
      const input = { ...data, nowMs: Date.now() };
      await downloadSchedulePdf(kind === "location" ? buildLocationPdf(input, id) : buildEmployeePdf(input, id));
      onClose();
    } catch (err) {
      console.error("Couldn't make the schedule PDF:", err);
      setError("Couldn't make the PDF. Try again.");
      setBusy(false);
    }
  }

  const btn = "rounded-lg px-5 py-2.5 text-sm font-medium disabled:opacity-60";
  const radio = (value: PdfKind, label: string) => (
    <label className="flex items-center gap-2 text-sm text-gray-950">
      <input
        type="radio"
        name="schedule-pdf-kind"
        checked={kind === value}
        disabled={busy}
        onChange={() => {
          setKind(value);
          setError("");
        }}
        className="h-4 w-4 accent-accent"
      />
      {label}
    </label>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-pdf-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-gray-200 bg-white p-6 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <h2 id="schedule-pdf-title" className="text-xl font-semibold text-gray-950">
            Download PDF
          </h2>
          <button onClick={onClose} disabled={busy} className="text-sm text-gray-600 hover:text-gray-950" aria-label="Close">
            Close
          </button>
        </div>
        <p className="mb-5 mt-1 text-xs text-gray-600">Week: {weekLabel}</p>

        <div className="space-y-2">
          {radio("location", "Location week schedule")}
          {radio("employee", "One employee's schedule")}
        </div>

        <label className="mt-5 block">
          <span className="mb-1 block text-xs font-medium text-gray-600">{kind === "location" ? "Location" : "Employee"}</span>
          <select
            value={id}
            disabled={busy || loading}
            onChange={(e) => {
              if (kind === "location") setSiteId(e.target.value);
              else setEmployeeId(e.target.value);
              setError("");
            }}
            className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-950 focus:border-accent focus:outline-none"
          >
            <option value="">{kind === "location" ? "Select a location" : "Select an employee"}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>

        {loading && <p className="mt-3 text-xs text-gray-600">Loading...</p>}
        {note && <p className="mt-3 text-xs text-gray-600">{note}</p>}
        {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
        <div className="mt-5 flex gap-3">
          <button onClick={onClose} disabled={busy} className={`${btn} border border-gray-200 text-gray-950 hover:border-gray-300`}>
            Cancel
          </button>
          <button
            onClick={handleDownload}
            disabled={busy || !ready}
            className={`${btn} bg-accent text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed`}
          >
            {busy ? "Preparing..." : "Download"}
          </button>
        </div>
      </div>
    </div>
  );
}
