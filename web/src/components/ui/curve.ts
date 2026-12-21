// Geometry for the bell curve: the market's odds over its price ranges, drawn as one smooth
// silhouette. Pure functions; tested in curve.test.ts.
//
// The x axis is a blend of a true price axis and equal-width ranges, so the narrow middle
// ranges stay wide enough to tap. Heights are odds divided by drawn width, so the AREA over
// each range is its chance (an honest picture even though the axis is blended). The two
// open-ended outer ranges are drawn as wide as their neighbours.

export interface Span {
  /** Left edge, 0..1 of the plot width. */
  x0: number;
  /** Right edge, 0..1. */
  x1: number;
}

/** Share of the axis given to equal-width ranges (the rest follows price). */
export const EQUAL_SHARE = 0.4;
/** The open-ended outer ranges are drawn this fraction as wide as their neighbours. */
export const TAIL = 0.6;

function boundsOf(edges: number[]): number[] {
  const first = edges.length > 1 ? edges[1] - edges[0] : 100;
  const last = edges.length > 1 ? edges[edges.length - 1] - edges[edges.length - 2] : 100;
  return [edges[0] - first * TAIL, ...edges, edges[edges.length - 1] + last * TAIL];
}

/** Where each range sits on the 0..1 axis. `edges` are the inner boundaries in bps, ascending. */
export function rangeSpans(edges: number[], equalShare = EQUAL_SHARE): Span[] {
  const n = edges.length + 1;
  if (edges.length === 0) return [{ x0: 0, x1: 1 }];
  const bounds = boundsOf(edges);
  const total = bounds[n] - bounds[0];
  const spans: Span[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) {
    const w = equalShare / n + (1 - equalShare) * ((bounds[i + 1] - bounds[i]) / total);
    spans.push({ x0: x, x1: x + w });
    x += w;
  }
  // Remove float drift so the last edge is exactly 1.
  spans[n - 1].x1 = 1;
  return spans;
}

/** x (0..1) for a move in bps, linear inside its range; clamps to the drawn tails. */
export function xForBps(bps: number, edges: number[], spans: Span[]): number {
  const n = spans.length;
  if (edges.length === 0) return 0.5;
  const bounds = boundsOf(edges);
  if (bps <= bounds[0]) return 0;
  if (bps >= bounds[n]) return 1;
  for (let i = 0; i < n; i++) {
    if (bps <= bounds[i + 1]) {
      const t = (bps - bounds[i]) / (bounds[i + 1] - bounds[i]);
      return spans[i].x0 + t * (spans[i].x1 - spans[i].x0);
    }
  }
  return 1;
}

/** Which range an x (0..1) falls in. */
export function rangeAt(x: number, spans: Span[]): number {
  for (let i = 0; i < spans.length; i++) if (x < spans[i].x1) return i;
  return spans.length - 1;
}

/** Density per range (odds / drawn width), scaled so the tallest is 1. */
export function densities(odds: number[], spans: Span[]): number[] {
  const d = odds.map((p, i) => Math.max(0, p) / Math.max(1e-9, spans[i].x1 - spans[i].x0));
  const max = Math.max(...d, 1e-9);
  return d.map((v) => v / max);
}

export interface Pt {
  x: number;
  y: number;
}

/**
 * The silhouette's knots: zero at both ends, each range's density at its centre, lightly
 * smoothed (1-2-1) so one thin range doesn't read as a notch. The exact odds are in the list.
 */
export function knots(odds: number[], spans: Span[], scale = 1, smooth = true): Pt[] {
  const raw = densities(odds, spans);
  const sm = smooth && raw.length > 2 ? raw.map((v, i) => (i === 0 || i === raw.length - 1 ? v : (raw[i - 1] + 2 * v + raw[i + 1]) / 4)) : raw;
  const top = Math.max(...sm, 1e-9);
  const d = sm.map((v) => v / top);
  return [{ x: 0, y: 0 }, ...spans.map((s, i) => ({ x: (s.x0 + s.x1) / 2, y: d[i] * scale })), { x: 1, y: 0 }];
}

/**
 * Monotone cubic (Fritsch–Carlson) through the knots, as SVG path commands in a W×H box
 * with y up from the baseline. Monotone so the curve never dips below zero or overshoots.
 */
export function smoothLine(pts: Pt[], W: number, H: number, top = 0): string {
  const n = pts.length;
  if (n < 2) return '';
  const X = pts.map((p) => p.x * W);
  const Y = pts.map((p) => H - p.y * (H - top));
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(X[i + 1] - X[i]);
    m.push((Y[i + 1] - Y[i]) / (dx[i] || 1e-9));
  }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  const f = (v: number) => Math.round(v * 100) / 100;
  let d = `M${f(X[0])},${f(Y[0])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${f(X[i] + h)},${f(Y[i] + t[i] * h)} ${f(X[i + 1] - h)},${f(Y[i + 1] - t[i + 1] * h)} ${f(X[i + 1])},${f(Y[i + 1])}`;
  }
  return d;
}

/** The same curve closed along the baseline, for fills. */
export function smoothArea(pts: Pt[], W: number, H: number, top = 0): string {
  const line = smoothLine(pts, W, H, top);
  return line ? `${line}L${W},${H}L0,${H}Z` : '';
}

/** Height of the drawn curve (0..1 of the plot) at x, sampled from the knots linearly; good enough for needles. */
export function heightAt(x: number, pts: Pt[]): number {
  for (let i = 0; i < pts.length - 1; i++) {
    if (x <= pts[i + 1].x) {
      const t = (x - pts[i].x) / (pts[i + 1].x - pts[i].x || 1e-9);
      // Smoothstep between knots, closer to the drawn cubic than a straight line.
      const s = t * t * (3 - 2 * t);
      return pts[i].y + (pts[i + 1].y - pts[i].y) * s;
    }
  }
  return 0;
}

/** Contiguous span from a to b, inclusive. */
export const between = (a: number, b: number): number[] => {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
};

/**
 * Tap-to-select rule shared by pointer and keyboard:
 * nothing picked → pick i; one picked and i is it → clear; one picked → span to i;
 * a span picked → start again at i.
 */
export function tapSelect(current: number[], i: number): number[] {
  if (current.length === 0) return [i];
  if (current.length === 1) return current[0] === i ? [] : between(current[0], i);
  return [i];
}

/** Group selected ranges into contiguous runs, e.g. [1,2,3,6] → [[1,3],[6,6]]. */
export function runs(selected: number[]): [number, number][] {
  const s = [...new Set(selected)].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const i of s) {
    const lastRun = out[out.length - 1];
    if (lastRun && i === lastRun[1] + 1) lastRun[1] = i;
    else out.push([i, i]);
  }
  return out;
}
