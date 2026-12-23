// A position in plain words: Higher / Lower / a price range, one "leg" per idea, so a Higher bet and
// a Lower bet on the same round stay two bets (never "every range"), and whether each is winning at
// a given price. Pure; tested in position.test.ts.

import { bucketRanges, toUsdc, usd } from '../lib/format';
import type { Market } from '../lib/types';

export type LegKind = 'higher' | 'lower' | 'range';

export interface Leg {
  kind: LegKind;
  /** Buckets held, ascending and adjacent. */
  buckets: number[];
  /** What the leg pays if the price ends in it (USDC). */
  payout: number;
  /** Price bounds (dollars): lo inclusive, hi exclusive; null = open-ended. */
  lo: number | null;
  hi: number | null;
  /** "Higher", "Lower", "$392.10 – $393.20". */
  short: string;
  /** "Higher than $392.68", "Lower than $392.68", "$392.10 to $393.20". */
  long: string;
}

/** Where a leg sits relative to the reference: every bucket at or above it, at or below it, or across it. */
function sideOf(lo: number | null, hi: number | null): 'up' | 'down' | 'across' {
  if (lo !== null && lo >= 0) return 'up';
  if (hi !== null && hi <= 0) return 'down';
  return 'across';
}

/** The legs of a share vector, split wherever the side of the reference or the share count changes. */
export function legsOf(m: Market, shares: readonly bigint[]): Leg[] {
  const ranges = bucketRanges(m);
  const groups: { buckets: number[]; side: string; s: bigint }[] = [];
  shares.forEach((s, i) => {
    if (!(s > 0n) || !ranges[i]) return;
    const side = sideOf(ranges[i].loBps, ranges[i].hiBps);
    const last = groups[groups.length - 1];
    if (last && last.buckets[last.buckets.length - 1] === i - 1 && last.side === side && last.s === s) last.buckets.push(i);
    else groups.push({ buckets: [i], side, s });
  });
  // A Higher (or Lower) bet bought in pieces at different times holds unequal shares per bucket:
  // merge same-side neighbours that run to the end, paying the least of them.
  const merged: typeof groups = [];
  for (const g of groups) {
    const last = merged[merged.length - 1];
    if (last && last.side === g.side && g.side !== 'across' && last.buckets[last.buckets.length - 1] === g.buckets[0] - 1) {
      last.buckets.push(...g.buckets);
      last.s = last.s < g.s ? last.s : g.s;
    } else merged.push({ ...g, buckets: [...g.buckets] });
  }
  const n = ranges.length;
  return merged.map((g) => {
    const first = ranges[g.buckets[0]];
    const lastR = ranges[g.buckets[g.buckets.length - 1]];
    const lo = first.loUsd;
    const hi = lastR.hiUsd;
    const toTop = g.buckets[g.buckets.length - 1] === n - 1;
    const toBottom = g.buckets[0] === 0;
    const kind: LegKind = g.side === 'up' && toTop ? 'higher' : g.side === 'down' && toBottom ? 'lower' : 'range';
    const short = kind === 'higher' ? 'Higher' : kind === 'lower' ? 'Lower' : rangeShort(lo, hi);
    const long =
      kind === 'higher' ? `Higher than ${usd(lo ?? 0)}` : kind === 'lower' ? `Lower than ${usd(hi ?? 0)}` : lo === null ? `Under ${usd(hi ?? 0)}` : hi === null ? `${usd(lo)} or higher` : `${usd(lo)} to ${usd(hi)}`;
    return { kind, buckets: g.buckets, payout: toUsdc(g.s), lo, hi, short, long };
  });
}

function rangeShort(lo: number | null, hi: number | null): string {
  if (lo === null && hi !== null) return `Under ${usd(hi)}`;
  if (hi === null && lo !== null) return `${usd(lo)}+`;
  return `${usd(lo ?? 0)} – ${usd(hi ?? 0)}`;
}

/** Whether a price lands in the leg. */
export const legHolds = (leg: Pick<Leg, 'lo' | 'hi'>, price: number) => (leg.lo === null || price >= leg.lo) && (leg.hi === null || price < leg.hi);

export interface LegStatus {
  winning: boolean;
  /** Dollars from the nearest edge of the leg: how far inside (winning) or outside (losing). */
  by: number;
}

export function legStatus(leg: Pick<Leg, 'lo' | 'hi'>, price: number): LegStatus {
  const winning = legHolds(leg, price);
  const edges = [leg.lo, leg.hi].filter((x): x is number => x !== null);
  const by = edges.length ? Math.min(...edges.map((e) => Math.abs(price - e))) : 0;
  return { winning, by };
}

/** "Higher" or "Higher + Lower" or "$10 Higher" for a list of legs. */
export const legsShort = (legs: Leg[]) => legs.map((l) => l.short).join(' + ');

/** Words for what was bought, with touching range legs read as one span ("$40.17 – $40.98"). */
export function legsSpan(legs: Leg[]): string {
  const out: Leg[] = [];
  for (const l of legs) {
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'range' && l.kind === 'range' && prev.buckets[prev.buckets.length - 1] === l.buckets[0] - 1) {
      out[out.length - 1] = { ...prev, buckets: [...prev.buckets, ...l.buckets], hi: l.hi, short: rangeShort(prev.lo, l.hi) };
    } else out.push(l);
  }
  return legsShort(out);
}

/** What the position pays at a price (USDC): the legs that hold it. */
export const payoutAt = (legs: Leg[], price: number) => legs.filter((l) => legHolds(l, price)).reduce((a, l) => a + l.payout, 0);
