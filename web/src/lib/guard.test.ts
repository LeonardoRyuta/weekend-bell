import { describe, expect, it } from 'vitest';
import { guardUsd, guardWords } from './guard';

describe('guardWords', () => {
  it('says plainly what a lender gets', () => {
    expect(guardWords('StalePrice').state).toBe('Weekday: lenders use the live market price');
    expect(guardWords('Weekend')).toEqual({ state: 'Weekend: lenders read the forecast', chip: 'Forecast', tone: 'weekend' });
    expect(guardWords('Held').chip).toBe('Held');
    expect(guardWords('WeekendClamped').chip).toBe('Capped');
    expect(guardWords('Held').tone).toBe('held');
    expect(guardWords('Diverged').tone).toBe('refused');
    expect(guardWords('Nope').state).toBe('Refused');
  });
  it('reads 7 decimals', () => expect(guardUsd(3921100000n)).toBeCloseTo(392.11, 6));
});
