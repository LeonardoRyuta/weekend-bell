// When Home leads with the weekend price feed instead of the practice game, and what that lead shows.
// Pure; tested in feedLead.test.ts.

import { isReplay, refUsd } from '../lib/format';
import { weekendWindow } from '../lib/nytime';
import type { MarketSnapshot } from '../lib/types';

/**
 * The preview flag: `?weekend=1` (or `#/?weekend=1`) forces the weekend lead on a weekday,
 * `weekend=0` hides it at a weekend. null when neither is given.
 */
export function weekendFlag(search: string, hash: string): boolean | null {
  const read = (q: string) => new URLSearchParams(q.replace(/^[?#]/, '')).get('weekend');
  const hq = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  const v = read(hq) ?? read(search);
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return null;
}

/**
 * True while US stocks are shut for a weekend or holiday (Fri close, or Thu 13:00 ET before
 * Christmas, to the 09:30 ET reopening), unless the preview flag says otherwise.
 */
export function leadsWithFeed(now: Date, search = '', hash = ''): boolean {
  return weekendFlag(search, hash) ?? weekendWindow(now).inWeekend;
}

export interface LeadRow {
  symbol: string;
  /** Friday's close (Pyth) the weekend market started from, dollars. */
  friday: number | null;
  /** The crowd's forecast for the reopening, dollars. */
  forecast: number | null;
  /** The weekend market to trade, when one is open. */
  marketId: number | null;
}

/** One row per symbol: the newest weekend market still open (not settled, voided or a replay). */
export function leadRows(snaps: readonly MarketSnapshot[], symbols: readonly string[]): LeadRow[] {
  return symbols.map((symbol) => {
    let best: MarketSnapshot | null = null;
    for (const s of snaps) {
      const m = s.market;
      if (m.symbol !== symbol || m.status === 'Settled' || m.status === 'Voided' || isReplay(m)) continue;
      if (!best || m.open_ts_us > best.market.open_ts_us) best = s;
    }
    if (!best) return { symbol, friday: null, forecast: null, marketId: null };
    const f = best.impliedOpen;
    return { symbol, friday: refUsd(best.market), forecast: Number.isFinite(f) && f > 0 ? f : null, marketId: best.market.id };
  });
}
