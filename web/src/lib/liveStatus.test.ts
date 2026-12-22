import { describe, expect, it } from 'vitest';
import { isFresh, nextOpenMs, parseLiveStatus, statusWords } from './liveStatus';

describe('live-status.json', () => {
  it('parses what it can and ignores the rest', () => {
    expect(parseLiveStatus(null)).toBeNull();
    expect(parseLiveStatus([1])).toBeNull();
    const s = parseLiveStatus({ heartbeat: '2026-12-22T10:00:00Z', nextOpen: 'soon', keyOk: true, phase: 'paused_holiday', lastError: '' });
    expect(s).toEqual({ heartbeat: '2026-12-22T10:00:00Z', nextOpen: null, keyOk: true, phase: 'paused_holiday', lastError: null });
    expect(statusWords(s)).toBe('Paused holiday');
    expect(statusWords(null)).toBeNull();
  });

  it('is fresh for two hours after the heartbeat', () => {
    const s = parseLiveStatus({ heartbeat: '2026-12-22T10:00:00Z' });
    expect(isFresh(s, Date.parse('2026-12-22T11:59:00Z'))).toBe(true);
    expect(isFresh(s, Date.parse('2026-12-22T12:01:00Z'))).toBe(false);
    expect(isFresh(null, 0)).toBe(false);
  });

  it('prefers the runner’s next open when it is in the future', () => {
    const now = Date.parse('2026-12-22T10:00:00Z');
    const cal = Date.parse('2026-12-24T18:00:00Z');
    expect(nextOpenMs(parseLiveStatus({ nextOpen: '2026-12-24T18:01:00Z' }), now, cal)).toEqual({ at: Date.parse('2026-12-24T18:01:00Z'), source: 'runner' });
    expect(nextOpenMs(parseLiveStatus({ nextOpen: '2026-12-20T18:01:00Z' }), now, cal)).toEqual({ at: cal, source: 'calendar' });
    expect(nextOpenMs(null, now, cal).source).toBe('calendar');
  });
});
