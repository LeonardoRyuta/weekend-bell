import { describe, expect, it } from 'vitest';
import { fetchCandles, parseCandles, settleCurl } from './hl';

describe('Hyperliquid candles', () => {
  it('parses, sorts and drops junk', () => {
    const raw = [
      { t: 120000, T: 179999, c: '101.5', o: '1' },
      { t: 60000, T: 119999, c: '100.25' },
      { t: 'x', c: '1' },
      { t: 180000, c: '0' },
    ];
    expect(parseCandles(raw)).toEqual([
      { t: 60000, T: 119999, c: 100.25 },
      { t: 120000, T: 179999, c: 101.5 },
    ]);
    expect(parseCandles({})).toEqual([]);
  });

  it('posts a candleSnapshot request', async () => {
    let body = '';
    const f = (async (_u: string, init: RequestInit) => {
      body = String(init.body);
      return new Response(JSON.stringify([{ t: 0, T: 59999, c: '10' }]), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await fetchCandles('xyz:TSLA', 1000.7, 2000, f)).toEqual([{ t: 0, T: 59999, c: 10 }]);
    expect(JSON.parse(body)).toEqual({ type: 'candleSnapshot', req: { coin: 'xyz:TSLA', interval: '1m', startTime: 1000, endTime: 2000 } });
    expect(settleCurl('xyz:TSLA', 120000)).toContain('"startTime":60000');
  });
});
