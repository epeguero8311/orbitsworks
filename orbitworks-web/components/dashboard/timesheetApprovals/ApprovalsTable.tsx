"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { APPROVED_LOCKED_TITLE, DECLINED_LOCKED_TITLE } from "@/lib/approvalLock";

// Punch capture fix (12/06): a break with no clock-in has its own row.
const MISSING_CLOCK_IN_TITLE = "No clock-in for this break - add the missing clock-in in Time Tracking first";
import { jobOrNoJobLabel } from "@/lib/jobLabels";
import { Pencil, Trash2, Plus, ShieldAlert, MessageSquare, Settings2, SlidersHorizontal } from "lucide-react";
import type { ApprovalRow } from "@/lib/hooks/useTimesheetApprovals";
import type { ApprovalStatus, ClockEvent, Job } from "@/lib/types";
import { useSites } from "@/lib/hooks/useSites";
import { worstSeverity } from "@/lib/sessionWarnings";
import ClockEventDetailModal from "@/components/dashboard/ClockEventDetailModal";
import ConfirmDeleteSessionModal from "@/components/dashboard/timesheetApprovals/ConfirmDeleteSessionModal";
import DeclineShiftModal from "@/components/dashboard/timesheetApprovals/DeclineShiftModal";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import SessionReviewModal from "@/components/dashboard/timesheetApprovals/sessionReview/SessionReviewModal";
import { sessionStartMs } from "@/lib/sessionReview";
import {
  APPROVALS_COLUMNS,
  approvalsColumnCount,
  buildColumnWidths,
  type ApprovalsColumnKey,
} from "@/lib/approvalsColumns";
import { formatTipCents } from "@/lib/validators/shiftTip";
import { clockDeviceLabel, clockTypeLabel } from "@/lib/approvalsClockInfo";
import { clockOutSiteNote } from "@/lib/clockOutSite";
import { showPermissionToast, toastIfPermissionDenied } from "@/lib/permissionErrors";
import { BulkPartialError } from "@/lib/bulkResult";

// Rounds to whole minutes first, so a value a hair under the hour
// (4.99999h from subtracting hours) shows "5h 0m", never "4h 60m".
function formatHours(hours: number | null) {
  if (hours == null) return "-";
  const totalMinutes = Math.round(hours * 60);
  return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
}

function formatWorked(shiftHours: number | null, breakHours: number | null) {
  if (shiftHours == null) return "-";
  return formatHours(shiftHours - (breakHours ?? 0));
}

