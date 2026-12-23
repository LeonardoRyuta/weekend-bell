// What a lender reading Weekend Guard gets, in plain words. Pure; tested in guard.test.ts.

export type GuardTone = 'live' | 'weekend' | 'held' | 'refused';

export interface GuardWords {
  /** "Weekday: lenders use the live market price". */
  state: string;
  /** One word for a badge ("Held"); `state` is its tooltip. */
  chip: string;
  tone: GuardTone;
}

/** The guard's Verdict as one short line. Unknown verdicts read as refused. */
export function guardWords(verdict: string): GuardWords {
  switch (verdict) {
    case 'Regular':
      return { state: 'Market open: lenders use the live Pyth price', chip: 'Live', tone: 'live' };
    case 'Weekend':
      return { state: 'Weekend: lenders read the forecast', chip: 'Forecast', tone: 'weekend' };
    case 'WeekendClamped':
      return { state: 'Weekend: forecast capped by the guard', chip: 'Capped', tone: 'weekend' };
    case 'Held':
      return { state: 'Market shut: last good price held', chip: 'Held', tone: 'held' };
    case 'StalePrice':
      return { state: 'Weekday: lenders use the live market price', chip: 'Weekday', tone: 'held' };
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
