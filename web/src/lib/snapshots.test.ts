import { describe, expect, it } from 'vitest';
import { SnapshotLoader, isNoticeablyStale, mapLimit, withRetry } from './snapshots';
import type { MarketSnapshot } from './types';

const snap = (id: number, impliedOpen = 100): MarketSnapshot =>
  ({ market: { id } as MarketSnapshot['market'], odds: [1], impliedOpen });
const noWait = () => Promise.resolve();

describe('mapLimit', () => {
  it('keeps order and never runs more than the limit at once', async () => {
    let active = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1 + (n % 3)));
      active--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
    expect(peak).toBe(4);
  });
});

describe('withRetry', () => {
  it('backs off and succeeds on a later try', async () => {
    const waits: number[] = [];
    let n = 0;
    const v = await withRetry(async () => (++n < 3 ? Promise.reject(new Error('busy')) : 'ok'), 3, 100, async (ms) => void waits.push(ms));
    expect(v).toBe('ok');
    expect(waits).toEqual([100, 200]);
  });
  it('gives up after the last try', async () => {
    await expect(withRetry(() => Promise.reject(new Error('down')), 2, 1, noWait)).rejects.toThrow('down');
  });
});

describe('SnapshotLoader', () => {
  it('returns all six rounds when one read fails once (retry), none dropped', async () => {
    const failedOnce = new Set<number>();
    const l = new SnapshotLoader(async (id) => {
      if (id === 3 && !failedOnce.has(id)) {
        failedOnce.add(id);
        throw new Error('429');
      }
      return snap(id);
    }, { wait: noWait });
    const out = await l.load([0, 1, 2, 3, 4, 5]);
    expect(out.map((s) => s.market.id)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(out.every((s) => s.staleSinceMs === undefined)).toBe(true);
  });

  it('keeps the last good snapshot when every retry fails, marked stale', async () => {
    let t = 1_000;
    let down = false;
    const l = new SnapshotLoader(async (id) => {
      if (down && id === 2) throw new Error('timeout');
      return snap(id, 100 + t);
    }, { wait: noWait, now: () => t });
    await l.load([1, 2]);
    down = true;
    t = 20_000;
    const out = await l.load([1, 2]);
    expect(out.map((s) => s.market.id)).toEqual([1, 2]);
    expect(out[1].impliedOpen).toBe(1_100);
    expect(out[1].staleSinceMs).toBe(1_000);
    expect(out[0].staleSinceMs).toBeUndefined();
    expect(isNoticeablyStale(out, 20_000)).toBe(false);
    expect(isNoticeablyStale(out, 60_000)).toBe(true);
  });

  it('leaves out a round it has never read', async () => {
    const l = new SnapshotLoader(async (id) => (id === 1 ? Promise.reject(new Error('x')) : snap(id)), { wait: noWait, tries: 1 });
    expect((await l.load([0, 1])).map((s) => s.market.id)).toEqual([0]);
  });
});
