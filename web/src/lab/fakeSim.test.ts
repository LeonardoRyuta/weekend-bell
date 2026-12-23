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
  it('refuses a push past 10% from Friday and holds the last price', () => {
    const p = guardPath(100, 115, 100);
    expect(p[1]).toEqual({ min: 5, price: 100, refused: true });
    expect(minutesToFull(p, 115)).toBeNull();
  });
  it('works downward', () => {
    const p = guardPath(100, 95, 100);
    expect(p[1].price).toBe(97);
    expect(p[2].price).toBe(95);
  });
});
