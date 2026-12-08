// Who gets deactivated when a company drops to Free (webhook
// autoRevertToFree). Pure so it can be checked on its own.
//
// Cancel at period end (docs/custom-card-plan.md, Phase A): the ids the
// admin picked when they canceled (pendingCancel.deactivateEmployeeIds) go
// first - only those still active, and never more than needed to fit the
// cap (if others were deactivated since, fewer picks are needed). Anyone
// still over the cap after that (e.g. added after the cancel) is trimmed
// the old way: non-supervisors first, randomly among them, supervisors only
// if that alone isn't enough.

export type RevertEmployee = { id: string; isSupervisor: boolean };

export function pickEmployeesToDeactivate<T extends RevertEmployee>(
  activeEmployees: T[],
  savedIds: readonly string[],
  cap: number,
  shuffle: (arr: T[]) => T[]
): T[] {
  const excess = activeEmployees.length - cap;
  if (excess <= 0) return [];

  const byId = new Map(activeEmployees.map((e) => [e.id, e]));
  const picked: T[] = [];
  for (const id of savedIds) {
    if (picked.length >= excess) break;
    const emp = byId.get(id);
    if (emp && !picked.includes(emp)) picked.push(emp);
  }

  const remaining = excess - picked.length;
  if (remaining <= 0) return picked;

  const rest = activeEmployees.filter((e) => !picked.includes(e));
  const nonSupervisors = shuffle(rest.filter((e) => !e.isSupervisor));
  const supervisors = shuffle(rest.filter((e) => e.isSupervisor));
  return picked.concat(nonSupervisors.concat(supervisors).slice(0, remaining));
}
