// Scoreboard: how accurate was the weekend crowd, compared with Friday's close?
//
// The keeper's `scoreboard` command writes web/public/scoreboard.json in this shape
// (schema version 1). The web app only reads it. All errors are in basis points of the
// actual Monday open, so no prices need to be published here:
//   crowdErrorBps  = (weekend mark at trading close - actual open) / actual open * 1e4
//   fridayErrorBps = (Friday close              - actual open) / actual open * 1e4
// Both are signed (positive = guessed too high). Smaller absolute value = more accurate.
//
// Example:
// {
//   "version": 1,
//   "generatedAt": "2026-12-28T15:00:00.000Z",
//   "network": "testnet",
//   "markets": [{
//     "contractId": "C...", "marketId": 5, "symbol": "TSLA",
//     "weekend": "2026-12-24", "openTime": "2026-12-28T14:30:00.000Z",
//     "oracle": "pyth", "replay": false,
//     "crowdErrorBps": -12.4, "fridayErrorBps": -86.0,
//     "bucketCount": 12, "winningBucket": 7, "winningRange": "+0.5% to +1.5%",
//     "winnerFinalOdds": 0.31, "winnerPriorOdds": 0.18,
//     "brier": 0.74, "priorBrier": 0.88,
//     "trades": 14, "traders": 6, "settleTx": "abc123..."
//   }]
// }

export const SCOREBOARD_VERSION = 1;

export interface ScoreboardMarket {
  /** Contract the market lives on (lets one file cover main and sandbox). */
  contractId?: string;
  marketId: number;
  symbol: string;
  /** ISO date (YYYY-MM-DD, New York) of the Friday (or early-close day) whose close is the reference. */
  weekend: string;
  /** ISO timestamp of the Monday open the market settled on. */
  openTime?: string;
  /** "pyth" = settled through Pyth's verifier; "synthetic" = mock verifier (sandbox/demo). */
  oracle: 'pyth' | 'synthetic';
  /** True for replays of archived weekends (the open was already known). */
  replay?: boolean;
  /** Weekend mark (implied open) at trading close vs the actual open, signed bps. */
  crowdErrorBps: number;
  /** Friday close vs the actual open, signed bps. */
  fridayErrorBps: number;
  bucketCount: number;
  /** 0-based index of the range the open landed in. */
  winningBucket: number;
  /** Human label of that range, e.g. "+0.5% to +1.5%". Optional. */
  winningRange?: string;
  /** The market's probability for the winning range when trading closed (0..1). */
  winnerFinalOdds: number;
  /** The starting (prior) probability of the winning range (0..1). Optional. */
  winnerPriorOdds?: number;
  /** Multi-class Brier score of the closing odds: sum_i (p_i - [i = winner])^2, 0 (perfect) .. 2. */
  brier: number;
  /** Same score for the starting odds, a "Friday close only" baseline. Optional. */
  priorBrier?: number;
  /** Number of buy and sell transactions. */
  trades: number;
  /** Distinct trading addresses (excluding the funder). Optional. */
  traders?: number;
  /** Hash of the settle transaction, if known. */
  settleTx: string | null;
}

export interface ScoreboardFile {
  version: number;
  generatedAt: string;
  network: string;
  markets: ScoreboardMarket[];
}

