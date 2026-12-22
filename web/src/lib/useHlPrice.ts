import { useEffect, useState } from 'react';
import { fetchCandles, type Candle } from './hl';

export interface HlPrice {
  /** Latest 1-minute candle close, or null before the first answer. */
  price: number | null;
  /** Candles since `sinceMs`, oldest first (for the sparkline). */
  candles: Candle[];
  /** When the last good answer came (ms). */
  at: number | null;
  /** True after a few failed polls in a row: practice pauses, we never invent a price. */
  down: boolean;
}

const EMPTY: HlPrice = { price: null, candles: [], at: null, down: false };

/** Polls Hyperliquid every `everyMs` (paused while the tab is hidden). Pass coin = undefined to stay idle. */
export function useHlPrice(coin: string | undefined, sinceMs: number, everyMs = 4000): HlPrice {
  const [state, setState] = useState<HlPrice>(EMPTY);
  useEffect(() => {
    setState(EMPTY);
    if (!coin) return;
    let alive = true;
    let fails = 0;
    const since = Math.max(sinceMs, Date.now() - 45 * 60_000);
    const tick = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const candles = await fetchCandles(coin, since, Date.now() + 60_000);
        if (!alive) return;
        fails = 0;
        const last = candles[candles.length - 1];
        setState({ price: last ? last.c : null, candles, at: Date.now(), down: !last });
      } catch {
        if (!alive) return;
        fails++;
        if (fails >= 3) setState((s) => ({ ...s, down: true }));
      }
    };
    void tick();
    const t = setInterval(() => void tick(), everyMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [coin, sinceMs, everyMs]);
  return state;
}
