// One-click presets, mapped onto whatever bucket edges a market has.
//
// The contract settles on gap = floor((open - ref) * 1e4 / ref) in bps and bucket k holds
// edges[k-1] <= gap < edges[k]. So "gap >= e" means "open >= ref * (1 + e/1e4)" and
// "gap < e" means "open < ref * (1 + e/1e4)". A preset is exact when the market has the
// edge it needs (e.g. a 0 bps edge for Higher / Lower); otherwise we use the nearest edge
// and say so in the definition.

import { signedPct } from '../lib/format';

export type PresetId = 'higher' | 'lower' | 'flat' | 'big';

export interface Preset {
  id: PresetId;
  label: string;
  /** Buckets to buy (ascending). Empty when the market's edges cannot express it. */
  buckets: number[];
  /** True when the buckets match the label exactly. */
  exact: boolean;
  /** Plain-language definition of what pays, using the edges actually used. */
  definition: string;
}

const FLAT_BPS = 50;
const BIG_BPS = 250;

const pctText = (bps: number) => signedPct(Math.abs(bps), bps % 100 === 0 ? 0 : 1).replace('+', '');

/** Index of the edge closest to target, among edges passing the filter; -1 if none. */
function nearestEdge(edges: number[], target: number, ok: (e: number) => boolean): number {
  let best = -1;
  edges.forEach((e, k) => {
    if (!ok(e)) return;
    if (best < 0 || Math.abs(e - target) < Math.abs(edges[best] - target)) best = k;
  });
  return best;
}

/** Buckets with gap >= edges[k]: k+1 .. n-1. */
const above = (k: number, n: number) => Array.from({ length: n - 1 - k }, (_, j) => k + 1 + j);
/** Buckets with gap < edges[k]: 0 .. k. */
const below = (k: number) => Array.from({ length: k + 1 }, (_, j) => j);

export function presetBuckets(edges: number[], id: PresetId): Preset {
  const n = edges.length + 1;
  switch (id) {
    case 'higher': {
      // Smallest edge >= 0.
      const k = nearestEdge(edges, 0, (e) => e >= 0);
      if (k < 0) return { id, label: 'Higher than Friday', buckets: [], exact: false, definition: 'Not available on this market.' };
      const e = edges[k];
      return {
        id,
        label: 'Higher than Friday',
        buckets: above(k, n),
        exact: e === 0,
        definition: e === 0 ? 'Pays if Monday opens at or above Friday’s close.' : `Pays if Monday opens at least ${pctText(e)} above Friday’s close (this market has no exact “higher” range).`,
      };
    }
    case 'lower': {
      // Largest edge <= 0.
      const k = nearestEdge(edges, 0, (e) => e <= 0);
      if (k < 0) return { id, label: 'Lower than Friday', buckets: [], exact: false, definition: 'Not available on this market.' };
      const e = edges[k];
      return {
        id,
        label: 'Lower than Friday',
        buckets: below(k),
        exact: e === 0,
        definition: e === 0 ? 'Pays if Monday opens below Friday’s close.' : `Pays if Monday opens more than ${pctText(e)} below Friday’s close (this market has no exact “lower” range).`,
      };
    }
    case 'flat': {
      const lo = nearestEdge(edges, -FLAT_BPS, (e) => e < 0);
      const hi = nearestEdge(edges, FLAT_BPS, (e) => e > 0);
      if (lo < 0 || hi < 0) return { id, label: 'Flat (±0.5%)', buckets: [], exact: false, definition: 'Not available on this market.' };
      const buckets = Array.from({ length: hi - lo }, (_, j) => lo + 1 + j);
      const exact = edges[lo] === -FLAT_BPS && edges[hi] === FLAT_BPS;
      return {
        id,
        label: 'Flat (±0.5%)',
        buckets,
        exact,
        definition: exact
          ? 'Pays if Monday opens within 0.5% of Friday’s close (from 0.5% below up to, but not including, 0.5% above).'
          : `Pays if Monday opens between ${signedPct(edges[lo], 1)} and ${signedPct(edges[hi], 1)} of Friday’s close (closest ranges this market has).`,
      };
    }
    case 'big': {
      const lo = nearestEdge(edges, -BIG_BPS, (e) => e < 0);
      const hi = nearestEdge(edges, BIG_BPS, (e) => e > 0);
      if (lo < 0 || hi < 0) return { id, label: 'Big move (>±2.5%)', buckets: [], exact: false, definition: 'Not available on this market.' };
      const exact = edges[lo] === -BIG_BPS && edges[hi] === BIG_BPS;
      return {
        id,
        label: 'Big move (>±2.5%)',
        buckets: [...below(lo), ...above(hi, n)],
        exact,
        definition: exact
          ? 'Pays if Monday opens more than 2.5% below Friday’s close, or 2.5% or more above it.'
          : `Pays if Monday opens more than ${pctText(edges[lo])} below Friday’s close, or ${pctText(edges[hi])} or more above it (closest ranges this market has).`,
      };
    }
  }
}

export const PRESET_IDS: PresetId[] = ['higher', 'lower', 'flat', 'big'];

export const allPresets = (edges: number[]) => PRESET_IDS.map((id) => presetBuckets(edges, id));
