// Reading many market snapshots without losing any: a small worker pool, retries with
// backoff, and the last good snapshot per id when a read still fails.

import type { MarketSnapshot } from './types';

export const SNAPSHOT_CONCURRENCY = 4;
/** A snapshot older than this (because reads keep failing) is worth a quiet notice. */
export const STALE_NOTICE_MS = 45_000;

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Runs fn over items with at most `limit` in flight, keeping input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

/** Tries fn up to `tries` times, waiting baseMs, 2 x baseMs, ... between attempts. */
export async function withRetry<T>(fn: () => Promise<T>, tries = 3, baseMs = 250, wait: (ms: number) => Promise<void> = sleep): Promise<T> {
  let err: unknown;
  for (let k = 0; k < tries; k++) {
    try {
      return await fn();
    } catch (e) {
      err = e;
      if (k < tries - 1) await wait(baseMs * 2 ** k);
    }
  }
  throw err;
}

export interface SnapshotLoaderOptions {
  concurrency?: number;
  tries?: number;
  baseMs?: number;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Keeps the last good snapshot per market id. `load` reads every id; an id whose read still
 * fails after retries comes back as its last good snapshot, marked with staleSinceMs. An id
 * that has never been read successfully is left out.
 */
export class SnapshotLoader {
  private last = new Map<number, { snap: MarketSnapshot; at: number }>();
  constructor(
    private read: (id: number) => Promise<MarketSnapshot>,
    private opts: SnapshotLoaderOptions = {},
  ) {}

  async load(ids: readonly number[]): Promise<MarketSnapshot[]> {
    const { concurrency = SNAPSHOT_CONCURRENCY, tries = 3, baseMs = 250, wait = sleep, now = Date.now } = this.opts;
    const res = await mapLimit(ids, concurrency, async (id) => {
      try {
        const snap = await withRetry(() => this.read(id), tries, baseMs, wait);
        this.last.set(id, { snap, at: now() });
        return snap;
      } catch {
        const prev = this.last.get(id);
        return prev ? { ...prev.snap, staleSinceMs: prev.at } : null;
      }
    });
    return res.filter((x): x is MarketSnapshot => x !== null);
  }
}

/** True when any snapshot has been stale for longer than STALE_NOTICE_MS. */
export function isNoticeablyStale(list: readonly MarketSnapshot[], nowMs: number): boolean {
  return list.some((s) => s.staleSinceMs !== undefined && nowMs - s.staleSinceMs > STALE_NOTICE_MS);
}
