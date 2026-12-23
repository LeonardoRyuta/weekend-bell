import { describe, expect, it } from 'vitest';
import { guardUsd, guardWords } from './guard';
import { marketSession } from './nytime';

const at = (iso: string) => new Date(iso);

describe('marketSession', () => {
  it('regular hours on a trading day are open (winter: 14:30 to 21:00 UTC)', () => {
    expect(marketSession(at('2026-12-23T14:29:00Z'))).toBe('after-hours');
    expect(marketSession(at('2026-12-23T14:30:00Z'))).toBe('open');
    expect(marketSession(at('2026-12-23T16:37:00Z'))).toBe('open');
    expect(marketSession(at('2026-12-23T20:59:00Z'))).toBe('open');
    expect(marketSession(at('2026-12-23T21:00:00Z'))).toBe('after-hours');
  });
  it('the Christmas early close (13:00 ET) starts the closure; it runs to the Monday bell', () => {
    expect(marketSession(at('2026-12-24T17:59:00Z'))).toBe('open');
    expect(marketSession(at('2026-12-24T18:00:00Z'))).toBe('shut');
    expect(marketSession(at('2026-12-26T12:00:00Z'))).toBe('shut');
    expect(marketSession(at('2026-12-28T14:30:00Z'))).toBe('open');
  });
  it('summer time and a weekday holiday', () => {
    expect(marketSession(at('2027-06-02T13:30:00Z'))).toBe('open');
    expect(marketSession(at('2027-06-02T20:00:00Z'))).toBe('after-hours');
    expect(marketSession(at('2026-11-26T16:00:00Z'))).toBe('shut'); // Thanksgiving
  });
});

describe('guardWords', () => {
  const now = Date.parse('2026-12-23T16:37:00Z');
  it('during the regular session a held price is the last Pyth refresh, never a closure', () => {
    const w = guardWords('Held', { session: 'open', at: now - 42 * 60_000, now });
    expect(w).toEqual({ state: 'Market open: last Pyth price, 42 min ago', chip: 'Pyth', tone: 'live' });
    expect(w.state).not.toMatch(/shut/i);
    expect(guardWords('Held', { session: 'open' }).state).toBe('Market open: last Pyth price');
  });
  it('after hours and over a closure it is held', () => {
    expect(guardWords('Held', { session: 'after-hours', at: now - 3 * 3600_000, now }).state).toBe('After hours: last Pyth price, 3 h ago');
    expect(guardWords('Held', { session: 'shut' })).toEqual({ state: 'Market shut: last good price held', chip: 'Held', tone: 'held' });
    expect(guardWords('Held').state).toBe('Market shut: last good price held');
  });
  it('says plainly what a lender gets', () => {
    expect(guardWords('Regular', { session: 'open' }).state).toBe('Market open: live Pyth price');
    expect(guardWords('StalePrice', { session: 'open' }).chip).toBe('Waiting');
    expect(guardWords('StalePrice', { session: 'after-hours' }).state).toBe('After hours: no price until the next Pyth refresh');
    expect(guardWords('StalePrice', { session: 'shut' }).state).toMatch(/^Market shut/);
    expect(guardWords('Weekend')).toEqual({ state: 'Weekend: lenders read the forecast', chip: 'Forecast', tone: 'weekend' });
    expect(guardWords('WeekendClamped').chip).toBe('Capped');
    expect(guardWords('Diverged').tone).toBe('refused');
    expect(guardWords('Nope').state).toBe('Refused');
  });
  it('reads 7 decimals', () => expect(guardUsd(3921100000n)).toBeCloseTo(392.11, 6));
});
