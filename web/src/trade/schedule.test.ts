import { describe, expect, it } from 'vitest';
import { cadence, keeperRun, practiceGap } from './schedule';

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

describe('practiceGap', () => {
  const sched = { cycleSecs: 1800, roundSecs: 1800, closeBeforeOpenSecs: 300, runDelaySecs: 20, cron: '0,25,30,55 * * * *' };
  const at = (hhmmss: string) => Date.parse(`2026-12-22T${hhmmss}Z`);
  it('between 21:55:00 and the runner landing, the next round is starting and ends at 22:30', () => {
    for (const t of ['21:55:00', '21:55:20', '21:57:30']) {
      const g = practiceGap(at(t), sched);
      expect(g.starting).toBe(true);
      expect(g.opensAt).toBe(at('21:55:00'));
      expect(g.endsAt).toBe(at('22:30:00'));
    }
  });
  it('the :25 creation ends at the next hour', () => {
    expect(practiceGap(at('22:25:05'), sched).endsAt).toBe(at('23:00:00'));
  });
  it('long after a missed creation it names the next one', () => {
    const g = practiceGap(at('22:10:00'), sched);
    expect(g.starting).toBe(false);
    expect(g.opensAt).toBe(at('22:25:00'));
    expect(g.endsAt).toBe(at('23:00:00'));
  });
});
