// Runs fn over items with at most `limit` in flight at once (audit 12/02:
// scheduled sweeps and bulk callables used one-at-a-time awaits).
// Results keep the input order. fn should catch its own errors when one
// failure must not stop the rest.
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

export type SweepResult = { swept: number; failed: number; skipped: number };

// Audit 12/02 (item 2): a scheduled sweep over companies - `limit` at a
// time, each in its own try/catch, none started after budgetMs (the rest
// are counted as skipped and come first next run, since the start rotates
// every rotateMs).
export async function sweepWithBudget<T>(
  label: string,
  items: readonly T[],
  idOf: (item: T) => string,
  fn: (item: T) => Promise<void>,
  opts: { limit: number; budgetMs: number; rotateMs: number; nowMs?: number }
): Promise<SweepResult> {
  const started = Date.now();
  const nowMs = opts.nowMs ?? started;
  const sorted = [...items].sort((a, b) => (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0));
  const shift = sorted.length > 0 ? Math.floor(nowMs / opts.rotateMs) % sorted.length : 0;
  const ordered = [...sorted.slice(shift), ...sorted.slice(0, shift)];
  const result: SweepResult = { swept: 0, failed: 0, skipped: 0 };
  await mapLimit(ordered, opts.limit, async (item) => {
    if (Date.now() - started >= opts.budgetMs) {
      result.skipped++;
      return;
    }
    try {
      await fn(item);
      result.swept++;
    } catch (err) {
      result.failed++;
      console.warn(`${label} failed for company`, { companyId: idOf(item), error: String(err) });
    }
  });
  if (result.failed > 0 || result.skipped > 0) console.warn(`${label} sweep`, result);
  return result;
}
