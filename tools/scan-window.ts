// Pure helpers for tools/scan-mainnet.ts: the US market closure of Christmas weekend 2026, ages, and which
// oracle symbols look like a stock or ETF. No network.

/**
 * Last regular US session before the scan: Thu 24 Dec 2026, early close 13:00 ET = 18:00 UTC
 * (Fri 25 Dec is a market holiday). Next regular open: Mon 28 Dec 2026, 09:30 ET = 14:30 UTC.
 */
export const CLOSE_UTC = Date.UTC(2026, 11, 24, 18, 0);
export const REOPEN_UTC = Date.UTC(2026, 11, 28, 14, 30);

/** True if a unix-seconds timestamp falls after the last close and before the next open. */
export const insideClosure = (tsSec: number) => tsSec * 1000 >= CLOSE_UTC && tsSec * 1000 < REOPEN_UTC;

/** Age in hours of a unix-seconds timestamp at `nowMs`, one decimal. */
export const ageHours = (tsSec: number, nowMs: number) => Math.round((nowMs - tsSec * 1000) / 360_000) / 10;

/** Some oracles stamp in milliseconds; normalise to seconds. */
export const toSeconds = (ts: number) => (ts > 1e12 ? Math.floor(ts / 1000) : ts);

/** Tickers we look for: US stocks and ETFs, the Stellar-issued equity funds, and tokenized-stock forms of them. */
export const STOCK_TICKERS = [
  "TSLA", "AAPL", "NVDA", "MSFT", "AMZN", "GOOGL", "GOOG", "META", "COIN", "MSTR", "HOOD",
  "SPY", "QQQ", "VOO", "IVV", "VTI", "DIA", "IWM", "SPX", "NDX", "JQQQ", "SPXU", "SPXUX",
];

/**
 * True if an oracle symbol looks like a stock or ETF: a known ticker, alone or with a quote ("TSLA/USD"),
 * or as a tokenized form (xStocks "TSLAx", Ondo "TSLAon", Backed "bTSLA"). "DIA" alone is DIA's token
 * on some feeds, so it only counts with an ETF suffix or quote.
 */
export function looksLikeStock(symbol: string) {
  const base = symbol.split(/[/:_-]/)[0];
  for (const t of STOCK_TICKERS) {
    if (t === "DIA" && base === "DIA") continue;
    if (base.toUpperCase() === t) return true;
    if (base === `${t}x` || base === `${t}on` || base === `b${t}`) return true;
  }
  return false;
}
