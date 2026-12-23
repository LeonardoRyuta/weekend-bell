import { describe, expect, it } from 'vitest';
import { bucketRanges } from '../lib/format';
import { market } from './fixtures';
import { centsLabel, chanceLabel, moveLabel, pickFromHash, profitLabel, rangeLabel, selectionLabel } from './words';
import { refPosition } from './ChanceBars';
import { routeOf } from '../lib/route';
import { EDGES_11, EDGES_12 } from './fixtures';

// Synthetic market: ref $100.00, default 11-range edges.
const ranges = bucketRanges(market());

describe('market page words', () => {
  it('ranges read as prices, moves as percentages', () => {
    expect(rangeLabel(ranges[5])).toBe('$99.50 – $100.50');
    expect(rangeLabel(ranges[0])).toBe('Under $94.00');
    expect(rangeLabel(ranges[10])).toBe('$106.00+');
    expect(moveLabel(ranges[0])).toBe('Below −6.00%');
    expect(moveLabel(ranges[6])).toBe('+0.50% to +1.50%');
  });

  it('a selection is one short label', () => {
    expect(selectionLabel(ranges, [5, 6])).toBe('$99.50 – $101.50');
    expect(selectionLabel(ranges, [0, 1, 2, 8, 9, 10])).toBe('Under $97.50 or $102.50+');
    expect(selectionLabel(ranges, [])).toBe('');
  });

  it('prices in cents, chances in percent, profit with its percentage', () => {
    expect(centsLabel(0.3, 100)).toBe('30¢');
    expect(centsLabel(0.004)).toBe('<1¢');
    expect(centsLabel(0.996)).toBe('99¢');
    expect(chanceLabel(0.309)).toBe('31%');
    expect(chanceLabel(0.042)).toBe('4.2%');
    expect(chanceLabel(0.0004)).toBe('<0.1%');
    expect(profitLabel(40.42, 10)).toBe('+$30.42 (304%)');
    expect(profitLabel(9.9, 10)).toBe('−$0.10 (−1%)');
  });

  it('reads the quick pick and the id from a hash route', () => {
    expect(pickFromHash('#/market/3?pick=up')).toBe('higher');
    expect(pickFromHash('#/market/3?pick=big')).toBe('big');
    expect(pickFromHash('#/market/3?pick=nope')).toBeNull();
    expect(pickFromHash('#/market/3')).toBeNull();
    expect(routeOf('#/market/12?pick=down')).toEqual(['market', '12']);
    expect(routeOf('#/bets')).toEqual(['bets']);
    expect(routeOf('')).toEqual([]);
  });

  it('the reference marker sits on the 0% edge, or inside the range holding it', () => {
    expect(refPosition(EDGES_12)).toBeCloseTo(6 / 12);
    // 11 ranges, the middle one is −0.5% to +0.5%: halfway through range 5.
    expect(refPosition(EDGES_11)).toBeCloseTo(5.5 / 11);
  });
});
