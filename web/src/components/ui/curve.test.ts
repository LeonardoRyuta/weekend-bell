import { describe, expect, it } from 'vitest';
import { between, densities, heightAt, knots, rangeAt, rangeSpans, runs, smoothArea, smoothLine, tapSelect, xForBps } from './curve';

const EDGES = [-600, -400, -250, -150, -50, 50, 150, 250, 400, 600];

describe('rangeSpans', () => {
  it('tiles 0..1 without gaps, one span per range', () => {
    const s = rangeSpans(EDGES);
    expect(s).toHaveLength(11);
    expect(s[0].x0).toBe(0);
    expect(s[10].x1).toBe(1);
    for (let i = 1; i < s.length; i++) expect(s[i].x0).toBeCloseTo(s[i - 1].x1, 12);
  });
  it('is symmetric for symmetric edges and keeps narrow ranges tappable', () => {
    const s = rangeSpans(EDGES);
    expect(s[5].x0 + s[5].x1).toBeCloseTo(1, 9);
    const w = (i: number) => s[i].x1 - s[i].x0;
    expect(w(5)).toBeGreaterThan(0.06);
    expect(w(0)).toBeGreaterThan(w(5));
  });
});

describe('xForBps', () => {
  it('puts 0 bps in the middle for symmetric edges and is monotone', () => {
    const s = rangeSpans(EDGES);
    expect(xForBps(0, EDGES, s)).toBeCloseTo(0.5, 9);
    let prev = -1;
    for (let b = -900; b <= 900; b += 25) {
      const x = xForBps(b, EDGES, s);
      expect(x).toBeGreaterThanOrEqual(prev);
      prev = x;
    }
    expect(xForBps(-5000, EDGES, s)).toBe(0);
    expect(xForBps(5000, EDGES, s)).toBe(1);
  });
  it('lands an edge exactly on its range boundary', () => {
    const s = rangeSpans(EDGES);
    expect(xForBps(-50, EDGES, s)).toBeCloseTo(s[4].x1, 9);
    expect(rangeAt(xForBps(10, EDGES, s), s)).toBe(5);
  });
});

describe('silhouette', () => {
  it('scales densities to a max of 1 and keeps area proportional to odds', () => {
    const s = rangeSpans(EDGES);
    const odds = [0.01, 0.02, 0.05, 0.1, 0.15, 0.3, 0.15, 0.1, 0.07, 0.03, 0.02];
    const d = densities(odds, s);
    expect(Math.max(...d)).toBeCloseTo(1, 9);
    const areas = d.map((h, i) => h * (s[i].x1 - s[i].x0));
    expect(areas[5] / areas[0]).toBeCloseTo(30, 6);
  });
  it('draws a finite, closed path that never goes below the baseline', () => {
    const s = rangeSpans(EDGES);
    const pts = knots([0.01, 0.02, 0.05, 0.1, 0.15, 0.3, 0.15, 0.1, 0.07, 0.03, 0.02], s);
    const line = smoothLine(pts, 1000, 300);
    expect(line.startsWith('M0,300')).toBe(true);
    expect(line).not.toMatch(/NaN|Infinity/);
    const ys = [...line.matchAll(/[ ,](-?\d+(?:\.\d+)?)(?= |C|$)/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeLessThanOrEqual(300.01);
    expect(smoothArea(pts, 1000, 300).endsWith('Z')).toBe(true);
    expect(heightAt(0.5, pts)).toBeGreaterThan(0.9);
    expect(heightAt(0, pts)).toBe(0);
  });
  it('copes with flat and zero odds', () => {
    const s = rangeSpans([0]);
    expect(smoothLine(knots([0, 0], s), 100, 10)).not.toMatch(/NaN/);
  });
});

describe('selection', () => {
  it('taps pick, clear, span and restart', () => {
    expect(tapSelect([], 3)).toEqual([3]);
    expect(tapSelect([3], 3)).toEqual([]);
    expect(tapSelect([3], 6)).toEqual([3, 4, 5, 6]);
    expect(tapSelect([6], 3)).toEqual([3, 4, 5, 6]);
    expect(tapSelect([3, 4], 8)).toEqual([8]);
    expect(between(2, 2)).toEqual([2]);
  });
  it('groups runs', () => {
    expect(runs([6, 1, 2, 3])).toEqual([
      [1, 3],
      [6, 6],
    ]);
    expect(runs([])).toEqual([]);
  });
});
