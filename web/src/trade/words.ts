// Short labels for the market page and the trade panel: plain trading words, numbers first.
// Pure; tested in words.test.ts.

import { nyDate, usd, type BucketRange } from '../lib/format';
import type { PresetId } from './presets';
import { runs } from './ticket';

/** "$99.50 – $100.50", "Under $94.00", "$106.00+" for one range. */
export function rangeLabel(r: BucketRange): string {
  if (r.loUsd === null && r.hiUsd !== null) return `Under ${usd(r.hiUsd)}`;
  if (r.hiUsd === null && r.loUsd !== null) return `${usd(r.loUsd)}+`;
  return `${usd(r.loUsd ?? 0)} – ${usd(r.hiUsd ?? 0)}`;
}

/** "+0.5% to +1.5%", "Below −6.0%", "+6.0% or more": the move from the reference price. */
export function moveLabel(r: BucketRange): string {
  const s = r.label;
  return s.startsWith('below ') ? `Below ${s.slice(6)}` : s;
}

/** The selection as one short label: "$99.50 – $101.50", "Under $97.50 or $102.50+". */
export function selectionLabel(ranges: BucketRange[], buckets: number[]): string {
  if (!buckets.length) return '';
  return runs(buckets)
    .map((run) => {
      const lo = ranges[run[0]].loUsd;
      const hi = ranges[run[run.length - 1]].hiUsd;
      if (lo === null && hi === null) return 'Any price';
      if (lo === null) return `Under ${usd(hi!)}`;
      if (hi === null) return `${usd(lo)}+`;
      return `${usd(lo)} – ${usd(hi)}`;
    })
    .join(' or ');
}

/** Price per $1 of payout, in cents: "31¢", "<1¢", "99¢". `p` is the chance (0..1), fee in bps. */
export function centsLabel(p: number, feeBps = 0): string {
  const c = p * (1 + feeBps / 10_000) * 100;
  if (c < 1) return '<1¢';
  if (c > 99 && c < 100) return '99¢';
  return `${Math.round(c)}¢`;
}

/** "30.9%", "4%", "<0.1%". */
export function chanceLabel(p: number): string {
  const v = Math.min(1, Math.max(0, p)) * 100;
  if (v > 0 && v < 0.1) return '<0.1%';
  return `${v.toFixed(v >= 10 ? 0 : 1)}%`;
}

/** "+$30.42 (304%)" or "−$0.10 (−1%)". */
export function profitLabel(payout: number, cost: number): string {
  const p = payout - cost;
  const pct = cost > 0 ? Math.round((p / cost) * 100) : 0;
  const sign = p < -0.004 ? '−' : '+';
  return `${sign}${usd(Math.abs(p))} (${pct < 0 ? '−' : ''}${Math.abs(pct)}%)`;
}

/** Quick pick labels: the same four ideas everywhere, in two words or fewer. */
export const QUICK_PICKS: { id: PresetId; label: string; hash: string }[] = [
  { id: 'higher', label: 'Up', hash: 'up' },
  { id: 'lower', label: 'Down', hash: 'down' },
  { id: 'flat', label: 'About flat', hash: 'flat' },
  { id: 'big', label: 'Big move', hash: 'big' },
];

/** `?pick=up|down|flat|big` in a hash route ("#/market/3?pick=up") to a preset, else null. */
export function pickFromHash(hash: string): PresetId | null {
  const q = hash.split('?')[1];
  if (!q) return null;
  const v = new URLSearchParams(q).get('pick');
  return QUICK_PICKS.find((p) => p.hash === v)?.id ?? null;
}

/** The market id in "#/market/3?pick=up" (the router may hand over "3?pick=up"). */
export function marketIdFromHash(hash: string): number | null {
  const m = /#\/?market\/(\d+)/.exec(hash);
  return m ? Number(m[1]) : null;
}

/** "Monday", "Tuesday": the weekday of the open, in New York. */
export const openDay = (d: Date) => nyDate(d, { weekday: 'long' });

/** "Mon 28 Dec, 09:30 ET". */
export function settlesLabel(d: Date): string {
  const day = nyDate(d, { weekday: 'short', day: 'numeric', month: 'short' });
  const time = nyDate(d, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day}, ${time} ET`;
}
