import { describe, expect, it } from 'vitest';
import { applyTick, mergeCandles, upsertCandle } from './hlStore';

const c = (t: number, px: number) => ({ t, T: t + 59_999, c: px });

describe('applyTick', () => {
  it('moves the current minute and opens the next', () => {
    const a = applyTick([c(0, 10)], 11, 30_000);
    expect(a).toEqual([c(0, 11)]);
    expect(applyTick(a, 12, 61_000)).toEqual([c(0, 11), c(60_000, 12)]);
  });
  it('ignores ticks older than the last candle and bad prices', () => {
    expect(applyTick([c(60_000, 10)], 9, 1000)).toEqual([c(60_000, 10)]);
    expect(applyTick([c(0, 10)], 0, 1000)).toEqual([c(0, 10)]);
  });
});

describe('mergeCandles', () => {
  it('takes the snapshot but keeps newer ticks', () => {
    expect(mergeCandles([c(0, 1), c(60_000, 2), c(120_000, 3)], [c(0, 1.5), c(60_000, 2.5)])).toEqual([c(0, 1.5), c(60_000, 2.5), c(120_000, 3)]);
  });
  it('keeps the old list on an empty snapshot', () => expect(mergeCandles([c(0, 1)], [])).toEqual([c(0, 1)]));
});

describe('upsertCandle', () => {
  it('keeps the history when the socket sends the current candle', () => {
    expect(upsertCandle([c(0, 1), c(60_000, 2)], c(60_000, 2.5))).toEqual([c(0, 1), c(60_000, 2.5)]);
    expect(upsertCandle([c(0, 1)], c(60_000, 2))).toEqual([c(0, 1), c(60_000, 2)]);
  });
});
