// The ticket, in plain words: what you pay, what you get if it lands in your range, the most you
// can lose, the crowd's chance, and what the button should say. Pure string formatting; tested in
// ticket.test.ts.

import { nyDate, usd, type BucketRange } from '../lib/format';
import { localTime } from '../lib/rolling';

export type OracleKindText = 'pyth' | 'synthetic' | 'mock';

export interface TicketInput {
  /** Display name ("Practice stock A", "TSLA"). */
  symbol: string;
  ranges: BucketRange[];
  /** Payout per range (USDC) of this trade alone. */
  payouts: number[];
  /** What you pay now, fee included (USDC). */
  cost: number;
  /** The crowd's chance (before the trade) that the price lands where this trade pays. */
  chance: number;
  /** The same chance after this trade moves the odds, if known. */
  chanceAfter?: number;
  /** When the price is taken. */
  openDate: Date;
  /** Replays: the open already happened, so the headline uses the past tense. */
  past?: boolean;
  /** Practice round: a time of day in the viewer's zone instead of a Monday open. */
  practice?: boolean;
  /** Fee in hundredths of a percent (100 = 1%). */
  feeBps?: number;
  /** Time zone for practice times (tests); defaults to the viewer's. */
  timeZone?: string;
}

export interface Ticket {
  /** "If TSLA opens between $399.20 and $403.10 on Monday 28 Dec, 09:30 ET, you get $104.91." */
  headline: string;
  /** Row values. */
  pay: string;
  get: string;
  maxLoss: string;
  /** "34% chance", capped at 100. */
  chance: string;
  /** "$1 pays $2.95". */
  perDollar: string;
  /** Set when you would get back no more than you pay. */
  warn: string | null;
  /** Lines for the Details disclosure. */
  details: string[];
}

/** Group sorted ranges into runs of adjacent ones. */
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

/**
 * The same range as a noun, for "You hold ___" / "$10 on ___": "$589.85 or higher",
 * "$99.50 to $100.50", "below $94.00". Works on stored ledger strings too.
 */
export function whereNoun(where: string): string {
  return where
    .replace(/\bat (\$[\d,.]+) or higher/g, '$1 or higher')
    .replace(/\bbetween (\$[\d,.]+) and (\$[\d,.]+)/g, '$1 to $2')
    .replace(/^at any price$/, 'every range');
}

export function describeBuckets(ranges: BucketRange[], buckets: number[]): string {
  return runs(buckets)
    .map((r) => describeRun(ranges, r))
    .join(' or ');
}

/** Compact range for a button: "$99.50–$100.50", "under $94.00", "$106.00+", or "3 ranges". */
export function shortRange(ranges: BucketRange[], buckets: number[]): string {
  const rs = runs(buckets);
  if (rs.length !== 1) return `${buckets.length} ranges`;
  const lo = ranges[rs[0][0]].loUsd;
  const hi = ranges[rs[0][rs[0].length - 1]].hiUsd;
  if (lo === null && hi === null) return 'every range';
  if (lo === null) return `under ${usd(hi!)}`;
  if (hi === null) return `${usd(lo)}+`;
  return `${usd(lo)}–${usd(hi)}`;
}

/** "Monday 28 Dec, 09:30 ET" */
export function openWhen(d: Date): string {
  const day = nyDate(d, { weekday: 'long', day: 'numeric', month: 'short' });
  const time = nyDate(d, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day}, ${time} ET`;
}

const pct = (p: number) => `${Math.min(100, p * 100).toFixed(p < 0.1 ? 1 : 0)}%`;

export function formatTicket(t: TicketInput): Ticket {
  const paying = t.payouts.map((x, i) => ({ i, x })).filter((p) => p.x > 0);
  const where = describeBuckets(
    t.ranges,
    paying.map((p) => p.i),
  );
  const max = Math.max(0, ...paying.map((p) => p.x));
  const min = paying.length ? Math.min(...paying.map((p) => p.x)) : 0;
  const equal = paying.length > 0 && max - min < 0.005;
  const when = t.practice ? `${localTime(t.openDate.getTime(), t.timeZone)} your time` : openWhen(t.openDate);
  const verb = t.practice ? (t.past ? 'ended' : 'ends') : t.past ? 'opened' : 'opens';
  const on = t.practice ? 'at' : 'on';
  const get = equal ? usd(max) : `${usd(min)} to ${usd(max)}`;
  const headline =
    paying.length === 0
      ? 'Pick a range to see what you would get.'
      : `If ${t.symbol} ${verb} ${where} ${on} ${when}, you get ${equal ? usd(max) : `between ${usd(min)} and ${usd(max)}, depending on the range`}.`;
  // Most you can lose: what you pay minus the least you get back in any outcome.
  const floor = paying.length === t.payouts.length ? min : 0;
  const loss = Math.max(0, t.cost - floor);
  const details: string[] = [];
  if (paying.length) {
    if (t.chanceAfter !== undefined) details.push(`Your buy moves the crowd’s chance from ${pct(t.chance)} to ${pct(t.chanceAfter)}.`);
    details.push(`Price includes a ${(t.feeBps ?? 100) / 100}% fee.`);
    details.push('If the price moves more than 1% before your buy goes through, nothing is bought and nothing is charged.');
  }
  return {
    headline,
    pay: usd(t.cost),
    get,
    maxLoss: usd(loss),
    chance: `${pct(t.chance)} chance`,
    perDollar: max > 0 && t.cost > 0 ? `$1 pays ${usd(max / t.cost)}` : '',
    warn: paying.length && max <= t.cost + 0.005 ? 'You would get back no more than you pay, whatever happens. Drop a range or two.' : null,
    details,
  };
}

export interface ButtonState {
  label: string;
  disabled: boolean;
}

/** "$10" for whole dollars, "$10.25" otherwise. */
const usdShort = (v: number) => (Math.abs(v - Math.round(v)) < 0.005 ? `$${Math.round(v).toLocaleString('en-US')}` : usd(v));

/** The buy button names the action, or what is missing. The range is in the ticket sentence, so the label stays short and never wraps. */
export function buyButton(s: {
  busy: boolean;
  budget: number;
  hasTrade: boolean;
  draw: boolean;
  allPicked: boolean;
  quote: number | null;
  signedIn: boolean;
  /** Balance in USDC; null when unknown. */
  balance: number | null;
  /** The range (not in the label: the ticket sentence already states it). */
  range?: string;
  /** Shown briefly after a buy. */
  justBought?: boolean;
}): ButtonState {
  if (s.busy) return { label: 'Buying…', disabled: true };
  if (s.justBought) return { label: 'Bought ✓', disabled: true };
  if (!(s.budget > 0)) return { label: 'Enter an amount', disabled: true };
  if (s.allPicked) return { label: 'Drop at least one range', disabled: true };
  if (!s.hasTrade) return { label: s.draw ? 'Draw above the crowd’s odds' : 'Pick a range', disabled: true };
  if (s.quote === null) return { label: 'Getting a price…', disabled: true };
  if (!s.signedIn) return { label: 'Sign in to buy', disabled: false };
  if (s.balance !== null && s.balance < 0.01 && s.quote > 0) return { label: 'Get test dollars first', disabled: true };
  if (s.balance !== null && s.balance >= 0 && s.balance + 1e-9 < s.quote) return { label: `You have ${usd(s.balance)}: lower the amount`, disabled: true };
  return { label: `Buy ${usdShort(s.quote)}`, disabled: false };
}
