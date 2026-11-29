// Task 8 (Reports job site picker, docs/plans/overtime-columns-tips-plan.md).
// Pure, no Firebase - unit-tested in test/reportSiteFilter.test.mjs.
//
// A shift's site = its clock-in's siteId (no site = "unassigned"), the same
// rule as Approve Hours and getShiftData (rule 1). Every event of a session
// (breaks, clock-out) goes with its clock-in.
//
// A site filter is either null (no narrowing - every option checked) or the
// set of picked option values (job site ids + "unassigned"). The picker only
// ever offers the admin's own options; for an Admin limited to some sites the
// server applies the same filter AND their access (functions/src/shiftReads.ts),
// so a selection changed in the browser can't reach other sites.

import { canAccessSite, UNASSIGNED_SITE, type AdminAccess } from "@/lib/adminAccess";

export type ReportSiteOption = { value: string; label: string; inactive: boolean };
export type ReportSiteFilter = ReadonlySet<string> | null;

export const UNASSIGNED_LABEL = "Unassigned";

export function siteKey(siteId: string | null | undefined): string {
  return siteId ? siteId : UNASSIGNED_SITE;
}

// The picker's options: the company's job sites the admin can access (active
// first, then inactive - marked, B1), then Unassigned only when their access
// includes it (owner / Full access / All sites always do).
export function reportSiteOptions(
  sites: ReadonlyArray<{ id: string; name: string; active: boolean }>,
  access: AdminAccess
): ReportSiteOption[] {
  const mine = sites.filter((s) => canAccessSite(access, s.id));
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const options: ReportSiteOption[] = [
    ...mine.filter((s) => s.active).sort(byName),
    ...mine.filter((s) => !s.active).sort(byName),
  ].map((s) => ({ value: s.id, label: s.name || "Unnamed site", inactive: !s.active }));
  if (canAccessSite(access, null)) options.push({ value: UNASSIGNED_SITE, label: UNASSIGNED_LABEL, inactive: false });
  return options;
}

// The selection -> the filter the report runs with. null selection = every
// option checked (the default). Every option checked = no narrowing (B1:
// shifts on deleted sites still show). An empty pick never runs (the picker
// keeps one checked), but would show nothing.
export function siteFilterFor(
  options: ReadonlyArray<ReportSiteOption>,
  selected: ReadonlyArray<string> | null
): ReportSiteFilter {
  if (selected === null) return null;
  const valid = new Set(selected.filter((v) => options.some((o) => o.value === v)));
  if (options.length > 0 && valid.size === options.length) return null;
  return valid;
}

// For the server request (getShiftData siteIds): undefined = no narrowing.
export function siteIdsForServer(filter: ReportSiteFilter): string[] | undefined {
  return filter ? [...filter].sort() : undefined;
}

// Picker label for a restricted / single-option view: "Site: A".
export function singleSiteLabel(options: ReadonlyArray<ReportSiteOption>): string | null {
  return options.length === 1 ? `Site: ${options[0].label}` : null;
}

export function siteAllowed(filter: ReportSiteFilter, siteId: string | null | undefined): boolean {
  return !filter || filter.has(siteKey(siteId));
}

type SessionEvent = { id: string; employeeId?: string | null; type: string; ms: number };

// eventId -> its session's clock-in id (null = no clock-in before it in the
// list). Per employee in time order, like the report's own pairing and the
// server's.
export function sessionClockInIds(events: ReadonlyArray<SessionEvent>): Map<string, string | null> {
  const byEmployee = new Map<string, SessionEvent[]>();
  for (const e of events) {
    const emp = String(e.employeeId ?? "");
    const list = byEmployee.get(emp);
    if (list) list.push(e);
    else byEmployee.set(emp, [e]);
  }
  const out = new Map<string, string | null>();
  for (const list of byEmployee.values()) {
    const sorted = [...list].sort((a, b) => a.ms - b.ms);
    let open: string | null = null;
    for (const e of sorted) {
      if (e.type === "in") open = e.id;
      out.set(e.id, open);
      if (e.type === "out") open = null;
    }
  }
  return out;
}

// The events whose session's clock-in is on a picked site. With a filter,
// an event with no clock-in in the list (its session started outside the
// range) has no known site and is left out - the server does the same.
export function filterEventsBySite<T extends { id: string; employeeId?: string | null; type: string; siteId?: string | null }>(
  events: ReadonlyArray<T>,
  msOf: (e: T) => number,
  filter: ReportSiteFilter
): T[] {
  if (!filter) return [...events];
  const siteOfEvent = new Map(events.map((e) => [e.id, e.siteId ?? null]));
  const clockInOf = sessionClockInIds(events.map((e) => ({ id: e.id, employeeId: e.employeeId, type: e.type, ms: msOf(e) })));
  return events.filter((e) => {
    const clockInId = clockInOf.get(e.id);
    return !!clockInId && siteAllowed(filter, siteOfEvent.get(clockInId));
  });
}

// E1 change (Emilio, Nov 28): with the view narrowed to some sites, the
// Employees sheet keeps only employees with a shown shift OR assigned to a
// shown site (no assigned site = Unassigned). allowed null = no narrowing.
export function employeeInSites(
  employeeId: string,
  assignedSiteIds: ReadonlyArray<string> | undefined,
  allowed: ReadonlySet<string> | null,
  employeeIdsWithShift: ReadonlySet<string>
): boolean {
  if (!allowed) return true;
  if (employeeIdsWithShift.has(employeeId)) return true;
  const assigned = assignedSiteIds ?? [];
  if (assigned.length === 0) return allowed.has(UNASSIGNED_SITE);
  return assigned.some((id) => allowed.has(id));
}

// A note / site exit tied to a shift goes by that shift's clock-in site
// (when the clock-in is known), else by its own siteId.
export function linkedRecordAllowed(
  filter: ReportSiteFilter,
  clockInSiteById: ReadonlyMap<string, string | null>,
  clockInId: string | null | undefined,
  ownSiteId: string | null | undefined
): boolean {
  if (!filter) return true;
  if (clockInId && clockInSiteById.has(clockInId)) return siteAllowed(filter, clockInSiteById.get(clockInId));
  return siteAllowed(filter, ownSiteId);
}
