// Audit 12/02 (item 2): the bulk callables (deactivateEmployeesBulk,
// deleteEmployeesBulk, setApprovalStatusBulk) answer row by row:
// { succeeded: [ids], failed: [{ id, reason }] }. reason is an error code.
export type BulkFailure = { id: string; reason: string };
export type BulkResult = { succeeded: string[]; failed: BulkFailure[] };

// Rows that really failed. "not-found" = already gone (deleted / never
// existed), which is what the caller wanted anyway.
export function realFailures(result: unknown): BulkFailure[] {
  const failed = (result as Partial<BulkResult> | null | undefined)?.failed;
  if (!Array.isArray(failed)) return [];
  return failed.filter((f) => f && f.reason !== "not-found");
}

export function chunkIds(ids: string[], size: number): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

export class BulkPartialError extends Error {
  failed: BulkFailure[];
  constructor(failed: BulkFailure[]) {
    super(`${failed.length} row(s) could not be updated.`);
    this.name = "BulkPartialError";
    this.failed = failed;
  }
}
