import { describe, expect, it } from 'vitest';
import { practiceText, cronMinutes, isRolling, localTime, nextRun, practiceStage, runMinutes, scheduleText, settleTimes } from './rolling';
import type { Market } from './types';

const SCHED = { cron: '2,32 * * * *', cycleSecs: 1800, closeBeforeOpenSecs: 300, minTradingSecs: 900 };
const at = (iso: string) => Date.parse(iso);

function market(over: Partial<Market> = {}): Market {
  return {
    id: 1, symbol: 'SYNTH_A', feed_id: 990101, funder: 'G', ref_ts_us: 0n, ref_price: 10_000n, exponent: -2,
    open_ts_us: BigInt(at('2026-12-21T20:30:00Z')) * 1000n, close_ts: BigInt(at('2026-12-21T20:25:00Z') / 1000),
    b: 0n, fee_bps: 0, edges_bps: [0], prior_bps: [5000, 5000], shares: [0n, 0n], collateral: 0n, fees: 0n, deposit: 0n,
    status: 'Open', open_price: 0n, winning: 0, replay: true, ...over,
  };
}

describe('rolling sandbox schedule', () => {
  it('reads simple cron minute fields', () => {
    expect(cronMinutes('2,32 * * * *')).toEqual([2, 32]);
    expect(cronMinutes('*/30 * * * *')).toEqual([0, 30]);
    expect(cronMinutes('32,2 * * * *')).toEqual([2, 32]);
    expect(cronMinutes('2 3 * * *')).toBeNull();
    expect(cronMinutes('x * * * *')).toBeNull();
    expect(cronMinutes(undefined)).toBeNull();
  });

  it('falls back to two minutes after each cycle boundary', () => {
    expect(runMinutes({ cycleSecs: 1800 })).toEqual([2, 32]);
    expect(runMinutes(undefined)).toEqual([2, 32]);
    expect(runMinutes({ cycleSecs: 900 })).toEqual([2, 17, 32, 47]);
  });

  it('finds the next keeper run', () => {
    expect(nextRun(at('2026-12-21T20:10:00Z'), SCHED)).toBe(at('2026-12-21T20:32:00Z'));
    expect(nextRun(at('2026-12-21T20:32:00Z'), SCHED)).toBe(at('2026-12-21T20:32:00Z'));
    expect(nextRun(at('2026-12-21T20:32:30Z'), SCHED)).toBe(at('2026-12-21T21:02:00Z'));
    expect(nextRun(at('2026-12-21T23:59:00Z'), SCHED)).toBe(at('2026-12-22T00:02:00Z'));
  });

  it('settles a round at the first run after its open time', () => {
    const t = settleTimes(market(), SCHED);
    expect(t.priceAt).toBe(at('2026-12-21T20:30:00Z'));
    expect(t.settleRun).toBe(at('2026-12-21T20:32:00Z'));
  });

  it('walks a round through its stages', () => {
    const m = market();
    expect(practiceStage(m, at('2026-12-21T20:10:00Z'))).toBe('trading');
    expect(practiceStage(m, at('2026-12-21T20:27:00Z'))).toBe('closed');
    expect(practiceStage(m, at('2026-12-21T20:31:00Z'))).toBe('settling');
    expect(practiceStage(market({ status: 'Settled' }), 0)).toBe('settled');
    expect(practiceStage(market({ status: 'Voided' }), 0)).toBe('voided');
  });

  it('formats times and the schedule in the viewer zone', () => {
    expect(localTime(at('2026-12-21T20:30:00Z'), 'UTC')).toBe('20:30');
    expect(localTime(at('2026-12-21T20:30:00Z'), 'America/New_York')).toBe('15:30');
    expect(scheduleText(SCHED, at('2026-12-21T20:10:00Z'), 'UTC')).toBe('every 30 min, at :02 and :32 past the hour');
    // India is UTC+5:30, so the same runs fall at :02 and :32 there too, but in the other order.
    expect(scheduleText(SCHED, at('2026-12-21T20:10:00Z'), 'Asia/Kolkata')).toBe('every 30 min, at :02 and :32 past the hour');
    expect(scheduleText(SCHED, at('2026-12-21T20:10:00Z'), 'Asia/Kathmandu')).toBe('every 30 min, at :17 and :47 past the hour');
  });

  it('knows a rolling deployment', () => {
    expect(isRolling({ rolling: true })).toBe(true);
    expect(isRolling({})).toBe(false);
    expect(isRolling(null)).toBe(false);
  });
});

describe('practice wording', () => {
  it('turns weekend copy into practice copy', () => {
    expect(practiceText('Higher than Friday')).toBe('Higher than start');
    expect(practiceText('Pays if Monday opens at or above Friday’s close.')).toBe('Pays if it settles at or above the start price.');
    expect(practiceText('Every range you pick pays the same amount if Monday opens in it.')).toBe('Every range you pick pays the same amount if it settles in it.');
    expect(practiceText('Opens at or above')).toBe('Settles at or above');
    expect(practiceText('Nothing weekend here')).toBe('Nothing weekend here');
  });
});
