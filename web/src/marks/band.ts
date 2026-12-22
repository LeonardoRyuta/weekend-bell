// The weekend mark in numbers: the market's expected open (what the contract's SEP-40
// lastprice returns while it trades), its likely range, and the short labels around it.
// Pure; tested in band.test.ts.

import { isReplay, usd } from '../lib/format';
import type { Market, MarketSnapshot } from '../lib/types';

/** Lower and upper bound (bps from the reference) of each range. Tails are 200 bps wide, matching bucketMids' ±100. */
export function bucketBounds(edges: number[]): [number, number][] {
  const n = edges.length;
  return Array.from({ length: n + 1 }, (_, i) => [i === 0 ? edges[0] - 200 : edges[i - 1], i === n ? edges[n - 1] + 200 : edges[i]]);
}

/**
 * The q-quantile of the odds, in bps from the reference, with each range's chance spread evenly
 * across it (a piecewise-linear CDF). Odds needn't sum exactly to 1.
 */
export function quantileBps(odds: number[], edges: number[], q: number): number {
  const bounds = bucketBounds(edges);
  const total = odds.reduce((a, p) => a + Math.max(0, p), 0);
  if (!(total > 0)) return 0;
  const want = Math.min(1, Math.max(0, q)) * total;
  let acc = 0;
  for (let i = 0; i < bounds.length; i++) {
    const p = Math.max(0, odds[i] ?? 0);
    if (p > 0 && acc + p >= want) {
      const [lo, hi] = bounds[i];
      return lo + ((want - acc) / p) * (hi - lo);
    }
    acc += p;
  }
  return bounds[bounds.length - 1][1];
}

export interface Band {
  lo: number;
  hi: number;
  loBps: number;
  hiBps: number;
  /** 0.68 for "likely". */
  level: number;
}

/** The central `level` range of the market's odds, in dollars (68% by default: "likely $X–$Y"). */
export function markBand(ref: number, odds: number[], edges: number[], level = 0.68): Band {
  const tail = (1 - level) / 2;
  const loBps = quantileBps(odds, edges, tail);
  const hiBps = quantileBps(odds, edges, 1 - tail);
  return { lo: ref * (1 + loBps / 10_000), hi: ref * (1 + hiBps / 10_000), loBps, hiBps, level };
}

/** "likely $248.10 – $256.40" (whole dollars when both ends are over $1,000). */
export function bandText(b: Pick<Band, 'lo' | 'hi'>): string {
  const d = Math.min(b.lo, b.hi) >= 1000 ? 0 : 2;
  return `likely ${usd(b.lo, d)} – ${usd(b.hi, d)}`;
}

export type Dir = 'up' | 'down' | 'flat';

/** The move from `from` to `to`: "+0.84%", "−1.20%", "0.00%" and its direction. */
export function changeVs(from: number, to: number): { bps: number; text: string; dir: Dir } {
  if (!(from > 0) || !Number.isFinite(to)) return { bps: 0, text: '–', dir: 'flat' };
  const bps = ((to - from) / from) * 10_000;
  if (Math.abs(bps) < 0.5) return { bps: 0, text: '0.00%', dir: 'flat' };
  return { bps, text: `${bps > 0 ? '+' : '−'}${Math.abs(bps / 100).toFixed(2)}%`, dir: bps > 0 ? 'up' : 'down' };
}

/** A SEP-40 price (integer with `decimals`) in dollars. */
export const markUsd = (price: bigint, decimals: number): number => Number(price) / 10 ** decimals;

/** The raw SEP-40 value as the contract returns it: 2523100000n, 7 → "252.3100000". */
export function rawMark(price: bigint, decimals: number): string {
  const neg = price < 0n;
  const s = (neg ? -price : price).toString().padStart(decimals + 1, '0');
  const out = decimals > 0 ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
  return neg ? `-${out}` : out;
}

/** The call other contracts make: lastprice(Other("TSLA")). */
export const markCall = (symbol: string) => `lastprice(Other("${symbol}"))`;

/** Live tickers the strip always shows on the live site, in this order. */
export const LIVE_SYMBOLS = ['TSLA', 'QQQ', 'VOO'];

export interface MarkPick {
  symbol: string;
  /** The symbol's current market (the non-replay market still Open with the latest open), if any: its odds are the mark. */
  open: MarketSnapshot | null;
  /** The newest settled non-replay market, for "Last settled". */
  settled: MarketSnapshot | null;
}

/** Replays of past weekends never write the mark (the contract skips them). */
const liveish = (m: Market) => !isReplay(m);

/**
 * One entry per symbol for the marks strip. Mirrors the contract: the mark belongs to the newest
 * live (non-replay) market; once that settles, the last settled open stands in.
 */
export function pickMarks(snaps: MarketSnapshot[], always: string[] = []): MarkPick[] {
  const symbols = [...always];
  for (const s of [...snaps].sort((a, b) => a.market.symbol.localeCompare(b.market.symbol))) {
    if (!symbols.includes(s.market.symbol) && liveish(s.market)) symbols.push(s.market.symbol);
  }
  return symbols.map((symbol) => {
    const mine = snaps.filter((s) => s.market.symbol === symbol && liveish(s.market));
    const newest = (a: MarketSnapshot, b: MarketSnapshot) => Number(b.market.open_ts_us - a.market.open_ts_us) || b.market.id - a.market.id;
    const open = mine.filter((s) => s.market.status === 'Open').sort(newest)[0] ?? null;
    const settled =
      mine.filter((s) => s.market.status === 'Settled').sort(newest)[0] ?? null;
    return { symbol, open, settled };
  });
}

/** True when the market settled through settle_late (the 09:30 price was provably stale). */
export const settledLate = (m: Market): boolean => m.status === 'Settled' && !!m.settle_ts_us && m.settle_ts_us > m.open_ts_us;

/** The badge's words for a settled market, by kind of site. */
export function verifiedWords(kind: 'pyth' | 'synthetic' | 'mock', late: boolean): { badge: string; body: string } {
  if (kind === 'mock') {
    return {
      badge: late ? 'Verified (demo, late open)' : 'Verified (demo)',
      body: late
        ? 'Offline demo: settled in this browser. On testnet, when Pyth’s 09:30 price is provably stale, the contract checks that proof and settles on Pyth’s signed 09:35 price.'
        : 'Offline demo: settled in this browser. On testnet the contract checks Pyth’s signature on the 09:30 price before paying out.',
    };
  }
  if (kind === 'synthetic') {
    return {
      badge: late ? 'Verified on-chain (late price)' : 'Verified on-chain',
      body: 'The contract checked the signature on the closing price before paying out. Practice rounds use a test signer, checked the same way.',
    };
  }
  return late
    ? {
        badge: 'Verified on-chain (late open)',
        body: 'Pyth’s 09:30 price was stale (still Friday’s). The contract checked a signed proof of that, then settled on Pyth’s signed 09:35 price, checked the same way.',
      }
    : { badge: 'Verified on-chain', body: 'The contract checked Pyth’s signature on the 09:30 price before paying out.' };
}
