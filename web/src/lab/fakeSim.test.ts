import { describe, expect, it } from 'vitest';
import { guardPath, minutesToFull } from './fakeSim';

describe('guardPath', () => {
  it('moves at most 3% per 5 minutes toward the push', () => {
    const p = guardPath(100, 108, 100);
    expect(p[1]).toEqual({ min: 5, price: 103, refused: false });
    expect(p[2].price).toBeCloseTo(106.09, 6);
    expect(p[3].price).toBe(108);
    expect(minutesToFull(p, 108)).toBe(15);
  });
  it('passes a small push at the first refresh', () => {
    const p = guardPath(100, 102, 100);
    expect(p).toHaveLength(2);
    expect(minutesToFull(p, 102)).toBe(5);
  });
  it('a +20% push climbs $103.00, $106.09, $109.27, then $112.55 is refused and $109.27 held (the testnet closure run)', () => {
    const p = guardPath(100, 120, 100);
    expect(p.map((s) => Math.round(s.price * 100) / 100)).toEqual([100, 103, 106.09, 109.27, 109.27]);
    expect(p.slice(0, 4).every((s) => !s.refused)).toBe(true);
    expect(p[4].refused).toBe(true);
    expect(p[4].min).toBe(20);
    expect(p[4].tried).toBeCloseTo(112.55, 2);
    expect(minutesToFull(p, 120)).toBeNull();
  });
  it('refuses at the first refresh when the first step already leaves the band', () => {
    const p = guardPath(108, 130, 100);
    expect(p[1]).toMatchObject({ min: 5, price: 108, refused: true });
  });
  it('works downward', () => {
    const p = guardPath(100, 95, 100);
    expect(p[1].price).toBe(97);
    expect(p[2].price).toBe(95);
  });
});
