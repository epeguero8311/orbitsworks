"use client";

import { useState } from "react";
import { toastIfPermissionDenied } from "@/lib/permissionErrors";
import {
  MAX_DECLINE_REASON,
  MAX_RESTORE_NOTE,
  declineReasonSchema,
  restoreNoteSchema,
} from "@/lib/validators/approvalStatus";

// Declined (12/08): decline a shift (reason required) or set a declined
// shift back to Pending / Approved (optional note). One shift at a time.
export default function DeclineShiftModal({
  employeeName,
  dateLabel,
  target,
  onClose,
  onConfirm,
}: {
  employeeName: string;
  dateLabel: string;
  target: "declined" | "pending" | "approved";
  onClose: () => void;
  onConfirm: (text: string) => Promise<void>;
}) {
  const declining = target === "declined";
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleConfirm() {
    const parsed = (declining ? declineReasonSchema : restoreNoteSchema).safeParse(text);
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? "Check the text.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await onConfirm(parsed.data);
      onClose();
    } catch (err) {
      setSubmitting(false);
      if (toastIfPermissionDenied(err, { action: "approve hours", permission: "approveHours" })) return;
      setErrorMsg(err instanceof Error ? err.message : "Couldn't save this change.");
    }
  }

  const title = declining
    ? "Decline this shift?"
    : target === "approved"
      ? "Set this shift to Approved?"
      : "Set this shift to Pending?";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold text-gray-950">{title}</h2>
        <p className="mt-2 text-sm text-gray-600">
          {declining
            ? `${employeeName}'s shift on ${dateLabel} will be left out of every total, export, overtime and Site Costs. You can set it back later.`
            : `${employeeName}'s shift on ${dateLabel} counts again from now on.`}
        </p>
        <label className="mt-4 block text-xs font-medium text-gray-700">
          {declining ? "Reason (required)" : "Note (optional)"}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={declining ? MAX_DECLINE_REASON : MAX_RESTORE_NOTE}
            rows={3}
            autoFocus
            className="mt-1 w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
          />
        </label>
        {errorMsg && <p className="mt-2 text-xs text-red-600">{errorMsg}</p>}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            disabled={submitting || (declining && text.trim() === "")}
            onClick={handleConfirm}
            className={`rounded-md px-4 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 ${
              declining ? "bg-red-600 hover:bg-red-700" : "bg-accent hover:opacity-90"
            }`}
          >
            {submitting ? "Saving..." : declining ? "Decline shift" : target === "approved" ? "Set Approved" : "Set Pending"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-200 bg-white px-4 py-1.5 text-xs font-medium text-gray-600 hover:border-gray-300"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
