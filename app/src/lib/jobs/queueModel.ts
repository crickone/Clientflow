/**
 * Pure durable-job scheduling math and bounded-concurrency pool runner.
 */

export const BASE_BACKOFF_MS = 15_000; // 15s on first retry
export const MAX_BACKOFF_MS = 60 * 60 * 1000; // 1h ceiling

/** Deterministic exponential retry delay: 15s, 30s, 60s, 120s, ... capped at 1h. */
export function computeBackoffMs(attemptNumber: number): number {
  const n = Math.max(1, Math.floor(attemptNumber));
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, n - 1));
}

/**
 * Execute `worker` over `items` with at most `concurrency` promises in flight
 * at once. Preserves ordering of return values and never aborts sibling items
 * when one throws if the caller handles errors inside `worker`.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency)));
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function loop(): Promise<void> {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx]!, idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => loop()));
  return results;
}
