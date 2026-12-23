// When Home leads with the weekend price feed instead of the practice game, and what that lead shows.
// Pure; tested in feedLead.test.ts.

import { isReplay, openUsd, refDate, refUsd } from '../lib/format';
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

/** A row of the last settled weekend, shown while no weekend market is open. */
export interface LastRow {
  symbol: string;
  /** Friday's close (Pyth) the market started from, dollars. */
  friday: number;
  /** The crowd's forecast when trading closed, dollars (scoreboard, else the market's implied open). null with no bets. */
  forecast: number | null;
  /** Nobody bet: the market only ever showed its starting spread, which is not a forecast. */
  noBets: boolean;
  /** The Monday open it settled on (Pyth), dollars. */
  open: number;
  /** Settle transaction, when the scoreboard has it. */
  settleTx: string | null;
  /** The Friday (New York) the market started from. */
  ref: Date;
}

export type LeadView = { kind: 'open'; rows: LeadRow[] } | { kind: 'last'; rows: LastRow[] } | { kind: 'none'; rows: LeadRow[] };

/** The bits of a scoreboard entry the lead needs (see scoreboard/schema.ts). */
export interface LeadScore {
  contractId?: string;
  marketId: number;
  crowdErrorBps: number;
  settleTx?: string | null;
  /** Buys and sells in the market (scoreboard field `trades`). */
  trades?: number;
}

/**
 * The closing forecast a scoreboard entry implies, in dollars: null when nobody bet (`trades` 0),
 * because then the market only ever showed its starting spread, which is not a forecast.
 */
export function scoredForecast(open: number, score: Pick<LeadScore, 'crowdErrorBps' | 'trades'> | null): number | null {
  if (!score || score.trades === 0) return null;
  return open * (1 + score.crowdErrorBps / 10_000);
}

/** Newest settled, non-replay market per symbol across the lists (current contract first). */
export function lastRows(lists: readonly { contractId: string; snaps: readonly MarketSnapshot[] }[], symbols: readonly string[], scores: readonly LeadScore[] = []): LastRow[] {
  const out: LastRow[] = [];
  for (const symbol of symbols) {
    let best: { s: MarketSnapshot; contractId: string } | null = null;
    for (const { contractId, snaps } of lists) {
      for (const s of snaps) {
        const m = s.market;
        if (m.symbol !== symbol || m.status !== 'Settled' || isReplay(m)) continue;
        if (!best || m.open_ts_us > best.s.market.open_ts_us) best = { s, contractId };
      }
    }
    if (!best) continue;
    const m = best.s.market;
    const cid = best.contractId;
    const score = scores.find((x) => x.marketId === m.id && (!x.contractId || x.contractId === cid)) ?? null;
    const open = openUsd(m);
    const implied = best.s.impliedOpen;
    // No trades (scoreboard count, else no shares ever bought): the "forecast" is only the starting spread.
    const noBets = score?.trades !== undefined ? score.trades === 0 : (m.shares?.length ?? 0) > 0 && m.shares.every((x) => x === 0n);
    const forecast = noBets ? null : score ? scoredForecast(open, score) : Number.isFinite(implied) && implied > 0 ? implied : null;
    out.push({ symbol, friday: refUsd(m), forecast, noBets, open, settleTx: score?.settleTx ?? null, ref: refDate(m) });
  }
  return out;
}

/**
 * What the lead shows: the open weekend markets when there are any; else the last settled weekend
 * (so a weekday preview or the days between weekends still show real numbers); else empty rows.
 */
export function leadView(current: readonly MarketSnapshot[], previous: readonly { contractId: string; snaps: readonly MarketSnapshot[] }[], currentId: string, symbols: readonly string[], scores: readonly LeadScore[] = []): LeadView {
  const rows = leadRows(current, symbols);
  if (rows.some((r) => r.marketId !== null)) return { kind: 'open', rows };
  const last = lastRows([{ contractId: currentId, snaps: current }, ...previous], symbols, scores);
  return last.length ? { kind: 'last', rows: last } : { kind: 'none', rows };
}
