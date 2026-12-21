import { describe, expect, it } from 'vitest';
import { allPresets, presetBuckets } from './presets';
import { EDGES_11, EDGES_12 } from './fixtures';

describe('presets on the 11-bucket layout (no 0 bps edge)', () => {
  it('Higher / Lower fall back to ±0.5% and say so', () => {
    const up = presetBuckets(EDGES_11, 'higher');
    expect(up.buckets).toEqual([6, 7, 8, 9, 10]);
    expect(up.exact).toBe(false);
    expect(up.definition).toContain('at least 0.5% above');
    const down = presetBuckets(EDGES_11, 'lower');
    expect(down.buckets).toEqual([0, 1, 2, 3, 4]);
    expect(down.exact).toBe(false);
    expect(down.definition).toContain('more than 0.5% below');
  });

  it('Flat and Big move are exact', () => {
    expect(presetBuckets(EDGES_11, 'flat')).toMatchObject({ buckets: [5], exact: true });
    expect(presetBuckets(EDGES_11, 'big')).toMatchObject({ buckets: [0, 1, 2, 8, 9, 10], exact: true });
  });
});

describe('presets on the 12-bucket layout (with a 0 bps edge)', () => {
  it('Higher / Lower are exact and split the ladder', () => {
    const up = presetBuckets(EDGES_12, 'higher');
    const down = presetBuckets(EDGES_12, 'lower');
    expect(up).toMatchObject({ buckets: [6, 7, 8, 9, 10, 11], exact: true });
    expect(down).toMatchObject({ buckets: [0, 1, 2, 3, 4, 5], exact: true });
    expect(up.definition).toBe('Pays if Monday opens at or above Friday’s close.');
    expect([...down.buckets, ...up.buckets]).toEqual(Array.from({ length: 12 }, (_, i) => i));
  });

  it('Flat covers the two ranges either side of 0, Big move the tails', () => {
    expect(presetBuckets(EDGES_12, 'flat')).toMatchObject({ buckets: [5, 6], exact: true });
    expect(presetBuckets(EDGES_12, 'big')).toMatchObject({ buckets: [0, 1, 2, 9, 10, 11], exact: true });
  });
});

describe('unusual layouts', () => {
  it('uses the nearest edges and is honest about it', () => {
    const edges = [-500, -300, -100, 100, 300, 500];
    const flat = presetBuckets(edges, 'flat');
    expect(flat.buckets).toEqual([3]);
    expect(flat.exact).toBe(false);
    expect(flat.definition).toContain('−1.0% and +1.0%');
    const big = presetBuckets(edges, 'big');
    expect(big.buckets).toEqual([0, 1, 5, 6]);
    expect(big.exact).toBe(false);
  });

  it('every preset returns valid, sorted bucket indices', () => {
    for (const edges of [EDGES_11, EDGES_12]) {
      for (const p of allPresets(edges)) {
        expect(p.buckets.length).toBeGreaterThan(0);
        expect([...p.buckets].sort((a, b) => a - b)).toEqual(p.buckets);
        expect(p.buckets.every((i) => i >= 0 && i <= edges.length)).toBe(true);
      }
    }
  });
});
