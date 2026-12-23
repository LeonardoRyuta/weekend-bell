// What a lender reading Weekend Guard gets, in plain words. Pure; tested in guard.test.ts.

export type GuardTone = 'live' | 'weekend' | 'held' | 'refused';

export interface GuardWords {
  /** "Weekday: lenders use the live market price". */
  state: string;
  tone: GuardTone;
}

/** The guard's Verdict as one short line. Unknown verdicts read as refused. */
export function guardWords(verdict: string): GuardWords {
  switch (verdict) {
    case 'Regular':
      return { state: 'Market open: lenders use the live Pyth price', tone: 'live' };
    case 'Weekend':
      return { state: 'Weekend: lenders read the forecast', tone: 'weekend' };
    case 'WeekendClamped':
      return { state: 'Weekend: forecast capped by the guard', tone: 'weekend' };
    case 'Held':
      return { state: 'Market shut: last good price held', tone: 'held' };
    case 'StalePrice':
      return { state: 'Weekday: lenders use the live market price', tone: 'held' };
    case 'NoReference':
      return { state: 'Refused: no recent Friday close', tone: 'refused' };
    case 'StaleMark':
      return { state: 'Refused: forecast too old', tone: 'refused' };
    case 'Diverged':
      return { state: 'Refused: forecast too far from Friday', tone: 'refused' };
    case 'Fixed':
      return { state: 'Fixed price', tone: 'live' };
    default:
      return { state: 'Refused', tone: 'refused' };
  }
}

/** 7-decimal guard price to dollars. */
export const guardUsd = (p: bigint) => Number(p) / 1e7;
