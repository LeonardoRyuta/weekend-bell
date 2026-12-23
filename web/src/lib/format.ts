import { UNIT, type Market, type Phase } from './types';

export const NY = 'America/New_York';

/** Base units (7 decimals) to a float in USDC. */
export const toUsdc = (x: bigint): number => Number(x) / Number(UNIT);
/** Float USDC to base units, rounded down. */
export const fromUsdc = (x: number): bigint => BigInt(Math.max(0, Math.floor(x * Number(UNIT))));

export function usd(x: number, digits = 2): string {
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function num(x: number, digits = 2): string {
  return x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function pct(p: number, digits = 1): string {
  return `${(p * 100).toFixed(digits)}%`;
}

export function signedPct(bps: number, digits = 2): string {
  const v = bps / 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}%`;
}

/** Pyth price (i64 with exponent) to dollars. */
export function pythToUsd(price: bigint, exponent: number): number {
  return Number(price) * 10 ** exponent;
}

export const refUsd = (m: Market) => pythToUsd(m.ref_price, m.exponent);
export const openUsd = (m: Market) => pythToUsd(m.open_price, m.exponent);

export function nyDate(d: Date, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: NY, ...opts }).format(d).replace(',', '');
}

/** "Mon 5 Jan 2026, 09:30 ET" */
export function nyStamp(d: Date, withYear = true): string {
  const day = nyDate(d, { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
  const time = nyDate(d, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day}, ${time} ET`;
}

export const closeDate = (m: Market) => new Date(Number(m.close_ts) * 1000);
export const openDate = (m: Market) => new Date(Number(m.open_ts_us / 1000n));
export const refDate = (m: Market) => new Date(Number(m.ref_ts_us / 1000n));

export function countdown(ms: number): string {
  if (ms <= 0) return '0s';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(sec).padStart(2, '0')}s`;
}

export function phaseOf(m: Market, nowMs: number): Phase {
  if (m.status === 'Settled') return 'Settled';
  if (m.status === 'Voided') return 'Voided';
  return nowMs < Number(m.close_ts) * 1000 ? 'Trading' : 'Closed';
}

/** A replay market reuses an archived weekend: its Monday open is already in the past. */
/** Replay of an archived weekend: the contract's flag (v2), else trading closes after the open it settles on. */
export const isReplay = (m: Market) => m.replay ?? openDate(m).getTime() < Number(m.close_ts) * 1000;

export interface BucketRange {
  index: number;
  loBps: number | null;
  hiBps: number | null;
  loUsd: number | null;
  hiUsd: number | null;
  label: string; // gap label
  priceLabel: string; // dollar label
}

export function bucketRanges(m: Market): BucketRange[] {
  const ref = refUsd(m);
  const e = m.edges_bps;
  const dollars = (bps: number) => ref * (1 + bps / 10_000);
  return Array.from({ length: e.length + 1 }, (_, i) => {
    const lo = i === 0 ? null : e[i - 1];
    const hi = i === e.length ? null : e[i];
    // Two decimals: practice ranges are a few hundredths of a percent wide (never "+0.1% to +0.1%").
    const label = lo === null ? `below ${signedPct(hi!, 2)}` : hi === null ? `${signedPct(lo, 2)} or more` : `${signedPct(lo, 2)} to ${signedPct(hi, 2)}`;
    const priceLabel =
      lo === null ? `under ${usd(dollars(hi!))}` : hi === null ? `${usd(dollars(lo))}+` : `${usd(dollars(lo))} – ${usd(dollars(hi))}`;
    return { index: i, loBps: lo, hiBps: hi, loUsd: lo === null ? null : dollars(lo), hiUsd: hi === null ? null : dollars(hi), label, priceLabel };
  });
}

export const shortAddr = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export const EXPERT = 'https://stellar.expert/explorer/testnet';
export const txUrl = (hash: string) => `${EXPERT}/tx/${hash}`;
export const contractUrl = (id: string) => `${EXPERT}/contract/${id}`;
export const accountUrl = (id: string) => `${EXPERT}/account/${id}`;

/** "Fri 30 Jan 2026": the Friday whose close is the market's reference. */
export const weekendLabel = (m: Market) => nyDate(refDate(m), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/** "43m", "2h 10m", "3d 4h": compact, for pills. */
export function shortIn(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return '<1m';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h}h${min % 60 ? ` ${min % 60}m` : ''}`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}
