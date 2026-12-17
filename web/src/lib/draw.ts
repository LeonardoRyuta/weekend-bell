// Draw-your-prediction: turn a drawn belief (or an Up/Down group) into a share vector
// the contract accepts, sized to a budget. Pure functions; tested in draw.test.ts.

import * as L from './lmsr';
import { fromUsdc, toUsdc } from './format';
import type { Market } from './types';

export interface TradePlan {
  /** Shares to buy per bucket, in token base units (1e7 = one share paying 1 USDC). */
  shares: bigint[];
  /** Estimated total cost incl. fee, USDC (local preview; the contract quote is authoritative). */
  estCost: number;
  /** For drawings: the cost of expressing the whole drawing. */
  fullCost: number;
  /** Fraction of the drawing the budget pays for (1 = fully expressed). */
  scale: number;
  /** Market odds after the trade. */
  oddsAfter: number[];
}

export function marketFloats(m: Market) {
  return {
    b: toUsdc(m.b),
    prior: m.prior_bps.map((p) => p / 10_000),
    shares: m.shares.map(toUsdc),
  };
}

/** Shares below this (in USDC) are dropped: dust that only costs gas to carry. */
const DUST = 0.01;

function finish(m: Market, delta: number[], scaled: L.ScaledTrade): TradePlan {
  const { b, prior, shares } = marketFloats(m);
  const clean = delta.map((d) => (d >= DUST ? d : 0));
  const sharesBig = clean.map(fromUsdc);
  const after = shares.map((s, i) => s + toUsdc(sharesBig[i]));
  return {
    shares: sharesBig,
    estCost: L.withBuyFee(L.buyCost(b, prior, shares, sharesBig.map(toUsdc)), m.fee_bps),
    fullCost: scaled.fullCost,
    scale: scaled.scale,
    oddsAfter: L.prices(b, prior, after),
  };
}

/**
 * delta_i = max(0, b * ln(p_i / m_i)), scaled to fit the budget. Never scaled past the
 * drawing itself: beyond that the trade would push odds past what you believe.
 */
export function planDrawTrade(m: Market, belief: number[], budget: number): TradePlan {
  const { b, prior, shares } = marketFloats(m);
  const odds = L.prices(b, prior, shares);
  const p = L.normalise(belief);
  const dir = L.drawToTrade(b, p, odds);
  const scaled = L.scaleToBudget(b, prior, shares, dir, budget, m.fee_bps, 1);
  return finish(m, scaled.delta, scaled);
}

/** Equal shares in a group of buckets, as many as the budget buys. */
export function planBundle(m: Market, group: number[], budget: number): TradePlan {
  const { b, prior, shares } = marketFloats(m);
  const scaled = L.scaleToBudget(b, prior, shares, L.bundleDirection(group), budget, m.fee_bps, Infinity);
  return finish(m, scaled.delta, scaled);
}

/** Payout per outcome (USDC) if the open lands in bucket i, for a position. */
export const payoutByOutcome = (position: bigint[]) => position.map(toUsdc);

/** Slippage guard for buys: allow the on-chain quote plus 1%. */
export const maxCostFor = (quote: bigint) => quote + quote / 100n + 1n;
/** Slippage guard for sells: accept the on-chain quote minus 1%. */
export const minReturnFor = (quote: bigint) => (quote > 0n ? quote - quote / 100n - 1n : 0n);
