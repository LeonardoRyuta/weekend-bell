import { describe, expect, it } from 'vitest';
import { scoreSentence } from '../pages/Scoreboard';
import type { ScoreboardMarket } from './schema';

const row = (crowd: number, friday: number, trades: number): ScoreboardMarket =>
  ({ marketId: crowd, symbol: 'TSLA', weekend: '2026-12-18', oracle: 'pyth', crowdErrorBps: crowd, fridayErrorBps: friday, trades, brier: 0.8, winnerFinalOdds: 0.3, winningBucket: 5, bucketCount: 11 }) as unknown as ScoreboardMarket;

describe('scoreboard sentence', () => {
  it('does not credit the crowd for markets with no trades', () => {
    const s = scoreSentence([row(7, 33, 4), row(27, 30, 0)], 'weekend');
    expect(s).toMatch(/in 1 of 1 weekend that had trades/);
    expect(s).toMatch(/1 more had no trades, so their mark is just the starting odds/);
  });
  it('says so when nothing traded', () => {
    expect(scoreSentence([row(27, 30, 0)], 'round')).toBe('This round had no trades, so its mark is just the starting odds. There is no forecast to score yet.');
  });
});
