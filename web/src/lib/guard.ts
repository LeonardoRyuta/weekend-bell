// What a lender reading Weekend Guard gets, in plain words. Pure; tested in guard.test.ts.
import { markAge } from './markAge';
import type { Session } from './nytime';

export type GuardTone = 'live' | 'weekend' | 'held' | 'refused';

export interface GuardWords {
  /** "Market open: live Pyth price". */
  state: string;
  /** One word for a badge ("Held"); `state` is its tooltip. */
  chip: string;
  tone: GuardTone;
}

/** When the answer was read: the market session then, and the price's own timestamp (ms) if known. */
export interface GuardContext {
  session: Session;
  at?: number | null;
  now?: number;
}

/**
 * The guard's Verdict as one short line. `Held` is the newest price the guard served, kept because
 * nothing fresher passes its rules: in the regular session that is just the last Pyth refresh (the
 * keeper refreshes hourly, the guard calls a price fresh for 5 minutes), so it never reads as a
 * closure then. Without a session it reads as a closure (the old wording). Unknown verdicts read as
 * refused.
 */
export function guardWords(verdict: string, ctx?: GuardContext): GuardWords {
  const session = ctx?.session ?? 'shut';
  const age = ctx?.at ? markAge(ctx.at, ctx.now ?? Date.now()).text : null;
  const ago = age ? `, ${age}` : '';
  switch (verdict) {
    case 'Regular':
      return { state: session === 'open' ? 'Market open: live Pyth price' : `Live Pyth price${ago}`, chip: 'Live', tone: 'live' };
    case 'Weekend':
      return { state: 'Weekend: lenders read the forecast', chip: 'Forecast', tone: 'weekend' };
    case 'WeekendClamped':
      return { state: 'Weekend: forecast capped by the guard', chip: 'Capped', tone: 'weekend' };
    case 'Held':
      if (session === 'open') return { state: `Market open: last Pyth price${ago}`, chip: 'Pyth', tone: 'live' };
      if (session === 'after-hours') return { state: `After hours: last Pyth price${ago}`, chip: 'Held', tone: 'held' };
      return { state: `Market shut: last good price held${ago}`, chip: 'Held', tone: 'held' };
    case 'StalePrice':
      return session === 'open'
        ? { state: 'Market open: waiting for a fresh Pyth price', chip: 'Waiting', tone: 'held' }
        : { state: `${session === 'shut' ? 'Market shut' : 'After hours'}: no price until the next Pyth refresh`, chip: 'No price', tone: 'held' };
    case 'NoReference':
      return { state: 'Refused: no recent Friday close', chip: 'Refused', tone: 'refused' };
    case 'StaleMark':
      return { state: 'Refused: forecast too old', chip: 'Refused', tone: 'refused' };
    case 'Diverged':
      return { state: 'Refused: forecast too far from Friday', chip: 'Refused', tone: 'refused' };
    case 'Fixed':
      return { state: 'Fixed price', chip: 'Fixed', tone: 'live' };
    default:
      return { state: 'Refused', chip: 'Refused', tone: 'refused' };
  }
}

/** 7-decimal guard price to dollars. */
export const guardUsd = (p: bigint) => Number(p) / 1e7;
