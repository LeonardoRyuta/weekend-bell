import { describe, expect, it } from 'vitest';
import { bucketRanges } from '../lib/format';
import { buyButton, describeBuckets, formatTicket, runs, shortRange } from './ticket';
import { market } from './fixtures';

// Synthetic market: ref $100.00, default 11-range edges. Monday 28 Dec 2026 09:30 ET = 14:30 UTC.
const m = market();
const ranges = bucketRanges(m);
const open = new Date('2026-12-28T14:30:00.000Z');
const pay = (buckets: number[], x: number) => ranges.map((_, i) => (buckets.includes(i) ? x : 0));

describe('ticket text', () => {
  it('the headline names the range, the time and the payout; rows say pay, get, lose', () => {
    const t = formatTicket({ symbol: 'TSLA', ranges, payouts: pay([5, 6], 104.91), cost: 16.81, chance: 0.15, chanceAfter: 0.17, openDate: open });
    expect(t.headline).toBe('If TSLA opens between $99.50 and $101.50 on Monday 28 Dec, 09:30 ET, you get $104.91.');
    expect(t.pay).toBe('$16.81');
    expect(t.get).toBe('$104.91');
    expect(t.maxLoss).toBe('$16.81');
    expect(t.chance).toBe('15% chance');
    expect(t.perDollar).toBe('$1 pays $6.24');
    expect(t.warn).toBeNull();
    expect(t.details[0]).toBe('Your buy moves the crowd’s chance from 15% to 17%.');
    expect(t.details.join(' ')).toMatch(/1% fee/);
  });

  it('tails and split sets read naturally', () => {
    expect(describeBuckets(ranges, [0])).toBe('below $94.00');
    expect(describeBuckets(ranges, [10])).toBe('at $106.00 or higher');
    expect(describeBuckets(ranges, [0, 1, 2, 8, 9, 10])).toBe('below $97.50 or at $102.50 or higher');
    expect(runs([9, 0, 1, 10])).toEqual([[0, 1], [9, 10]]);
    expect(shortRange(ranges, [5])).toBe('$99.50–$100.50');
    expect(shortRange(ranges, [0])).toBe('under $94.00');
    expect(shortRange(ranges, [0, 10])).toBe('2 ranges');
  });

  it('uneven payouts (a drawing) give a span of payouts', () => {
    const payouts = ranges.map((_, i) => (i === 6 ? 30 : i === 7 ? 12.5 : 0));
    const t = formatTicket({ symbol: 'TSLA', ranges, payouts, cost: 6, chance: 0.3, openDate: open });
    expect(t.headline).toContain('between $12.50 and $30.00, depending on the range');
    expect(t.get).toBe('$12.50 to $30.00');
  });

  it('replays use the past tense; practice rounds use the viewer’s time', () => {
    expect(formatTicket({ symbol: 'TSLA', ranges, payouts: pay([0], 5), cost: 1, chance: 0.1, openDate: open, past: true }).headline).toBe(
      'If TSLA opened below $94.00 on Monday 28 Dec, 09:30 ET, you get $5.00.',
    );
    const p = formatTicket({ symbol: 'Practice stock A', ranges, payouts: pay([0], 5), cost: 1, chance: 0.1, openDate: open, practice: true, timeZone: 'UTC' });
    expect(p.headline).toBe('If Practice stock A ends below $94.00 at 14:30 your time, you get $5.00.');
    expect(p.headline).not.toMatch(/Monday|Friday|opened/);
  });

  it('caps the chance at 100% and warns when you cannot come out ahead', () => {
    const all = Array.from({ length: 10 }, (_, i) => i);
    const t = formatTicket({ symbol: 'X', ranges, payouts: pay(all, 9.99), cost: 10, chance: 1.001, openDate: open });
    expect(t.chance).toBe('100% chance');
    expect(t.warn).toMatch(/no more than you pay/);
  });

  it('empty trade asks for a pick', () => {
    const t = formatTicket({ symbol: 'X', ranges, payouts: pay([], 0), cost: 0, chance: 0, openDate: open });
    expect(t.headline).toBe('Pick a range to see what you would get.');
    expect(t.perDollar).toBe('');
    expect(t.details).toEqual([]);
  });
});

describe('buy button', () => {
  const base = { busy: false, budget: 10, hasTrade: true, draw: false, allPicked: false, quote: 10, signedIn: true, balance: 1000, range: '$99.50–$100.50' };
  it('names the action', () => expect(buyButton(base)).toEqual({ label: 'Buy $10', disabled: false }));
  it('names what is missing', () => {
    expect(buyButton({ ...base, hasTrade: false }).label).toBe('Pick a range');
    expect(buyButton({ ...base, budget: 0 }).label).toBe('Enter an amount');
    expect(buyButton({ ...base, allPicked: true }).label).toBe('Drop at least one range');
    expect(buyButton({ ...base, quote: null }).label).toBe('Getting a price…');
    expect(buyButton({ ...base, signedIn: false })).toEqual({ label: 'Sign in to buy', disabled: false });
    expect(buyButton({ ...base, balance: 4.2 })).toEqual({ label: 'You have $4.20: lower the amount', disabled: true });
    expect(buyButton({ ...base, balance: 0 })).toEqual({ label: 'Get test dollars first', disabled: true });
  });
  it('blocks double submits', () => {
    expect(buyButton({ ...base, busy: true })).toEqual({ label: 'Buying…', disabled: true });
    expect(buyButton({ ...base, justBought: true }).disabled).toBe(true);
  });
});

describe('whereNoun', () => {
  it('turns the ticket phrase into a noun', async () => {
    const { whereNoun } = await import('./ticket');
    expect(whereNoun('at $589.85 or higher')).toBe('$589.85 or higher');
    expect(whereNoun('between $99.50 and $100.50 or below $94.00')).toBe('$99.50 to $100.50 or below $94.00');
    expect(whereNoun('at any price')).toBe('every range');
  });
});
