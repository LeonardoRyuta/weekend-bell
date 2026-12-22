// The track-record claim ("forecast closer in W of N"), counting only markets that traded. A market
// with no trades keeps its starting guess, so scoring it would credit a forecast nobody made.
// Pure; tested in summary.test.ts.

import type { ScoreboardMarket } from './schema';

type Row = Pick<ScoreboardMarket, 'weekend' | 'trades' | 'crowdErrorBps' | 'fridayErrorBps'>;

/** The fixed scoring rule: |forecast − open| against |Friday close − open|. */
export function verdict(m: Pick<ScoreboardMarket, 'crowdErrorBps' | 'fridayErrorBps'>): 'forecast' | 'friday' | 'tie' {
  const a = Math.abs(m.crowdErrorBps);
  const b = Math.abs(m.fridayErrorBps);
  if (Math.abs(a - b) < 0.5) return 'tie';
  return a < b ? 'forecast' : 'friday';
}

export interface TrackSummary {
  /** Markets that traded (the ones scored). */
  counted: number;
  wins: number;
  /** Weekends with at least one scored market. */
  weekends: number;
  /** Weekend numbers (1 = the first listed) where nothing traded. */
  idleWeekends: number[];
  /** Markets without trades inside weekends that are otherwise counted. */
  idleMarkets: number;
}

export function summarize(rows: readonly Row[]): TrackSummary {
  const order = [...new Set(rows.map((r) => r.weekend))].sort();
  const counted = rows.filter((r) => r.trades > 0);
  const scored = new Set(counted.map((r) => r.weekend));
  const idleWeekends = order.map((w, i) => (scored.has(w) ? 0 : i + 1)).filter((n) => n > 0);
  return {
    counted: counted.length,
    wins: counted.filter((r) => verdict(r) === 'forecast').length,
    weekends: scored.size,
    idleWeekends,
    idleMarkets: rows.filter((r) => r.trades === 0 && scored.has(r.weekend)).length,
  };
}

const list = (ns: number[]) => (ns.length === 1 ? `${ns[0]}` : `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`);

/** "So far: forecast closer in 2 of 3 (n = 3 markets with trades, 1 weekend). Weekend 1 had no trades, so it isn't counted." */
export function summaryText(s: TrackSummary): string {
  const parts: string[] = [];
  if (s.counted > 0) {
    parts.push(
      `So far: forecast closer in ${s.wins} of ${s.counted} (n = ${s.counted} ${s.counted === 1 ? 'market' : 'markets'} with trades, ${s.weekends} ${s.weekends === 1 ? 'weekend' : 'weekends'}).`,
    );
  }
  if (s.idleWeekends.length) {
    const one = s.idleWeekends.length === 1;
    parts.push(`Weekend${one ? '' : 's'} ${list(s.idleWeekends)} had no trades, so ${one ? 'it isn’t' : 'they aren’t'} counted.`);
  }
  if (s.idleMarkets) parts.push(`${s.idleMarkets} ${s.idleMarkets === 1 ? 'market' : 'markets'} without trades ${s.idleMarkets === 1 ? 'isn’t' : 'aren’t'} counted.`);
  if (!parts.length) parts.push('No settled weekend yet.');
  return parts.join(' ');
}
