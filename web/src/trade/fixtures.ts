// Synthetic test fixtures (no real prices).
import * as L from '../lib/lmsr';
import type { Market } from '../lib/types';

export const EDGES_11 = [...L.DEFAULT_EDGES_BPS];
export const EDGES_12 = [-600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600];

export function market(edges = EDGES_11, shares?: bigint[]): Market {
  const n = edges.length + 1;
  return {
    id: 0, symbol: 'SYNTH', feed_id: 1, funder: 'G', ref_ts_us: 0n, ref_price: 10_000_000n, exponent: -5,
    open_ts_us: 0n, close_ts: 0n, b: 1_000_000_000n, fee_bps: 100, edges_bps: edges,
    prior_bps: L.normalPriorBps(200, edges), shares: shares ?? Array(n).fill(0n), collateral: 0n, fees: 0n, deposit: 0n,
    status: 'Open', open_price: 0n, winning: 99,
  };
}
