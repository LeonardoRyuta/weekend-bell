// Plain-language trade ticket: what you win, when, what you pay and how it is settled.
// Pure string formatting; tested in ticket.test.ts.

import { nyDate, usd, type BucketRange } from '../lib/format';
import { localTime } from '../lib/rolling';

export type OracleKindText = 'pyth' | 'synthetic' | 'mock';

export interface TicketInput {
  symbol: string;
  ranges: BucketRange[];
  /** Payout per bucket (USDC) of this trade alone. */
  payouts: number[];
  /** What you pay now, incl. fee (USDC). */
  cost: number;
  /** The market's probability (before the trade) that the open lands where this trade pays. */
  chance: number;
  openDate: Date;
  oracle: OracleKindText;
  /** Replays: the open already happened, so the headline uses the past tense. */
  past?: boolean;
  /** Rolling practice round: settles at a time of day, shown in the viewer's own zone. */
  practice?: boolean;
  /** Time zone for practice times (tests); defaults to the viewer's. */
  timeZone?: string;
}

export interface Ticket {
  /** "If TSLA opens between $399.20 and $403.10 on Monday 28 Dec, 09:30 ET you receive $104.91." */
  headline: string;
  pay: string;
  maxLoss: string;
  /** "Implied probability 16.0%: you pay 16¢ for each $1 you can win." */
  implied: string;
  /** Implied probability (0..1): cost / best payout. */
  impliedP: number;
  /** "You pay 16¢ for each $1 you can win." */
  perDollar: string;
  chance: string;
  settlement: string;
}

/** Group sorted buckets into runs of adjacent buckets. */
export function runs(buckets: number[]): number[][] {
  const out: number[][] = [];
  for (const i of [...buckets].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i);
    else out.push([i]);
  }
  return out;
}

/** "between $399.20 and $403.10", "below $380.00", "at $420.00 or higher". */
export function describeRun(ranges: BucketRange[], run: number[]): string {
  const lo = ranges[run[0]].loUsd;
  const hi = ranges[run[run.length - 1]].hiUsd;
  if (lo === null && hi === null) return 'at any price';
  if (lo === null) return `below ${usd(hi!)}`;
  if (hi === null) return `at ${usd(lo)} or higher`;
  return `between ${usd(lo)} and ${usd(hi)}`;
}

export function describeBuckets(ranges: BucketRange[], buckets: number[]): string {
  return runs(buckets)
    .map((r) => describeRun(ranges, r))
    .join(' or ');
}

/** "Monday 28 Dec, 09:30 ET" */
export function openWhen(d: Date): string {
  const day = nyDate(d, { weekday: 'long', day: 'numeric', month: 'short' });
  const time = nyDate(d, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day}, ${time} ET`;
}

export function settlementNote(oracle: OracleKindText): string {
  if (oracle === 'pyth') {
    return 'Settled on the Pyth price signed at exactly 09:30:00.000 New York time. The contract checks the signature with Pyth’s verifier on Stellar before it pays anyone.';
  }
  if (oracle === 'synthetic') {
    return 'Practice market: settled on a synthetic price signed by a test key and checked on-chain by a mock verifier, not by Pyth.';
  }
  return 'Mock mode: settlement is simulated in your browser with a synthetic price.';
}

export function formatTicket(t: TicketInput): Ticket {
  const paying = t.payouts.map((x, i) => ({ i, x })).filter((p) => p.x > 0);
  const buckets = paying.map((p) => p.i);
  const where = describeBuckets(t.ranges, buckets);
  const max = Math.max(0, ...paying.map((p) => p.x));
  const min = Math.min(...paying.map((p) => p.x));
  const equal = paying.length > 0 && max - min < 0.005;
  const when = t.practice ? `${localTime(t.openDate.getTime(), t.timeZone)} (your time)` : openWhen(t.openDate);
  const opens = t.practice ? (t.past ? 'settled' : 'settles') : t.past ? 'opened' : 'opens';
  const on = t.practice ? 'at' : 'on';
  const headline =
    paying.length === 0
      ? 'Pick at least one range to see what you would receive.'
      : equal
        ? `If ${t.symbol} ${opens} ${where} ${on} ${when} you receive ${usd(max)}.`
        : `If ${t.symbol} ${opens} ${where} ${on} ${when} you receive between ${usd(min)} and ${usd(max)}, depending on the range.`;
  // Max loss: what you pay minus the least you can get back in any outcome.
  const floor = paying.length === t.payouts.length ? min : 0;
  const loss = Math.max(0, t.cost - floor);
  const implied = max > 0 ? t.cost / max : 0;
  const cents = `${(implied * 100).toFixed(implied < 0.1 ? 1 : 0)}¢`;
  return {
    headline,
    pay: `You pay ${usd(t.cost)} now.`,
    maxLoss: `Max loss ${usd(loss)}.`,
    implied:
      max > 0
        ? `Implied probability ${(implied * 100).toFixed(1)}%: you pay ${cents} for each $1 you can win.`
        : '',
    impliedP: implied,
    perDollar: max > 0 ? `You pay ${cents} for each $1 you can win.` : '',
    chance: `The market gave this ${(t.chance * 100).toFixed(1)}% before your trade.`,
    settlement: t.practice
      ? `Practice round: settles at ${localTime(t.openDate.getTime(), t.timeZone)} (your time) on a synthetic price signed by a test key and checked by a mock verifier, not Pyth. Come back after that and claim.`
      : settlementNote(t.oracle),
  };
}
