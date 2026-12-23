// CoinFeed: backfill, then socket ticks; polling when the socket can't be used; paused while hidden.
// A fake socket, fetch and document; no network.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoinFeed, pointsSince } from './hlStore';

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.closed = true;
    this.onclose?.();
  }
  frame(x: unknown) {
    this.onmessage?.({ data: typeof x === 'string' ? x : JSON.stringify(x) });
  }
}

const T0 = Date.UTC(2026, 11, 23, 12, 0);
let candlesServed: { t: number; T: number; c: string }[];
let fetchOk: boolean;
let visHandler: (() => void) | null;
const doc = { visibilityState: 'visible', addEventListener: (_: string, f: () => void) => (visHandler = f), removeEventListener: () => (visHandler = null) };

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  FakeSocket.all = [];
  candlesServed = [
    { t: T0 - 120_000, T: T0 - 60_001, c: '100' },
    { t: T0 - 60_000, T: T0 - 1, c: '101' },
  ];
  fetchOk = true;
  visHandler = null;
  doc.visibilityState = 'visible';
  vi.stubGlobal('document', doc);
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => (fetchOk ? new Response(JSON.stringify(candlesServed), { status: 200 }) : new Response('no', { status: 500 }))),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => vi.advanceTimersByTimeAsync(1_000);

describe('CoinFeed', () => {
  it('backfills candles, then streams trades over the socket', async () => {
    const f = new CoinFeed('xyz:TSLA');
    const heard = vi.fn();
    const off = f.subscribe(heard);
    await settle();
    expect(f.get().candles).toHaveLength(2);
    expect(f.get().price).toBe(101);
    expect(heard).toHaveBeenCalled();

    const ws = FakeSocket.all[0];
    ws.onopen?.();
    expect(ws.sent.map((s) => JSON.parse(s).subscription.type)).toEqual(['trades', 'candle']);
    expect(f.get().via).toBe('ws');

    ws.frame({ channel: 'trades', data: [{ px: '102.5', time: T0 + 1_000 }, { px: 'x', time: T0 }, { px: '102', time: T0 + 500 }] });
    expect(f.get().price).toBe(102.5);
    ws.frame({ channel: 'candle', data: { t: T0, T: T0 + 59_999, c: '103' } });
    expect(f.get().candles.at(-1)?.c).toBe(103);
    ws.frame('not json');
    ws.frame({ channel: 'other' });
    expect(f.get().price).toBe(102.5);

    off();
    expect(ws.closed).toBe(true);
  });

  it('polls when the socket closes, and retries the socket later', async () => {
    const f = new CoinFeed('xyz:QQQ');
    const off = f.subscribe(() => undefined);
    await settle();
    const ws = FakeSocket.all[0];
    ws.onopen?.();
    ws.onerror?.();
    expect(f.get().via).toBe('poll');
    await vi.advanceTimersByTimeAsync(16_000);
    expect(FakeSocket.all.length).toBe(2);
    off();
  });

  it('falls back to polling when the socket stays silent', async () => {
    const f = new CoinFeed('xyz:VOO');
    const off = f.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(5_500);
    expect(f.get().via).toBe('poll');
    off();
  });

  it('says it is down after three failed reads with no socket', async () => {
    vi.stubGlobal('WebSocket', undefined);
    fetchOk = false;
    const f = new CoinFeed('xyz:DOWN');
    const off = f.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(f.get().down).toBe(true);
    expect(f.get().price).toBeNull();
    off();
  });

  it('pauses while the tab is hidden and resumes when it is back', async () => {
    const f = new CoinFeed('xyz:HIDE');
    const off = f.subscribe(() => undefined);
    await settle();
    const ws = FakeSocket.all[0];
    doc.visibilityState = 'hidden';
    visHandler?.();
    expect(ws.closed).toBe(true);
    doc.visibilityState = 'visible';
    visHandler?.();
    await settle();
    expect(FakeSocket.all.length).toBe(2);
    off();
  });
});

describe('pointsSince', () => {
  it('keeps candles that end after the start, as chart points', () => {
    const pts = pointsSince(
      [
        { t: 0, T: 59_999, c: 1 },
        { t: 60_000, T: 119_999, c: 2 },
      ],
      100_000,
    );
    expect(pts).toEqual([{ t: 119_999, v: 2 }]);
  });
});
