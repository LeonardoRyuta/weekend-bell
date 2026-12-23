import { describe, expect, it } from 'vitest';
import { EDGES_12, market } from '../trade/fixtures';
import { legStatus, legsOf, legsShort, legsSpan, payoutAt, type Leg } from './position';

const U = 10_000_000n;
const vec = (n: number, set: Record<number, bigint>) => Array.from({ length: n }, (_, i) => set[i] ?? 0n);

describe('legsOf', () => {
  const m = market(EDGES_12);
  it('reads a Higher bet as Higher than the start', () => {
    const legs = legsOf(m, vec(12, { 6: 18n * U, 7: 18n * U, 8: 18n * U, 9: 18n * U, 10: 18n * U, 11: 18n * U }));
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ kind: 'higher', short: 'Higher', long: 'Higher than $100.00', payout: 18, lo: expect.closeTo(100, 6), hi: null });
  });
  it('keeps a Higher and a Lower bet apart (never "every range")', () => {
    const legs = legsOf(m, vec(12, { 0: 9n * U, 1: 9n * U, 2: 9n * U, 3: 9n * U, 4: 9n * U, 5: 9n * U, 6: 11n * U, 7: 11n * U, 8: 11n * U, 9: 11n * U, 10: 11n * U, 11: 11n * U }));
    expect(legs.map((l) => l.kind)).toEqual(['lower', 'higher']);
    expect(legsShort(legs)).toBe('Lower + Higher');
    expect(legs[0].long).toBe('Lower than $100.00');
  });
  it('even with equal shares on both sides', () => {
    const legs = legsOf(m, Array(12).fill(5n * U));
    expect(legs.map((l) => l.kind)).toEqual(['lower', 'higher']);
  });
  it('merges a Higher bet bought twice at different sizes', () => {
    const legs = legsOf(m, vec(12, { 6: 20n * U, 7: 20n * U, 8: 20n * U, 9: 20n * U, 10: 20n * U, 11: 20n * U }).map((s, i) => (i === 11 ? s + U : s)));
    expect(legs).toHaveLength(1);
    expect(legs[0].kind).toBe('higher');
    expect(legs[0].payout).toBe(20);
  });
  it('names a middle range by its prices', () => {
    const legs = legsOf(m, vec(12, { 7: 30n * U }));
    expect(legs[0]).toMatchObject({ kind: 'range', short: '$100.50 – $101.50' });
  });
  it('is empty with no shares', () => expect(legsOf(m, Array(12).fill(0n))).toEqual([]));
});

describe('legStatus / payoutAt', () => {
  const m = market(EDGES_12);
  const [higher] = legsOf(m, vec(12, { 6: 18n * U, 7: 18n * U, 8: 18n * U, 9: 18n * U, 10: 18n * U, 11: 18n * U }));
  it('is winning above the start and losing below', () => {
    expect(legStatus(higher, 100.2)).toEqual({ winning: true, by: expect.closeTo(0.2, 6) });
    expect(legStatus(higher, 99.83).winning).toBe(false);
    expect(legStatus(higher, 100).winning).toBe(true);
  });
  it('pays only the legs that hold the price', () => {
    expect(payoutAt([higher], 101)).toBe(18);
    expect(payoutAt([higher], 99)).toBe(0);
  });
});

describe('legsSpan', () => {
  const leg = (kind: Leg['kind'], b: number[], lo: number | null, hi: number | null, short: string): Leg => ({ kind, buckets: b, payout: 1, lo, hi, short, long: short });
  it('reads touching ranges as one span', () => {
    expect(legsSpan([leg('range', [4], 40.17, 40.57, 'a'), leg('range', [5], 40.57, 40.98, 'b')])).toBe('$40.17 – $40.98');
  });
  it('keeps Higher and Lower apart', () => {
    expect(legsSpan([leg('lower', [0, 1], null, 39, 'Lower'), leg('higher', [9, 10], 41, null, 'Higher')])).toBe('Lower + Higher');
  });
});
