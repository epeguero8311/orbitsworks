"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { formatDay } from "@/lib/scheduling";
import { INFO_KINDS, ISSUE_ORDER, ISSUE_TITLES, type Issue, type IssueKind } from "@/lib/scheduleStatus";

// Side panel for the shown week's issues (already narrowed by the filters).
// Clicking an item jumps to it (ScheduleView: a day -> Day view on that day,
// no day -> Week view; both show only that person). "Worked, no shift" and
// "At two locations (allowed)" are info only: not in the badge, listed last
// (ISSUE_ORDER) and collapsed until opened.
export function IssuesPanel({
  weekLabel,
  issues,
  nameOf,
  loading,
  onJump,
  onClose,
}: {
  weekLabel: string;
  issues: Issue[];
  nameOf: (employeeId: string) => string;
  loading: boolean;
  onJump: (issue: Issue) => void;
  onClose: () => void;
}) {
  const [opened, setOpened] = useState<Set<IssueKind>>(new Set());
  const groups = ISSUE_ORDER.map((kind) => ({
    kind,
    items: issues
      .filter((i) => i.kind === kind)
      .sort((a, b) => (a.day ?? "").localeCompare(b.day ?? "") || nameOf(a.employeeId).localeCompare(nameOf(b.employeeId))),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/10" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Schedule issues"
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 right-0 flex w-full max-w-sm flex-col border-l border-gray-200 bg-white shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-gray-950">Issues this week</h2>
            <p className="text-xs text-gray-500">{weekLabel} · follows the filters</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-gray-600 hover:bg-gray-100 hover:text-gray-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {groups.length === 0 ? (
            <p className="px-5 py-6 text-sm text-gray-600">{loading ? "Loading..." : "No issues this week."}</p>
          ) : (
            groups.map((g) => {
              const info = INFO_KINDS.has(g.kind);
              const open = !info || opened.has(g.kind);
              return (
              <section key={g.kind} className="border-b border-gray-100 py-2">
                {info ? (
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() =>
                      setOpened((s) => {
                        const n = new Set(s);
                        if (n.has(g.kind)) n.delete(g.kind);
                        else n.add(g.kind);
                        return n;
                      })
                    }
                    className="flex w-full items-center gap-1 px-5 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 hover:text-gray-950"
                  >
                    {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    {ISSUE_TITLES[g.kind]} · {g.items.length}
                    <span className="ml-1 font-normal normal-case tracking-normal">(info, not counted)</span>
                  </button>
                ) : (
                  <h3 className="px-5 py-1.5 text-xs font-semibold uppercase tracking-wide text-gray-600">
                    {ISSUE_TITLES[g.kind]} · {g.items.length}
                  </h3>
                )}
                {open && (
                <ul>
                  {g.items.map((i, n) => (
                    <li key={`${i.employeeId}-${i.day ?? ""}-${n}`}>
                      <button
                        type="button"
                        onClick={() => onJump(i)}
                        className="flex w-full items-center gap-2 px-5 py-2 text-left hover:bg-gray-50"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-gray-950">
                            {nameOf(i.employeeId)}
                            {i.day && <span className="font-normal text-gray-500"> · {formatDay(i.day)}</span>}
                          </span>
                          <span className="block text-xs text-gray-600">{i.text}</span>
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
                      </button>
                    </li>
                  ))}
                </ul>
                )}
              </section>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
