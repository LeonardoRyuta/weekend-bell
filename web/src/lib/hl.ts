// Hyperliquid's public info API, read from the browser for the practice ticker. Same series the
// practice rounds settle on: 1-minute candles, the close of the candle that ends at the round's end.
// Never used for live weekend markets (those settle on Pyth, which the browser never fetches).

export const HL_INFO_URL = 'https://api.hyperliquid.xyz/info';

export interface Candle {
  /** Candle open time (ms). */
  t: number;
  /** Candle close time (ms, inclusive end). */
  T: number;
  /** Close price. */
  c: number;
}

/** Parses candleSnapshot's answer, dropping anything malformed, oldest first. */
export function parseCandles(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => {
      const r = x as { t?: unknown; T?: unknown; c?: unknown };
      const c = Number(r.c);
      const t = Number(r.t);
      const T = Number(r.T);
      return Number.isFinite(c) && c > 0 && Number.isFinite(t) ? { t, T: Number.isFinite(T) ? T : t + 59_999, c } : null;
    })
    .filter((x): x is Candle => x !== null)
    .sort((a, b) => a.t - b.t);
}

export async function fetchCandles(coin: string, startMs: number, endMs: number, fetchFn: typeof fetch = fetch): Promise<Candle[]> {
  const res = await fetchFn(HL_INFO_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval: '1m', startTime: Math.floor(startMs), endTime: Math.floor(endMs) } }),
  });
  if (!res.ok) throw new Error(`Hyperliquid said ${res.status}`);
  return parseCandles(await res.json());
}

/** The curl anyone can run to check a practice settlement price. */
export function settleCurl(coin: string, endMs: number): string {
  const body = JSON.stringify({ type: 'candleSnapshot', req: { coin, interval: '1m', startTime: endMs - 60_000, endTime: endMs } });
  return `curl -s ${HL_INFO_URL} -H 'content-type: application/json' -d '${body}'`;
}
