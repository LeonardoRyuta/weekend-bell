// Practice rounds on real prices (Hyperliquid xyz equity perps, 24/7). Pure functions, unit-tested.
//
// Schedule (docs/PRACTICE.md). Rounds end on the half-hour grid (:00 and :30 UTC). The round ending at E
// trades from E − 35 min to E − 5 min, then shows "result in…" for 5 minutes; the next round is created at
// that close, E − 5 min, so one round per symbol is always tradable and the only overlap is the 5-minute
// result wait. The reference is the price at creation (E − 35 min) and the result is the price at E.
//
// Price at an instant T (both the reference and the result): the close of Hyperliquid's 1-minute candle
// that ends at T, i.e. the last trade before T. HL emits a candle every minute, carrying the previous close
// when nothing traded, so anyone can recheck it later with one candleSnapshot call. If nothing traded in
// the 15 minutes before T, or that last trade is more than 0.5% from markPx, the keeper uses markPx and
// flags it. markPx has no history API, so the fallback is only applied when the keeper fetched the mark
// within 2 minutes of T; a late settle keeps the candle close and flags a quiet market as "late".
import { type HlCandle, toMantissa } from "./hl.ts";
import { sessionOf, type Session } from "./sessions.ts";

export interface PracticeSymbol {
  /** on-chain symbol (sandbox contract only) */
  symbol: string;
  feedId: number;
  /** Hyperliquid coin */
  coin: string;
  /** short display name */
  name: string;
  /** what the perp tracks, for the subtitle */
  tracks: string;
  /** one-line label for cards */
  label: string;
}

/** Never labelled QQQ / VOO: XYZ100 and SP500 are index perps in index points, not the ETFs. */
export const PRACTICE_SYMBOLS: readonly PracticeSymbol[] = [
  { symbol: "TSLA", feedId: 990201, coin: "xyz:TSLA", name: "Tesla", tracks: "Tesla stock (TSLA)", label: "Tesla perp (xyz:TSLA)" },
  { symbol: "US100", feedId: 990202, coin: "xyz:XYZ100", name: "US100", tracks: "Nasdaq-100 index", label: "US100 perp (xyz:XYZ100), tracks the Nasdaq-100" },
  { symbol: "US500", feedId: 990203, coin: "xyz:SP500", name: "US500", tracks: "S&P 500 index", label: "US500 perp (xyz:SP500), tracks the S&P 500" },
];
export const practiceSymbol = (s: string) => PRACTICE_SYMBOLS.find((x) => x.symbol === s);

/** Rounds end every ROUND_S on the UTC half-hour grid. */
export const ROUND_S = 1800;
/** Trading closes this long before the result. */
export const CLOSE_BEFORE_S = 300;
/** Reference → result: the round is created at the previous round's close. */
export const REF_BEFORE_END_S = ROUND_S + CLOSE_BEFORE_S;
/** A late keeper only creates a round if at least this much trading time is left. */
export const MIN_TRADING_S = 600;
/** The result candle must be complete: settle from this long after the round end. */
export const SETTLE_AFTER_S = 10;
/** Price exponent of the signed practice messages. */
export const EXPONENT = -5;

/** Quiet-market rule. */
export const QUIET_WINDOW_S = 900;
export const MAX_TRADE_MARK_DEV = 0.005;
/** markPx is only a fallback for T if it was fetched within this long of T. */
export const MARK_FRESH_S = 120;

export interface RoundPlan {
  /** reference instant (unix s, a whole minute): the round's creation time */
  refS: number;
  /** trading closes (unix s) */
  closeS: number;
  /** the result instant (unix s, on the :00/:30 grid) */
  endS: number;
  session: Session;
}

/**
 * The round a run at `nowS` should make sure exists: the one whose trading window [end − 35 min, end − 5 min)
 * contains now. On time (run a few seconds after the previous close) its reference is that close; a late run
 * uses the last whole minute instead (never a price from before the round could be traded). Undefined if
 * under MIN_TRADING_S of trading is left (the next run creates the following round).
 */
export function planAt(nowS: number): RoundPlan | undefined {
  const endS = Math.floor((nowS + CLOSE_BEFORE_S) / ROUND_S) * ROUND_S + ROUND_S;
  const closeS = endS - CLOSE_BEFORE_S;
  const refS = Math.max(endS - REF_BEFORE_END_S, Math.floor((nowS - 5) / 60) * 60);
  if (closeS - nowS < MIN_TRADING_S || nowS < refS + 3) return undefined;
  return { refS, closeS, endS, session: sessionOf(refS, endS) };
}

export type PriceSource = "trade" | "mark" | "trade-late-quiet";
/** Stored in the signed message's `confidence` property, so the source is visible on chain (tx arguments). */
export const SOURCE_CODE: Record<PriceSource, bigint> = { trade: 0n, mark: 1n, "trade-late-quiet": 2n };

export interface FixedPrice {
  /** mantissa at EXPONENT */
  mantissa: bigint;
  /** the decimal price used */
  px: string;
  source: PriceSource;
  /** why the trade price was not used as is */
  flag?: string;
  /** the 1-minute candle close ending at T (always reported, for checking) */
  candleClose: string;
  /** open time (ms) of the newest candle with a trade in the 15 min before T, if any */
  lastTradeCandleMs?: number;
  markPx?: string;
}

/**
 * The price at instant `atS` from 1-minute candles covering at least [atS − 15 min, atS) and, optionally,
 * markPx fetched at `mark.atS`. Throws if the candle ending at `atS` is not in `candles` yet.
 */
export function fixPrice(candles: HlCandle[], atS: number, mark?: { px: string; atS: number }): FixedPrice {
  const atMs = atS * 1000;
  const last = candles.find((c) => c.t === atMs - 60_000);
  if (!last) throw new Error(`no 1-minute candle ending at ${new Date(atMs).toISOString()} yet`);
  const traded = candles.filter((c) => c.t >= atMs - QUIET_WINDOW_S * 1000 && c.t < atMs && c.n > 0);
  const lastTradeCandleMs = traded.length ? Math.max(...traded.map((c) => c.t)) : undefined;
  const base = { candleClose: last.c, lastTradeCandleMs, markPx: mark?.px };
  const markUsable = mark && Math.abs(mark.atS - atS) <= MARK_FRESH_S && Number(mark.px) > 0;
  if (markUsable) {
    let flag: string | undefined;
    if (lastTradeCandleMs === undefined) flag = "no trade in the 15 minutes before";
    else if (Math.abs(Number(last.c) / Number(mark.px) - 1) > MAX_TRADE_MARK_DEV) flag = "last trade more than 0.5% from the mark price";
    if (flag) return { ...base, mantissa: toMantissa(mark.px, EXPONENT), px: mark.px, source: "mark", flag };
  } else if (lastTradeCandleMs === undefined) {
    return { ...base, mantissa: toMantissa(last.c, EXPONENT), px: last.c, source: "trade-late-quiet",
      flag: "no trade in the 15 minutes before; settled late, so no mark price from that moment" };
  }
  return { ...base, mantissa: toMantissa(last.c, EXPONENT), px: last.c, source: "trade" };
}

/** Candle request window for `fixPrice` at `atS` (ms). */
export const candleWindow = (atS: number) => ({ startMs: (atS - QUIET_WINDOW_S - 60) * 1000, endMs: atS * 1000 });

/** Move in bps between two mantissas, floored like the contract's gap_bps. */
export const gapBps = (ref: bigint, open: bigint) => Number(((open - ref) * 10_000n - (open < ref ? ref - 1n : 0n)) / ref);
