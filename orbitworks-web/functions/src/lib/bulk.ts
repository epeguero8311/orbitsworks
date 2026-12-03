import { HttpsError } from "firebase-functions/v2/https";

// Audit 12/02 (item 2): every bulk callable answers row by row, so one bad
// row never hides what did land. reason = an error code, never a message
// with data in it.
export type BulkFailure = { id: string; reason: string };
export type BulkResult = { succeeded: string[]; failed: BulkFailure[] };

// Firestore allows 500 writes per batch; stay well under it.
export const MAX_BATCH_WRITES = 450;

export function failureReason(err: unknown): string {
  return err instanceof HttpsError ? err.code : "internal";
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// Ids from request data: strings, trimmed, de-duplicated, non-empty.
export function readIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map((id) => String(id).trim()).filter((id) => id.length > 0)));
}
