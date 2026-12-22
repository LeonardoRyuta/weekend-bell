// Which market the home hero shows, and which go in the row under it. Pure; tested in pick.test.ts.

import { isReplay, phaseOf } from '../lib/format';
import type { MarketSnapshot } from '../lib/types';

export interface HeroPick {
  hero: MarketSnapshot | null;
  /** One current market per other symbol, in the preferred order. */
  others: MarketSnapshot[];
}

/**
 * One current market per symbol: the trading one that ends last (practice rounds overlap for a
 * moment), else the newest one waiting for its price. Replays of past weekends never lead the page
 * (`skipReplays`); practice rounds carry the replay flag for other reasons, so they pass false.
 */
export function currentBySymbol(snaps: MarketSnapshot[], nowMs: number, skipReplays: boolean): Map<string, MarketSnapshot> {
  const out = new Map<string, MarketSnapshot>();
  const score = (s: MarketSnapshot) => {
    const ph = phaseOf(s.market, nowMs);
    return ph === 'Trading' ? 2 : ph === 'Closed' ? 1 : 0;
  };
  for (const s of snaps) {
    if (skipReplays && isReplay(s.market)) continue;
    if (score(s) === 0) continue;
    const cur = out.get(s.market.symbol);
    if (!cur || score(s) > score(cur) || (score(s) === score(cur) && s.market.open_ts_us > cur.market.open_ts_us)) out.set(s.market.symbol, s);
  }
  return out;
}

/** The hero: the first preferred symbol that is trading, else any trading market, else one waiting for its price. */
export function pickHero(snaps: MarketSnapshot[], nowMs: number, prefer: string[], skipReplays: boolean, only?: string[]): HeroPick {
  const cur = currentBySymbol(snaps, nowMs, skipReplays);
  // A deployment that lists its symbols shows only those (older rounds on other symbols drop out).
  if (only?.length && only.some((s) => cur.has(s))) for (const k of [...cur.keys()]) if (!only.includes(k)) cur.delete(k);
  const pref = [...new Set(prefer)];
  const order = [...pref.filter((p) => cur.has(p)), ...[...cur.keys()].filter((k) => !pref.includes(k)).sort()];
  const trading = (sym: string) => phaseOf(cur.get(sym)!.market, nowMs) === 'Trading';
  const lead = order.find(trading) ?? order[0];
  return { hero: lead ? cur.get(lead)! : null, others: order.filter((s) => s !== lead).map((s) => cur.get(s)!) };
}