export interface ParseResult {
  file: ScoreboardFile | null;
  /** Entries skipped because a required field was missing or out of range. */
  skipped: number;
  error: string | null;
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
const optNum = (x: unknown) => (isNum(x) ? x : undefined);
const optStr = (x: unknown) => (isStr(x) ? x : undefined);

export function parseMarket(raw: unknown): ScoreboardMarket | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const ok =
    isNum(r.marketId) &&
    isStr(r.symbol) &&
    isStr(r.weekend) &&
    (r.oracle === 'pyth' || r.oracle === 'synthetic') &&
    isNum(r.crowdErrorBps) &&
    isNum(r.fridayErrorBps) &&
    isNum(r.bucketCount) &&
    isNum(r.winningBucket) &&
    r.winningBucket >= 0 &&
    r.winningBucket < r.bucketCount &&
    isNum(r.winnerFinalOdds) &&
    r.winnerFinalOdds >= 0 &&
    r.winnerFinalOdds <= 1 &&
    isNum(r.brier) &&
    r.brier >= 0 &&
    r.brier <= 2 &&
    isNum(r.trades) &&
    r.trades >= 0;
  if (!ok) return null;
  return {
    contractId: optStr(r.contractId),
    marketId: r.marketId as number,
    symbol: r.symbol as string,
    weekend: r.weekend as string,
    openTime: optStr(r.openTime),
    oracle: r.oracle as 'pyth' | 'synthetic',
    replay: typeof r.replay === 'boolean' ? r.replay : undefined,
    crowdErrorBps: r.crowdErrorBps as number,
    fridayErrorBps: r.fridayErrorBps as number,
    bucketCount: r.bucketCount as number,
    winningBucket: r.winningBucket as number,
    winningRange: optStr(r.winningRange),
    winnerFinalOdds: r.winnerFinalOdds as number,
    winnerPriorOdds: optNum(r.winnerPriorOdds),
    brier: r.brier as number,
    priorBrier: optNum(r.priorBrier),
    trades: r.trades as number,
    traders: optNum(r.traders),
    settleTx: isStr(r.settleTx) ? r.settleTx : null,
  };
}

export function parseScoreboard(raw: unknown): ParseResult {
  if (!raw || typeof raw !== 'object') return { file: null, skipped: 0, error: 'The scoreboard file is not a JSON object.' };
  const r = raw as Record<string, unknown>;
  if (r.version !== SCOREBOARD_VERSION) {
    return { file: null, skipped: 0, error: `Unsupported scoreboard version ${String(r.version)} (this app reads version ${SCOREBOARD_VERSION}).` };
  }
  const list = Array.isArray(r.markets) ? r.markets : [];
  const markets = list.map(parseMarket).filter((x): x is ScoreboardMarket => x !== null);
  markets.sort((a, b) => (a.weekend === b.weekend ? a.symbol.localeCompare(b.symbol) : b.weekend.localeCompare(a.weekend)));
  return {
    file: {
      version: SCOREBOARD_VERSION,
      generatedAt: isStr(r.generatedAt) ? r.generatedAt : '',
      network: isStr(r.network) ? r.network : 'testnet',
      markets,
    },
    skipped: list.length - markets.length,
    error: null,
  };
}

export interface ScoreSummary {
  count: number;
  /** Markets where the crowd's mark was closer to the open than Friday's close. */
  crowdCloser: number;
  /** Mean absolute errors, bps. */
  crowdMae: number;
  fridayMae: number;
  meanBrier: number;
  meanPriorBrier: number | null;
  trades: number;
}

/** Summary over the markets given (pass a filtered list, e.g. only live Pyth weekends). */
export function summarise(markets: ScoreboardMarket[]): ScoreSummary | null {
  if (markets.length === 0) return null;
  const avg = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
  const priors = markets.map((m) => m.priorBrier).filter(isNum);
  return {
    count: markets.length,
    crowdCloser: markets.filter((m) => Math.abs(m.crowdErrorBps) < Math.abs(m.fridayErrorBps)).length,
    crowdMae: avg(markets.map((m) => Math.abs(m.crowdErrorBps))),
    fridayMae: avg(markets.map((m) => Math.abs(m.fridayErrorBps))),
    meanBrier: avg(markets.map((m) => m.brier)),
    meanPriorBrier: priors.length === markets.length ? avg(priors) : null,
    trades: markets.reduce((a, m) => a + m.trades, 0),
  };
}

/** Multi-class Brier score: sum_i (p_i - [i = winner])^2. Exported for the keeper to match. */
export function brierScore(odds: number[], winner: number): number {
  return odds.reduce((a, p, i) => a + (p - (i === winner ? 1 : 0)) ** 2, 0);
}