function formatTime(event: ClockEvent) {
  const ts = event.adjustedTimestamp ?? event.timestamp;
  if (!ts) return "-";
  return ts.toDate().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function formatDayLabel(dateKeyStr: string) {
  return new Date(`${dateKeyStr}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

// Columns (Task 2: picked per company in the Columns modal - only the
// visible ones arrive in `columns`) and their widths (no Shift column since
// Phase 10 W6) live in lib/approvalsColumns.ts - the table is always
// exactly 100% of its card,
// so it never needs a horizontal scrollbar on a desktop window. The
// overflow-x-auto wrapper stays only as a fallback for phone-width windows.
// Phase 10 (W6, D13 a): cells use tighter padding below 1280 px wide
// (laptops), the old roomy padding from xl up.

export function ApprovalsTable({
  rows,
  loading,
  mode,
  weekDays,
  jobs,
  onSetStatus,
  onSetStatusBulk,
  onStatusOverride,
  onDeleteSession,
  onAssignSite,
  onAddTimestamp,
  columns,
  onOpenColumns,
  tipsEnabled,
  onSetTip,
  filter,
}: {
  rows: ApprovalRow[];
  loading: boolean;
  mode: "day" | "week";
  weekDays?: string[];
  jobs: Job[];
  onSetStatus: (
    eventId: string,
    status: ApprovalStatus,
    jobId?: string | null,
    extra?: { reason?: string; note?: string }
  ) => Promise<void>;
  onSetStatusBulk: (
    eventIds: string[],
    status: "pending" | "approved",
    jobIdByEventId?: Record<string, string | null>
  ) => Promise<void>;
  // Declined (12/08): instant decline / restore (the page re-filters with
  // it); null = put the row back (the server call failed).
  onStatusOverride: (key: string, status: ApprovalStatus | null) => void;
  onDeleteSession: (approvalId: string, eventIds: string[]) => Promise<void>;
  onAssignSite: (approvalId: string, eventIds: string[], siteId: string) => Promise<void>;
  onAddTimestamp: () => void;
  columns: ApprovalsColumnKey[];
  onOpenColumns: () => void;
  // Tips (Task 3): the Session review Tips field (the Tips column itself
  // comes through `columns`, already hidden while Tips is OFF).
  tipsEnabled: boolean;
  onSetTip: (eventId: string, amountCents: number) => Promise<void>;
  // The Filter button + panel (page.tsx owns the filters, so they stay
  // while the day/week changes). `rows` above are already filtered;
  // totalRows is the count before filtering.
  filter?: {
    count: number;
    open: boolean;
    onToggle: () => void;
    panel: ReactNode;
    totalRows: number;
  };
}) {
  const { sites } = useSites();
  // Hotfix 12/03 (7B): without Approve hours the table is read-only (the
  // callables refuse anyway): no selecting, status, job, edit, delete or Add
  // Timestamp. Columns = Settings (Task 2 D8); tips = Edit pay (D7).
  const { can } = useAdminAccess();
  const canApprove = can("approveHours");
  const canColumns = can("settings");
  const canTip = can("editPay");
  const [editingRow, setEditingRow] = useState<ApprovalRow | null>(null);
  const [deletingRow, setDeletingRow] = useState<ApprovalRow | null>(null);
  // Declined (12/08): the row being declined / restored, and to what.
  const [declineTarget, setDeclineTarget] = useState<{ row: ApprovalRow; to: ApprovalStatus } | null>(null);
  // Session review: tracked by key, so the modal always shows the live row
  // (an edit, reassign or approval re-renders it with the new values).
  const [reviewKey, setReviewKey] = useState<string | null>(null);
  // setApprovalStatus is a Cloud Function - the first call after it's been
  // idle pays a cold-start delay (several seconds, sometimes more), which
  // otherwise leaves the dropdown looking stuck since it only reflects
  // Firestore's real value once the listener catches up. Showing the
  // chosen status immediately (reverted on failure, reconciled below once
  // the real value arrives) makes every change feel instant regardless of
  // that round-trip time.
  const [optimisticStatus, setOptimisticStatus] = useState<
    Map<string, ApprovalStatus>
  >(new Map());
  // Job picked in the dropdown but not yet saved - "" means "(Default)".
  // Only written to the approval doc when the row's status becomes
  // approved (see handleStatusChange/approveAllSelected), so picking a Job
  // on a still-pending row never fires a network call by itself.
  const [pendingJobId, setPendingJobId] = useState<Map<string, string>>(new Map());
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

  // When new rows arrive, drop optimistic values the real data now matches
  // and selections of rows that are gone. Done while rendering (React's
  // "adjust state when a prop changes" pattern), not in an effect.
  const [prevRows, setPrevRows] = useState(rows);
  if (prevRows !== rows) {
    setPrevRows(rows);
    setOptimisticStatus((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Map(prev);
      for (const row of rows) {
        if (next.get(row.key) === row.status) {
          next.delete(row.key);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setPendingJobId((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Map(prev);
      for (const row of rows) {
        if (next.has(row.key) && next.get(row.key) === (row.jobId ?? "")) {
          next.delete(row.key);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setSelectedKeys((prev) => {
      if (prev.size === 0) return prev;
      const validKeys = new Set(rows.map((r) => r.key));
      let changed = false;
      const next = new Set(prev);
      for (const key of prev) {
        if (!validKeys.has(key)) {
          next.delete(key);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }

  // Punch capture fix: a break with no clock-in can't be approved.
  // Declined (12/08): no bulk changes on declined rows.
  const selectableRows = rows.filter((r) => !r.missingClockIn && r.status !== "declined");
  const allSelected = selectableRows.length > 0 && selectableRows.every((r) => selectedKeys.has(r.key));
  const someSelected = selectableRows.some((r) => selectedKeys.has(r.key));

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someSelected && !allSelected;
    }
  }, [someSelected, allSelected]);

  function toggleRowSelected(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedKeys(allSelected ? new Set() : new Set(selectableRows.map((r) => r.key)));
  }

  function cancelSelection() {
    setSelectedKeys(new Set());
  }

  function effectiveJobId(row: ApprovalRow): string {
    return pendingJobId.get(row.key) ?? row.jobId ?? "";
  }

  // The blank option shows the employee's actually assigned job (by current
  // name, even if that job was since deactivated), else Customized (a set
  // rate on their profile) or Not specified (lib/jobLabels.ts).
  function defaultJobLabel(row: ApprovalRow): string {
    const name = row.defaultJobId ? jobs.find((j) => j.id === row.defaultJobId)?.name : null;
    return jobOrNoJobLabel(name, row.defaultJobId ? null : row.defaultCustomRate);
  }

  async function approveAllSelected() {
    const keys = Array.from(selectedKeys);
    if (keys.length === 0) return;
    setBulkSubmitting(true);
    setOptimisticStatus((prev) => {
      const next = new Map(prev);
      keys.forEach((key) => next.set(key, "approved"));
      return next;
    });
    // row.key is the clock-in event id (same value as row.eventId), so it
    // can be used directly as the bulk call's eventIds list.
    const jobIdByEventId: Record<string, string | null> = {};
    rows
      .filter((r) => selectedKeys.has(r.key))
      .forEach((r) => {
        jobIdByEventId[r.eventId] = effectiveJobId(r) || null;
      });
    try {
      await onSetStatusBulk(keys, "approved", jobIdByEventId);
      setSelectedKeys(new Set());
    } catch (err) {
      console.error("Failed to approve selected rows:", err);
      // Audit 12/02: some rows landed - only the failed ones go back, and
      // they stay selected for a retry.
      const failedKeys = err instanceof BulkPartialError ? err.failed.map((f) => f.id) : keys;
      if (err instanceof BulkPartialError) {
        showPermissionToast(`${failedKeys.length} of ${keys.length} shifts couldn't be approved. Try again.`);
        setSelectedKeys(new Set(failedKeys));
      } else {
        toastIfPermissionDenied(err, { action: "approve hours", permission: "approveHours" });
      }
      setOptimisticStatus((prev) => {
        const next = new Map(prev);
        failedKeys.forEach((key) => next.delete(key));
        return next;
      });
    } finally {
      setBulkSubmitting(false);
    }
  }

  // Declined (12/08): decline / restore go through DeclineShiftModal, which
  // shows the server's error itself (e.g. shift not finished).
  // Instant: the row moves now, the call runs in the background, and a
  // failure puts it back with the error.
  async function confirmDeclineChange(row: ApprovalRow, to: ApprovalStatus, text: string) {
    setOptimisticStatus((prev) => {
      if (!prev.has(row.key)) return prev;
      const next = new Map(prev);
      next.delete(row.key);
      return next;
    });
    onStatusOverride(row.key, to);
    onSetStatus(
      row.eventId,
      to,
      to === "approved" ? effectiveJobId(row) || null : undefined,
      to === "declined" ? { reason: text } : text ? { note: text } : undefined
    ).catch((err) => {
      console.error("Failed to change declined status:", err);
      onStatusOverride(row.key, null);
      if (toastIfPermissionDenied(err, { action: "approve hours", permission: "approveHours" })) return;
      showPermissionToast(err instanceof Error && err.message ? err.message : "Couldn't save this change. Try again.");
    });
  }

  async function handleStatusChange(row: ApprovalRow, status: ApprovalStatus) {
    if (status === "declined" || (optimisticStatus.get(row.key) ?? row.status) === "declined") {
      setDeclineTarget({ row, to: status });
      return;
    }
    setOptimisticStatus((prev) => new Map(prev).set(row.key, status));
    try {
      await onSetStatus(row.eventId, status, status === "approved" ? effectiveJobId(row) || null : undefined);
    } catch (err) {
      console.error("Failed to update approval status:", err);
      toastIfPermissionDenied(err, { action: "approve hours", permission: "approveHours" });
      setOptimisticStatus((prev) => {
        const next = new Map(prev);
        next.delete(row.key);
        return next;
      });
    }
  }

  async function handleJobChange(row: ApprovalRow, jobId: string) {
    setPendingJobId((prev) => new Map(prev).set(row.key, jobId));
    // The row is already approved - there is no further "approve" action
    // that would otherwise save this correction, so save it right away.
    const displayStatus = optimisticStatus.get(row.key) ?? row.status;
    if (displayStatus === "approved") {
      try {
        await onSetStatus(row.eventId, "approved", jobId || null);
      } catch (err) {
        console.error("Failed to save job for approved row:", err);
        toastIfPermissionDenied(err, { action: "approve hours", permission: "approveHours" });
      }
    }
  }

  const reviewRow = reviewKey ? rows.find((r) => r.key === reviewKey) ?? null : null;
  const reviewSiblings = reviewRow
    ? rows
        .filter((r) => r.employeeId === reviewRow.employeeId && r.date === reviewRow.date)
        .sort((a, b) => sessionStartMs(a.clockInEvent) - sessionStartMs(b.clockInEvent))
    : [];

  const editEvents: ClockEvent[] = editingRow
    ? [editingRow.clockInEvent, editingRow.clockOutEvent]
    : [];

  // checkbox + (Date in week mode) + the visible columns - the pencil/trash
  // actions live inside the Status cell, not a column of their own, so
  // there is no separate actions column here.
  const columnCount = approvalsColumnCount(mode, columns);
  const columnWidths = buildColumnWidths(mode, columns);
  const columnDefs = columns
    .map((key) => APPROVALS_COLUMNS.find((c) => c.key === key))
    .filter((c): c is (typeof APPROVALS_COLUMNS)[number] => !!c);

  function renderCell(
    key: ApprovalsColumnKey,
    row: ApprovalRow,
    displayStatus: ApprovalStatus,
    worst: ReturnType<typeof worstSeverity>
  ) {
    switch (key) {
      case "name":
        return (
          <td className="px-3 py-4 xl:px-6 xl:py-5 font-medium text-gray-950">
            <span className="flex flex-wrap items-center gap-2">
              {row.employeeName}
              {row.isClockedInNow && (
                <span className="inline-flex items-center rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-medium text-green-700">
                  Clocked In
                </span>
              )}
              {/* Employee comments - shift comments (Phase 9 H6 a) and
                  camera-screen punch comments. An icon, not a warning; opens
                  the same window, which shows warnings and comments together. */}
              {row.comments.length + row.punchComments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setReviewKey(row.key)}
                  className="inline-flex items-center justify-center rounded-full bg-blue-50 p-1 text-accent transition-transform hover:scale-110 hover:bg-blue-100"
                  title={`${row.comments.length + row.punchComments.length} employee comment${row.comments.length + row.punchComments.length === 1 ? "" : "s"}`}
                  aria-label="See employee comments"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                </button>
              )}
              {worst != null && (
                <button
                  type="button"
                  onClick={() => setReviewKey(row.key)}
                  className={`inline-flex items-center justify-center rounded-full p-1 transition-transform hover:scale-110 ${
                    worst === "red"
                      ? "bg-red-100 text-red-700 hover:bg-red-200"
                      : "bg-amber-100 text-amber-700 hover:bg-amber-200"
                  }`}
                  title="Review session"
                  aria-label="Review session and warnings"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                </button>
              )}
            </span>
          </td>
        );
      case "company":
        return (
          <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">
            {row.isSubcontractor ? (
              <span className="inline-flex items-center rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-medium text-purple-700">
                {row.companyName}
              </span>
            ) : (
              row.companyName
            )}
          </td>
        );
      case "site":
        return (
          <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">
            {row.siteName}
            {/* Fix round 2 (B b): the hours count under the clock-in site;
                this says where the clock-out was detected. Info only. */}
            {!row.isClockedInNow && clockOutSiteNote(row.clockInEvent, row.clockOutEvent) && (
              <span className="mt-1 block text-xs text-gray-500">{clockOutSiteNote(row.clockInEvent, row.clockOutEvent)}</span>
            )}
          </td>
        );
      case "job":
        return (
          <td className="px-3 py-4 xl:px-6 xl:py-5">
            <select
              value={effectiveJobId(row)}
              onChange={(e) => handleJobChange(row, e.target.value)}
              // Approved = locked (Nov 29): set to Pending to change the job.
              disabled={!canApprove || (optimisticStatus.get(row.key) ?? row.status) !== "pending"}
              title={!canApprove ? "Needs the Approve hours permission" : (optimisticStatus.get(row.key) ?? row.status) === "approved" ? APPROVED_LOCKED_TITLE : (optimisticStatus.get(row.key) ?? row.status) === "declined" ? DECLINED_LOCKED_TITLE : undefined}
              className="w-full max-w-[160px] rounded-md border border-gray-200 px-2 py-1.5 text-xs text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500"
            >
              <option value="">{defaultJobLabel(row)}</option>
              {/* Step 6: the row's job (e.g. the shift's) even if it was deactivated since. */}
              {jobs
                .filter((j) => j.active || j.id === effectiveJobId(row))
                .map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.name}
                  </option>
                ))}
            </select>
          </td>
        );
      case "time":
        return (
          <td className="px-3 py-4 xl:px-6 xl:py-5 font-mono text-xs text-gray-600">
            {formatTime(row.clockInEvent)} - {formatTime(row.clockOutEvent)}
          </td>
        );
      case "break":
        return (
          <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{formatHours(row.breakHours)}</td>
        );
      case "worked":
        return (
          <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{formatWorked(row.hours, row.breakHours)}</td>
        );
      case "tips":
        return (
          <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{formatTipCents(row.tipCents)}</td>
        );
      case "status":
        return (
          <td className="px-3 py-4 xl:px-4 xl:py-5">
            <div className="flex items-center gap-2">
              {/* Declined (12/08): one status menu for every row - a declined
                  row shows Declined (red) with Pending / Approved (note asked in
                  DeclineShiftModal); the others offer Decline... */}
              <select
                value={displayStatus}
                onChange={(e) => handleStatusChange(row, e.target.value as ApprovalStatus)}
                disabled={!canApprove || row.missingClockIn}
                title={
                  !canApprove
                    ? "Needs the Approve hours permission"
                    : row.missingClockIn
                      ? MISSING_CLOCK_IN_TITLE
                      : displayStatus === "declined" && row.declineReason
                        ? `Declined: ${row.declineReason}`
                        : undefined
                }
                className={`min-w-[88px] shrink-0 rounded-full border-0 px-2.5 py-1 text-xs font-medium outline-none ${
                  displayStatus === "approved"
                    ? "bg-green-50 text-green-700"
                    : displayStatus === "declined"
                      ? "bg-red-50 text-red-700"
                      : "bg-amber-50 text-amber-700"
                }`}
              >
                {displayStatus === "declined" && <option value="declined">Declined</option>}
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                {displayStatus !== "declined" && <option value="declined">Decline...</option>}
              </select>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => displayStatus === "pending" && !row.missingClockIn && setEditingRow(row)}
                  // Read-only without Approve hours: the modal still opens to view.
                  // Declined (12/08): locked like Approved.
                  disabled={(canApprove && displayStatus !== "pending") || row.missingClockIn}
                  className="rounded-md p-1 text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-300 disabled:hover:bg-transparent"
                  aria-label={displayStatus !== "pending" ? "Set to Pending to edit" : "Edit timestamp"}
                  title={displayStatus !== "pending" ? "Set to Pending to edit" : undefined}
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeletingRow(row)}
                  // Approved = locked (Nov 29): set to Pending to delete it.
                  disabled={!canApprove || displayStatus !== "pending" || row.missingClockIn}
                  title={!canApprove ? "Needs the Approve hours permission" : displayStatus === "approved" ? APPROVED_LOCKED_TITLE : displayStatus === "declined" ? DECLINED_LOCKED_TITLE : undefined}
                  className="rounded-md p-1 text-gray-600 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-gray-600"
                  aria-label="Delete session"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </td>
        );
      case "regularHours":
        return <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{formatHours(row.regularHours)}</td>;
      case "overtimeHours":
        return <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{formatHours(row.overtimeHours)}</td>;
      case "clockInType":
        return <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{clockTypeLabel(row.clockInEvent)}</td>;
      case "clockOutType":
        return <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{clockTypeLabel(row.clockOutEvent)}</td>;
      case "clockInDevice":
        return <td className="break-words px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{clockDeviceLabel(row.clockInEvent)}</td>;
      case "clockOutDevice":
        return <td className="break-words px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{clockDeviceLabel(row.clockOutEvent)}</td>;
    }
  }

  function renderRow(row: ApprovalRow) {
    const worst = worstSeverity(row.warnings);
    const displayStatus = optimisticStatus.get(row.key) ?? row.status;
    const highlightWarning = worst != null && displayStatus === "pending";
    const highlightClass = highlightWarning ? (worst === "red" ? "bg-red-50" : "bg-amber-50") : "bg-white";
    return (
      <tr
        key={row.key}
        onClick={(e) => {
          // The row opens Session review, except clicks on its own controls
          // (checkbox, Job/Status dropdowns, icons, pencil/trash).
          if ((e.target as HTMLElement).closest("input, select, button, a, label")) return;
          setReviewKey(row.key);
        }}
        className={`cursor-pointer border-b border-gray-200 last:border-0 ${highlightClass}`}
      >
        <td className="px-3 py-4 xl:px-6 xl:py-5">
          <input
            type="checkbox"
            checked={selectedKeys.has(row.key)}
            onChange={() => toggleRowSelected(row.key)}
            disabled={!canApprove || row.missingClockIn || displayStatus === "declined"}
            aria-label={`Select ${row.employeeName}`}
            className="h-4 w-4 rounded border-gray-300"
          />
        </td>
        {mode === "week" && (
          <td className="px-3 py-4 xl:px-6 xl:py-5 text-gray-600">{formatDayLabel(row.date)}</td>
        )}
        {columns.map((key) => (
          <Fragment key={key}>{renderCell(key, row, displayStatus, worst)}</Fragment>
        ))}
      </tr>
    );
  }

  function renderBody() {
    if (mode !== "week") return rows.map(renderRow);

    const rowsByDate = new Map<string, ApprovalRow[]>();
    rows.forEach((row) => {
      const list = rowsByDate.get(row.date) ?? [];
      list.push(row);
      rowsByDate.set(row.date, list);
    });

    return (weekDays ?? []).flatMap((day) => {
      const dayRows = rowsByDate.get(day) ?? [];
      if (dayRows.length === 0) {
        return (
          <tr key={day} className="border-b border-gray-200 bg-gray-50 last:border-0">
            <td colSpan={columnCount} className="px-6 py-3 text-xs text-gray-400">
              {formatDayLabel(day)} - No entries
            </td>
          </tr>
        );
      }
      return dayRows.map(renderRow);
    });
  }

  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex items-center justify-end gap-2 border-b border-gray-200 px-6 py-3">
        {filter && (
          <>
            {filter.count > 0 && (
              <span className="mr-auto text-xs text-gray-600">
                Showing {rows.length} of {filter.totalRows} shifts
              </span>
            )}
            <button
              type="button"
              onClick={filter.onToggle}
              aria-expanded={filter.open}
              className={`inline-flex items-center gap-1 rounded-md border bg-white px-3 py-1.5 text-xs font-medium hover:border-gray-300 ${
                filter.count > 0 ? "border-accent text-accent" : "border-gray-200 text-gray-600"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filter{filter.count > 0 ? ` (${filter.count})` : ""}
            </button>
          </>
        )}
        {canColumns && (
        <button
          type="button"
          onClick={onOpenColumns}
          className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 hover:border-gray-300"
        >
          <Settings2 className="h-3.5 w-3.5" />
          Columns
        </button>
        )}
        {canApprove && (
        <button
          type="button"
          onClick={onAddTimestamp}
          className="inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Timestamp
        </button>
        )}
      </div>
      {filter?.open && filter.panel}
      {selectedKeys.size > 0 && (
        <div className="flex items-center justify-between border-b border-gray-200 bg-accent/5 px-6 py-2.5">
          <span className="text-sm font-medium text-gray-950">
            {selectedKeys.size} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={approveAllSelected}
              disabled={bulkSubmitting}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {bulkSubmitting ? "Approving..." : "Approve All"}
            </button>
            <button
              type="button"
              onClick={cancelSelection}
              disabled={bulkSubmitting}
              className="rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 hover:border-gray-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {loading ? (
        <p className="p-6 text-sm text-gray-600">Loading...</p>
      ) : rows.length === 0 && filter && filter.totalRows > 0 ? (
        <p className="p-6 text-sm text-gray-600">
          No shifts this {mode === "week" ? "week" : "day"} match these filters.
        </p>
      ) : rows.length === 0 ? (
        <p className="p-6 text-sm text-gray-600">
          No timesheets for this {mode === "week" ? "week" : "day"} yet. Use Add Timestamp above
          to create one.
        </p>
      ) : (
        <div className="w-full overflow-x-auto rounded-b-xl">
          <table className="w-full table-fixed text-left text-sm">
            <colgroup>
              {columnWidths.map((width, i) => (
                <col key={i} style={{ width }} />
              ))}
            </colgroup>
            <thead className="border-b border-gray-200 text-gray-600">
              <tr>
                <th className="px-3 py-3 xl:px-6 xl:py-3.5 font-medium">
                  <input
                    ref={headerCheckboxRef}
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    disabled={!canApprove}
                    aria-label="Select all"
                    className="h-4 w-4 rounded border-gray-300"
                  />
                  <span className="sr-only">Select All</span>
                </th>
                {mode === "week" && <th className="px-3 py-3 xl:px-6 xl:py-3.5 font-medium">Date</th>}
                {columnDefs.map((c) => (
                  <th
                    key={c.key}
                    title={c.help}
                    className={`px-3 py-3 xl:py-3.5 font-medium ${c.key === "status" ? "xl:px-4" : "xl:px-6"}`}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{renderBody()}</tbody>
          </table>
        </div>
      )}

      {editingRow && (
        <ClockEventDetailModal
          event={editingRow.clockInEvent}
          allEvents={editEvents}
          onClose={() => setEditingRow(null)}
        />
      )}

      {declineTarget && (
        <DeclineShiftModal
          employeeName={declineTarget.row.employeeName}
          dateLabel={new Date(`${declineTarget.row.date}T00:00:00`).toLocaleDateString(undefined, {
            month: "long",
            day: "numeric",
            year: "numeric",
          })}
          target={declineTarget.to === "declined" ? "declined" : declineTarget.to}
          onClose={() => setDeclineTarget(null)}
          onConfirm={(text) => confirmDeclineChange(declineTarget.row, declineTarget.to, text)}
        />
      )}

      {reviewRow && (
        <SessionReviewModal
          row={reviewRow}
          siblings={reviewSiblings}
          status={optimisticStatus.get(reviewRow.key) ?? reviewRow.status}
          sites={sites}
          onSelectRow={setReviewKey}
          onSetStatus={(status) => handleStatusChange(reviewRow, status)}
          onAssignSite={(siteId) => onAssignSite(reviewRow.key, reviewRow.sessionEventIds, siteId)}
          tipsEnabled={tipsEnabled}
          canApprove={canApprove && !reviewRow.missingClockIn}
          canTip={canTip && !reviewRow.missingClockIn}
          onSaveTip={(amountCents) => onSetTip(reviewRow.eventId, amountCents)}
          onClose={() => setReviewKey(null)}
        />
      )}

      {deletingRow && (
        <ConfirmDeleteSessionModal
          employeeName={deletingRow.employeeName}
          dateLabel={new Date(`${deletingRow.date}T00:00:00`).toLocaleDateString(undefined, {
            month: "long",
            day: "numeric",
            year: "numeric",
          })}
          onClose={() => setDeletingRow(null)}
          onConfirm={() => onDeleteSession(deletingRow.eventId, deletingRow.sessionEventIds)}
        />
      )}
    </div>
  );
}
