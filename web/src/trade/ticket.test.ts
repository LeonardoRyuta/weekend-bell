import { describe, expect, it } from 'vitest';
import { bucketRanges } from '../lib/format';
import { describeBuckets, formatTicket, runs } from './ticket';
import { market } from './fixtures';

// Synthetic market: ref $100.00, default 11-bucket edges. Monday 28 Dec 2026 09:30 ET = 14:30 UTC.
const m = market();
const ranges = bucketRanges(m);
const open = new Date('2026-12-28T14:30:00.000Z');
const pay = (buckets: number[], x: number) => ranges.map((_, i) => (buckets.includes(i) ? x : 0));

describe('ticket text', () => {
  it('the headline names the price range, the time and the payout', () => {
    const t = formatTicket({ symbol: 'SYNTH', ranges, payouts: pay([5, 6], 104.91), cost: 16.81, chance: 0.15, openDate: open, oracle: 'pyth' });
    expect(t.headline).toBe('If SYNTH opens between $99.50 and $101.50 on Monday 28 Dec, 09:30 ET you receive $104.91.');
    expect(t.pay).toBe('You pay $16.81 now.');
    expect(t.maxLoss).toBe('Max loss $16.81.');
    expect(t.implied).toBe('Implied probability 16.0%: you pay 16¢ for each $1 you can win.');
    expect(t.chance).toBe('The market gave this 15.0% before your trade.');
    expect(t.settlement).toContain('Pyth price signed at exactly 09:30:00.000');
  });

  it('tails and split sets read naturally', () => {
    expect(describeBuckets(ranges, [0])).toBe('below $94.00');
    expect(describeBuckets(ranges, [10])).toBe('at $106.00 or higher');
    expect(describeBuckets(ranges, [0, 1, 2, 8, 9, 10])).toBe('below $97.50 or at $102.50 or higher');
    expect(runs([9, 0, 1, 10])).toEqual([[0, 1], [9, 10]]);
  });

  it('uneven payouts (a drawing) give a range of payouts', () => {
    const payouts = ranges.map((_, i) => (i === 6 ? 30 : i === 7 ? 12.5 : 0));
    const t = formatTicket({ symbol: 'SYNTH', ranges, payouts, cost: 6, chance: 0.3, openDate: open, oracle: 'synthetic' });
    expect(t.headline).toContain('between $12.50 and $30.00, depending on the range');
    expect(t.settlement).toContain('not by Pyth');
  });

  it('replays use the past tense', () => {
    const t = formatTicket({ symbol: 'SYNTH', ranges, payouts: pay([0], 5), cost: 1, chance: 0.1, openDate: open, oracle: 'synthetic', past: true });
    expect(t.headline).toBe('If SYNTH opened below $94.00 on Monday 28 Dec, 09:30 ET you receive $5.00.');
  });

  it('practice rounds name the settle time in the viewer zone, never a replay', () => {
    const t = formatTicket({ symbol: 'SYNTH_A', ranges, payouts: pay([0], 5), cost: 1, chance: 0.1, openDate: open, oracle: 'synthetic', practice: true, timeZone: 'UTC' });
    expect(t.headline).toBe('If SYNTH_A settles below $94.00 at 14:30 (your time) you receive $5.00.');
    expect(t.settlement).toMatch(/^Practice round: settles at 14:30 \(your time\)/);
    expect(t.settlement).toContain('not Pyth');
    expect(t.headline).not.toMatch(/replay|opened/i);
  });

  it('empty trade asks for a pick', () => {
    const t = formatTicket({ symbol: 'SYNTH', ranges, payouts: pay([], 0), cost: 0, chance: 0, openDate: open, oracle: 'mock' });
    expect(t.headline).toMatch(/^Pick at least one range/);
    expect(t.implied).toBe('');
  });
});
