import { describe, expect, it } from 'vitest';
import { cadence, keeperRun } from './schedule';

const at = (h: number, m: number, s = 0) => Date.UTC(2026, 11, 21, h, m, s);

describe('practice schedule', () => {
  it('cron schedules run at the listed minutes', () => {
    const s = { cron: '2,32 * * * *', cycleSecs: 1800 };
    expect(keeperRun(at(21, 0), s)).toBe(at(21, 2));
    expect(keeperRun(at(21, 3), s)).toBe(at(21, 32));
  });

  it('slot grids run a short delay after each slot', () => {
    const s = { cycleSecs: 1800, roundSecs: 3600, runDelaySecs: 20 };
    expect(keeperRun(at(21, 0), s)).toBe(at(21, 0, 20));
    expect(keeperRun(at(21, 0, 20), s)).toBe(at(21, 0, 20));
    expect(keeperRun(at(21, 1), s)).toBe(at(21, 30, 20));
    expect(cadence(s)).toEqual({ everyMin: 30, roundMin: 60 });
  });

  it('defaults to a 30-minute grid', () => {
    expect(cadence(undefined)).toEqual({ everyMin: 30, roundMin: 30 });
    expect(keeperRun(at(21, 0), {})).toBe(at(21, 1));
  });
});
