// Higher / Lower as one tap: the span of ranges above (or below) the reference price, with the
// crowd's chance, what $10 pays and how far that bet moves the forecast. Uses the same presets as the
// market page. Pure; tested in sides.test.ts.

import * as L from '../lib/lmsr';
import { refUsd, toUsdc } from '../lib/format';
import type { MarketSnapshot } from '../lib/types';
import { presetBuckets } from './presets';
import { floats, planSpan } from './span';

export type Side = 'higher' | 'lower';

export interface SideQuote {
  side: Side;
  buckets: number[];
  /** Crowd's chance it lands on this side (0..1). */
  chance: number;
  /** What `amount` pays if right (USDC), local LMSR estimate; the on-chain quote decides. */
  payout: number;
  /** payout / amount, e.g. 1.9. */
  multiple: number;
  /** The price the side is measured against (dollars): the start price or Friday's close. */
  line: number;
  /** Forecast (implied open) now and after this bet, dollars. */
  forecastNow: number;
  forecastAfter: number;
  shares: bigint[];
  estCost: number;
}

/** Odds-weighted expected price for a set of odds. */
export const forecastFor = (s: MarketSnapshot, odds: number[]) => L.impliedOpen(refUsd(s.market), odds, s.market.edges_bps);

export function sideQuote(s: MarketSnapshot, side: Side, amount: number): SideQuote | null {
  const m = s.market;
  const p = presetBuckets(m.edges_bps, side);
  if (!p.buckets.length) return null;
  const { b, prior, shares } = floats(m);
  const odds = L.prices(b, prior, shares);
  const plan = planSpan(m, p.buckets, amount);
  // The line: the range edge nearest 0 (exactly the reference when the market has a 0 bps edge).
  const k = side === 'higher' ? p.buckets[0] - 1 : p.buckets[p.buckets.length - 1];
  const edge = m.edges_bps[k] ?? 0;
  const ref = refUsd(m);
  const now = forecastFor(s, odds);
  const payout = toUsdc(plan.shares[p.buckets[0]] ?? 0n);
  return {
    side,
    buckets: p.buckets,
    chance: plan.chance,
    payout,
    multiple: amount > 0 ? payout / amount : 0,
    line: ref * (1 + edge / 10_000),
    forecastNow: now,
    forecastAfter: payout > 0 ? forecastFor(s, plan.oddsAfter) : now,
    shares: plan.shares,
    estCost: plan.estCost,
  };
}

/** "1.9x" (one decimal; two under 1.1x so "1.05x" doesn't read as "1.0x"). */
export function multipleText(x: number): string {
  if (!(x > 0)) return '–';
  return `${x < 1.1 ? x.toFixed(2) : x.toFixed(1)}x`;
}

/** "+$0.07" / "−$0.12" for a forecast move. */
export function moveText(d: number): string {
  const v = Math.abs(d);
  const s = v < 0.005 ? '$0.00' : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${d < 0 && v >= 0.005 ? '−' : '+'}${s}`;
}

/** The buy confirmation: "Bet placed: $10 on Tesla higher. Result at 22:30." */
export function boughtText(o: { amount: number; name: string; side: Side; resultAt: string }): string {
  const amt = Number.isInteger(o.amount) ? `$${o.amount}` : `$${o.amount.toFixed(2)}`;
  return `Bet placed: ${amt} on ${o.name} ${o.side}. Result at ${o.resultAt}.`;
}
