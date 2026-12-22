// One cache of market snapshots per contract, shared by every view and every client instance.
//
// What can change decides what is read:
//  - a settled or voided market never changes again: it is read once and kept;
//  - an open market is re-read with get_market only, and odds / implied_open (which depend only on
//    the market's shares) are read again only when its shares moved (a trade);
//  - a snapshot read in the last `freshMs` is reused, and reads of the same id in flight are shared,
//    so several views asking at once cost one read.
// A read that still fails after retries returns the last good snapshot, marked stale.
// Pure apart from the reads it is given; tested in marketCache.test.ts.

import { mapLimit, sleep, withRetry, SNAPSHOT_CONCURRENCY } from './snapshots';
import type { Market, MarketSnapshot } from './types';

export interface MarketReads {
  /** market_count */
  count(): Promise<number>;
  /** get_market */
  market(id: number): Promise<Market>;
  /** odds and implied_open for a market just read (implied may fall back to a local estimate). */
  derived(m: Market): Promise<{ odds: number[]; impliedOpen: number }>;
}

export interface MarketCacheOptions {
  /** Reuse a snapshot read this recently (ms). */
  freshMs?: number;
  concurrency?: number;
  tries?: number;
  baseMs?: number;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Settled and voided markets are final. */
export const isFinal = (m: Pick<Market, 'status'>) => m.status !== 'Open';

const sameShares = (a: readonly bigint[], b: readonly bigint[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export class MarketCache {
  private snaps = new Map<number, { snap: MarketSnapshot; at: number }>();
  private inflight = new Map<number, Promise<MarketSnapshot>>();
  private countAt = 0;
  private countVal: Promise<number> | null = null;
  constructor(
    private reads: MarketReads,
    private opts: MarketCacheOptions = {},
  ) {}

  private get now() {
    return this.opts.now ?? Date.now;
  }

  /** market_count, shared within freshMs. */
  count(): Promise<number> {
    const t = this.now();
    if (this.countVal && t - this.countAt < (this.opts.freshMs ?? 3000)) return this.countVal;
    this.countAt = t;
    const p = this.reads.count();
    this.countVal = p;
    p.catch(() => {
      if (this.countVal === p) this.countVal = null;
    });
    return p;
  }

  /** The cached snapshot, if any (no read). */
  peek(id: number): MarketSnapshot | undefined {
    return this.snaps.get(id)?.snap;
  }

  /** One market, read only as far as it can have changed. `force` skips the freshness reuse. */
  one(id: number, force = false): Promise<MarketSnapshot> {
    const prev = this.snaps.get(id);
    if (prev && (isFinal(prev.snap.market) || (!force && this.now() - prev.at < (this.opts.freshMs ?? 3000)))) return Promise.resolve(prev.snap);
    // A forced read (just after a trade) must not reuse a read that started before it.
    const running = this.inflight.get(id);
    if (running && !force) return running;
    const p: Promise<MarketSnapshot> = this.read(id, prev?.snap).finally(() => {
      if (this.inflight.get(id) === p) this.inflight.delete(id);
    });
    this.inflight.set(id, p);
    return p;
  }

  private async read(id: number, prev: MarketSnapshot | undefined): Promise<MarketSnapshot> {
    const market = await this.reads.market(id);
    const keep = prev && !prev.staleSinceMs && prev.market.status === market.status && sameShares(prev.market.shares, market.shares);
    const d = keep ? { odds: prev.odds, impliedOpen: prev.impliedOpen } : await this.reads.derived(market);
    const snap: MarketSnapshot = { market, odds: d.odds, impliedOpen: d.impliedOpen };
    this.snaps.set(id, { snap, at: this.now() });
    return snap;
  }

  /**
   * Many markets, at most `concurrency` reads in flight, each retried with backoff. An id whose
   * read still fails comes back as its last good snapshot (staleSinceMs); one never read is left out.
   */
  async many(ids: readonly number[]): Promise<MarketSnapshot[]> {
    const { concurrency = SNAPSHOT_CONCURRENCY, tries = 3, baseMs = 250, wait = sleep } = this.opts;
    const res = await mapLimit([...new Set(ids)], concurrency, async (id) => {
      try {
        return await withRetry(() => this.one(id), tries, baseMs, wait);
      } catch {
        const prev = this.snaps.get(id);
        return prev ? { ...prev.snap, staleSinceMs: prev.at } : null;
      }
    });
    return res.filter((x): x is MarketSnapshot => x !== null);
  }

  /** The newest `window` markets (all when null) plus `include`, newest first. */
  async list(window: number | null, include: readonly number[] = []): Promise<MarketSnapshot[]> {
    const count = await this.count();
    const from = window === null ? 0 : Math.max(0, count - window);
    const ids = Array.from({ length: count - from }, (_, i) => from + i);
    const extra = include.filter((id) => Number.isInteger(id) && id >= 0 && id < count && id < from);
    const res = await this.many([...ids, ...extra]);
    return res.sort((a, b) => b.market.id - a.market.id);
  }
}

const caches = new Map<string, MarketCache>();

/** The cache for one contract (every client instance for it shares it). */
export function marketCacheFor(key: string, make: () => MarketCache): MarketCache {
  let c = caches.get(key);
  if (!c) caches.set(key, (c = make()));
  return c;
}
