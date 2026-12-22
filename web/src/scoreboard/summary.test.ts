import { describe, expect, it } from 'vitest';
import { summarize, summaryText } from './summary';

const row = (weekend: string, trades: number, crowd: number, friday: number) => ({ weekend, trades, crowdErrorBps: crowd, fridayErrorBps: friday });

describe('track record summary', () => {
  it('does not count weekend 1 (no trades: the forecast was the prior)', () => {
    const w1 = [row('2026-12-18', 0, -200, -201), row('2026-12-18', 0, -7, -33), row('2026-12-18', 0, -5, -30)];
    const s = summarize(w1);
    expect(s).toMatchObject({ counted: 0, wins: 0, idleWeekends: [1] });
    expect(summaryText(s)).toBe('Weekend 1 had no trades, so it isn’t counted.');
    expect(summaryText(s)).not.toMatch(/3 of 3/);
  });

  it('scores weekend 2 only once it traded, and names the idle weekend', () => {
    const rows = [row('2026-12-18', 0, -200, -201), row('2026-12-24', 12, 10, 50), row('2026-12-24', 4, 60, 20), row('2026-12-24', 0, 5, 30)];
    const s = summarize(rows);
    expect(s).toEqual({ counted: 2, wins: 1, weekends: 1, idleWeekends: [1], idleMarkets: 1 });
    expect(summaryText(s)).toBe(
      'So far: forecast closer in 1 of 2 (n = 2 markets with trades, 1 weekend). Weekend 1 had no trades, so it isn’t counted. 1 market without trades isn’t counted.',
    );
  });
});
