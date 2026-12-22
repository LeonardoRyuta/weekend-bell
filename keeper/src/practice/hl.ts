// Hyperliquid public info API (no key, CORS *): the price source of the practice sandbox.
// Docs: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
// Rate limit: 1,200 weight per minute per IP; a candleSnapshot or metaAndAssetCtxs call is ~20, so a cycle
// (3 symbols, a few calls each) uses well under 10% of it.

export const HL_INFO_URL = "https://api.hyperliquid.xyz/info";
/** The HIP-3 deployer dex that lists the equity perps (trade.xyz). */
export const HL_DEX = "xyz";

/** One candle as Hyperliquid returns it (prices and sizes are decimal strings). */
export interface HlCandle {
  /** open time (ms) */
  t: number;
  /** close time (ms, t + interval − 1) */
  T: number;
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
  /** number of trades in the candle (0: no trade, o = c = h = l = the previous close) */
  n: number;
}

export interface HlAssetCtx { markPx: string; oraclePx: string; midPx: string | null; dayNtlVlm: string }

async function post<T>(body: unknown, timeoutMs: number, tries: number): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(HL_INFO_URL, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) throw new Error(`Hyperliquid info HTTP ${r.status}`);
      return (await r.json()) as T;
    } catch (e) {
      last = e;
      if (i + 1 < tries) await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
  throw new Error(`Hyperliquid unreachable: ${last instanceof Error ? last.message : String(last)}`);
}

/** Candles of `coin` with open time in [startMs, endMs]; HL keeps only the newest 5,000 per interval. */
export function candleSnapshot(coin: string, interval: string, startMs: number, endMs: number, timeoutMs = 10_000, tries = 3) {
  return post<HlCandle[]>({ type: "candleSnapshot", req: { coin, interval, startTime: startMs, endTime: endMs } }, timeoutMs, tries);
}

/** Current mark prices of the xyz dex, by coin name (e.g. "xyz:TSLA"). */
export async function markPrices(timeoutMs = 10_000, tries = 3): Promise<Map<string, HlAssetCtx>> {
  const [meta, ctxs] = await post<[{ universe: { name: string }[] }, HlAssetCtx[]]>({ type: "metaAndAssetCtxs", dex: HL_DEX }, timeoutMs, tries);
  const out = new Map<string, HlAssetCtx>();
  meta.universe.forEach((u, i) => { if (ctxs[i]) out.set(u.name, ctxs[i]); });
  return out;
}

/** A decimal string ("387.5", "27553.0") as an integer mantissa at `exponent` (−5 → 38750000), rounded half up. */
export function toMantissa(dec: string, exponent = -5): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(dec.trim());
  if (!m) throw new Error(`not a price: ${dec}`);
  const places = -exponent;
  const frac = (m[2] ?? "").padEnd(places + 1, "0");
  const base = BigInt(m[1] + frac.slice(0, places));
  return Number(frac[places]) >= 5 ? base + 1n : base;
}
