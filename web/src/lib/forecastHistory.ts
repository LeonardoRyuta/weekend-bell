// The forecast (implied open) over time, rebuilt from the market's trades: walk back from today's
// shares by undoing each buy and sell, then replay forward. Pure; tested in forecastHistory.test.ts.

import * as L from './lmsr';
import { pythToUsd } from './format';
import type { Market, TradeEvent } from './types';

export interface Point {
  t: number;
  v: number;
}

const toF = (x: bigint) => Number(x) / 1e7;

/** Points (ms, dollars), oldest first: the start, one per trade, and now. Trades may come newest first. */
export function forecastHistory(m: Market, trades: TradeEvent[], startMs: number, nowMs: number): Point[] {
  const ref = pythToUsd(m.ref_price, m.exponent);
  const b = toF(m.b);
  const prior = m.prior_bps.map((p) => p / 10_000);
  const at = (shares: bigint[]) => L.impliedOpen(ref, L.prices(b, prior, shares.map(toF)), m.edges_bps);
  const sorted = [...trades].sort((a, z) => a.at - z.at);
  const sign = (t: TradeEvent) => (t.kind === 'buy' ? 1n : -1n);
  // Undo every trade to reach the starting shares.
  let shares = [...m.shares];
  for (const t of sorted) shares = shares.map((x, i) => x - sign(t) * (t.shares[i] ?? 0n));
  const pts: Point[] = [{ t: Math.min(startMs, sorted[0]?.at ?? startMs), v: at(shares) }];
  for (const t of sorted) {
    shares = shares.map((x, i) => x + sign(t) * (t.shares[i] ?? 0n));
    pts.push({ t: t.at, v: at(shares) });
  }
  pts.push({ t: Math.max(nowMs, pts[pts.length - 1].t), v: at(m.shares) });
  return pts;
}
