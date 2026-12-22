// "My bets": every position a wallet holds, what state it is in, and one plain sentence about it.
// Pure; tested in aggregate.test.ts.

import { bucketRanges, openUsd, phaseOf, toUsdc, usd } from '../lib/format';
import type { Market, MarketSnapshot } from '../lib/types';
import { describeBuckets, whereNoun } from '../trade/ticket';
import { copyFor, displayName, type CopyMode } from '../copy';

export type BetState = 'open' | 'waiting' | 'won' | 'lost' | 'refund';

export interface Bet {
  /** Deployment the market lives on ('main', 'sandbox', 'demo', or 'mock'). */
  deployment: string;
  mode: CopyMode;
  marketId: number;
  symbol: string;
  name: string;
  state: BetState;
  /** Shares per range (base units). */
  shares: bigint[];
  /** "between $99.50 and $100.50" */
  where: string;
  /** Least and most it pays if one of your ranges wins (USDC). */
  payMin: number;
  payMax: number;
  /** Net paid (buys minus sells), USDC; null when unknown. */
  paid: number | null;
  /** What Collect pays now: winning shares, or the refund value. */
  collect: number;
  /** Final price, once settled. */
  settledAt: number | null;
  /** When trading closes and when the price is taken (ms). */
  closesAt: number;
  endsAt: number;
}

export interface BetInput {
  deployment: string;
  mode: CopyMode;
  snap: MarketSnapshot;
  position: bigint[];
  paid?: number | null;
  /** Frozen odds of a voided market. */
  voidPrices?: number[] | null;
}

export function betState(m: Market, position: bigint[], now: number): BetState {
  const phase = phaseOf(m, now);
  if (phase === 'Trading') return 'open';
  if (phase === 'Closed') return 'waiting';
  if (phase === 'Voided') return 'refund';
  return (position[m.winning] ?? 0n) > 0n ? 'won' : 'lost';
}

/** One bet, or null when the position is empty. */
export function toBet(x: BetInput, now: number): Bet | null {
  const m = x.snap.market;
  if (!x.position.some((s) => s > 0n)) return null;
  const held = x.position.map((s, i) => ({ s, i })).filter((h) => h.s > 0n);
  const pays = held.map((h) => toUsdc(h.s));
  const state = betState(m, x.position, now);
  const collect =
    state === 'won'
      ? toUsdc(x.position[m.winning])
      : state === 'refund' && x.voidPrices
        ? Math.floor(x.position.reduce((a, s, i) => a + toUsdc(s) * (x.voidPrices![i] ?? 0), 0) * 100) / 100
        : 0;
  return {
    deployment: x.deployment,
    mode: x.mode,
    marketId: m.id,
    symbol: m.symbol,
    name: displayName(m.symbol),
    state,
    shares: x.position,
    where: describeBuckets(bucketRanges(m), held.map((h) => h.i)),
    payMin: Math.min(...pays),
    payMax: Math.max(...pays),
    paid: x.paid ?? null,
    collect,
    settledAt: m.status === 'Settled' ? openUsd(m) : null,
    closesAt: Number(m.close_ts) * 1000,
    endsAt: Number(m.open_ts_us / 1000n),
  };
}

const ORDER: Record<BetState, number> = { won: 0, refund: 1, open: 2, waiting: 3, lost: 4 };

/** Bets sorted: collectable first, then open (closing soonest), waiting, then lost (newest first). */
export function aggregate(inputs: BetInput[], now: number): Bet[] {
  return inputs
    .map((x) => toBet(x, now))
    .filter((b): b is Bet => b !== null)
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.state === 'open' ? a.closesAt - b.closesAt : b.endsAt - a.endsAt));
}

/** Total waiting to be collected (wins and refunds). */
export const collectable = (bets: Bet[]) => bets.filter((b) => b.state === 'won' || b.state === 'refund').reduce((a, b) => a + b.collect, 0);

const money = (x: number) => usd(x, x >= 1000 ? 0 : 2);

/** "You picked between $99.50 and $100.50 and paid $10.00." */
export function pickedLine(b: Bet): string {
  const paid = b.paid !== null && b.paid > 0.004 ? ` and paid ${money(b.paid)}` : '';
  return `You picked ${whereNoun(b.where)}${paid}.`;
}

/** The plain summary sentence for one bet, by state. */
export function betSentence(b: Bet, when: (ms: number) => string): string {
  const c = copyFor(b.mode);
  const pays = b.payMax - b.payMin < 0.005 ? money(b.payMax) : `between ${money(b.payMin)} and ${money(b.payMax)}`;
  switch (b.state) {
    case 'open':
      return `${pickedLine(b)} If it ${c.verb} there you get ${pays}. Trading closes at ${when(b.closesAt)}.`;
    case 'waiting':
      return `${pickedLine(b)} If it ${c.verb} there you get ${pays}. The price is taken at ${when(b.endsAt)}.`;
    case 'won':
      return `It ${c.verbPast} at ${money(b.settledAt ?? 0)}, inside your range. ${money(b.collect)} is yours to collect.`;
    case 'lost':
      return `It ${c.verbPast} at ${money(b.settledAt ?? 0)}, outside your range (${whereNoun(b.where)}).${b.paid && b.paid > 0.004 ? ` The ${money(b.paid)} you paid is gone.` : ''}`;
    case 'refund':
      return `This ${c.noun} was called off because no valid price arrived. You get ${money(b.collect)} back.`;
  }
}

export interface Summary {
  /** Paid into bets still open or waiting for their price (USDC, where known). */
  inOpen: number;
  /** Realised profit and loss: collected minus paid, and lost bets' stake. */
  pnl: number;
}

/**
 * The Portfolio's stat cards from the bets on this deployment and this browser's ledger.
 * Collected bets live only in the ledger (the contract forgets them); lost ones are still bets.
 */
export function summarize(bets: Bet[], ledger: Record<string, { paid: number; collected?: number }>): Summary {
  let inOpen = 0;
  let pnl = 0;
  for (const b of bets) {
    if ((b.state === 'open' || b.state === 'waiting') && b.paid !== null) inOpen += Math.max(0, b.paid);
    if (b.state === 'lost' && b.paid !== null) pnl -= b.paid;
  }
  for (const e of Object.values(ledger)) if (e.collected !== undefined) pnl += e.collected - e.paid;
  return { inOpen: Math.round(inOpen * 100) / 100, pnl: Math.round(pnl * 100) / 100 };
}
