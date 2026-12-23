// Forecast log: the history of Weekend Bell's own on-chain forecast, kept beyond the contract's 32-point ring.
//
// web/public/forecast-log.json holds, per deployment and market, the SEP-40 marks the contract recorded (one per
// trade: `prices(Asset::Other(symbol), 32)`) plus samples of `implied_open` taken by the keeper. Only our own
// on-chain numbers: no Pyth message or Pyth price is ever written. The settled open, which the contract also
// records as a mark, is left out by keeping only points inside a market's trading window (created..close).
// The Pages build carries the deployed file forward and appends to it (`forecast:log`), so the history grows
// across builds; the live tick and the sandbox cycle append to the local copy too.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ROOT } from "./config.ts";
import { Market, WeekendBell } from "./wb.ts";

export const FORECAST_FILE = process.env.WB_FORECAST_FILE ?? join(ROOT, "web", "public", "forecast-log.json");
/** Newest points kept per market (a weekend at one trade per 30 min is ~150). */
export const MAX_POINTS = 2000;

/** [unix seconds, price with 7 decimals (the contract's `decimals()`)] */
export type ForecastPoint = [number, number];
export interface ForecastMarket {
  id: number; symbol: string;
  /** when the market was created and when its trading closes (unix s) */
  createdAt: number; closesAt: number;
  /** the result moment (Monday's open for live markets, the round's end for practice), unix s */
  resultAt: number;
  status: string;
  points: ForecastPoint[];
}
export interface ForecastDeployment { contractId: string; markets: ForecastMarket[] }
export interface ForecastLog {
  version: 1;
  note: string;
  decimals: 7;
  updatedAt: string;
  deployments: Record<string, ForecastDeployment>;
}

export const NOTE = "Weekend Bell's forecast of each market's result price, read from its contracts on Stellar testnet: " +
  "the SEP-40 mark after every trade and samples of implied_open. Our own on-chain numbers only, no Pyth prices. " +
  "Live markets start from a Pyth Pro reference price, so credit Pyth Network where you show them.";

export const emptyLog = (): ForecastLog => ({ version: 1, note: NOTE, decimals: 7, updatedAt: new Date(0).toISOString(), deployments: {} });

export function readForecastLog(file = FORECAST_FILE): ForecastLog {
  try {
    const j = JSON.parse(readFileSync(file, "utf8")) as ForecastLog;
    return j?.version === 1 && j.deployments ? j : emptyLog();
  } catch { return emptyLog(); }
}

export function writeForecastLog(log: ForecastLog, file = FORECAST_FILE) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(log) + "\n");
}

const createdS = (m: Market) => (m.created_at > 0n ? Number(m.created_at) : Number(m.ref_ts_us / 1_000_000n));

/** Merge two logs (e.g. the deployed copy and a cached one): the union of points per market. */
export function unionLogs(a: ForecastLog, b: ForecastLog): ForecastLog {
  const out: ForecastLog = { ...a, deployments: { ...a.deployments } };
  for (const [k, db] of Object.entries(b.deployments)) {
    const da = out.deployments[k];
    if (!da || da.contractId !== db.contractId) {
      if (!da || Date.parse(b.updatedAt) > Date.parse(a.updatedAt)) out.deployments[k] = db;
      continue;
    }
    const byId = new Map(da.markets.map((m) => [m.id, { ...m }]));
    for (const m of db.markets) {
      const cur = byId.get(m.id);
      byId.set(m.id, cur ? { ...cur, status: Date.parse(b.updatedAt) > Date.parse(a.updatedAt) ? m.status : cur.status, points: mergePoints(cur.points, m.points) } : m);
    }
    out.deployments[k] = { contractId: da.contractId, markets: [...byId.values()].sort((x, y) => x.id - y.id) };
  }
  out.updatedAt = new Date(Math.max(Date.parse(a.updatedAt) || 0, Date.parse(b.updatedAt) || 0)).toISOString();
  return out;
}

/** Points sorted by time, one per second (a later source wins), at most MAX_POINTS (newest kept). */
export function mergePoints(a: ForecastPoint[], b: ForecastPoint[]): ForecastPoint[] {
  const m = new Map<number, number>();
  for (const [t, p] of [...a, ...b]) m.set(t, p);
  return [...m.entries()].sort((x, y) => x[0] - y[0]).slice(-MAX_POINTS);
}

/**
 * Add the marks and samples read now to deployment `key` of the log (pure).
 * - `markets`: the deployment's markets we know (replays are ignored: they never feed the mark);
 * - `history`: per symbol, the contract's mark ring (`prices`), any order;
 * - `samples`: implied_open per trading market at `nowS`;
 * - `keepSinceS`: drop markets that closed before this (practice rounds: keep a day).
 * A different contract id starts the deployment afresh (a redeploy).
 */
export function mergeForecast(
  log: ForecastLog, key: string, contractId: string, markets: Market[],
  history: Record<string, { price: bigint; timestamp: bigint }[]>, samples: { id: number; price: bigint }[],
  nowS: number, o: { keepSinceS?: number } = {},
): ForecastLog {
  const prev = log.deployments[key]?.contractId === contractId ? log.deployments[key].markets : [];
  const byId = new Map(prev.map((m) => [m.id, { ...m, points: [...m.points] }]));
  const live = markets.filter((m) => !m.replay);
  for (const m of live) {
    const cur = byId.get(m.id);
    const meta = {
      id: m.id, symbol: m.symbol, createdAt: createdS(m), closesAt: Number(m.close_ts),
      resultAt: Number(m.open_ts_us / 1_000_000n), status: m.status,
    };
    byId.set(m.id, { ...meta, points: cur?.points ?? [] });
  }
  const add = (id: number, t: number, price: number) => {
    const m = byId.get(id);
    if (!m || t < m.createdAt || t > m.closesAt) return; // outside trading: e.g. the settled open, which is Pyth's price
    m.points = mergePoints(m.points, [[t, price]]);
  };
  for (const [symbol, pts] of Object.entries(history)) {
    const cands = live.filter((m) => m.symbol === symbol);
    for (const p of pts) {
      const t = Number(p.timestamp);
      // the symbol's mark belongs to its newest market trading at that moment
      const owner = cands.filter((m) => createdS(m) <= t && t <= Number(m.close_ts)).sort((x, y) => y.id - x.id)[0];
      if (owner) add(owner.id, t, Number(p.price));
    }
  }
  for (const s of samples) {
    const m = byId.get(s.id);
    if (!m || nowS > m.closesAt) continue;
    const last = m.points[m.points.length - 1];
    if (last && last[1] === Number(s.price)) continue; // unchanged since the last trade: the chart extends it
    add(s.id, nowS, Number(s.price));
  }
  const kept = [...byId.values()]
    .filter((m) => o.keepSinceS === undefined || m.closesAt >= o.keepSinceS)
    .sort((a, b) => a.id - b.id);
  return {
    ...log, version: 1, note: NOTE, decimals: 7, updatedAt: new Date(nowS * 1000).toISOString(),
    deployments: { ...log.deployments, [key]: { contractId, markets: kept } },
  };
}

/**
 * Read the marks and implied_open of a deployment's recent markets and append them to the log file.
 * Live: every non-replay market (there are few). Practice: the last `window` markets, keeping a day of rounds.
 * Read-only on chain; a failed read is skipped (the next run fills it from the ring).
 */
export async function recordForecast(key: "testnet" | "sandbox", wb: WeekendBell, o: { markets?: Market[]; window?: number; file?: string; nowS?: number } = {}) {
  const nowS = o.nowS ?? Math.floor(Date.now() / 1000);
  let markets = o.markets;
  if (!markets) {
    const n = await wb.marketCount();
    markets = [];
    for (let i = Math.max(0, n - (o.window ?? n)); i < n; i++) {
      const m = await wb.getMarket(i).catch(() => undefined);
      if (m) markets.push(m);
    }
  }
  markets = markets.filter((m) => !m.replay);
  const recent = markets.filter((m) => nowS <= Number(m.close_ts) + 6 * 3600); // the ring only holds recent marks
  const history: Record<string, { price: bigint; timestamp: bigint }[]> = {};
  for (const sym of new Set(recent.map((m) => m.symbol))) {
    history[sym] = await wb.prices(sym, 32).catch(() => []);
  }
  const samples: { id: number; price: bigint }[] = [];
  for (const m of recent.filter((x) => x.status === "Open" && nowS < Number(x.close_ts))) {
    const price = await wb.impliedOpen(m.id).catch(() => undefined);
    if (price !== undefined) samples.push({ id: m.id, price });
  }
  const file = o.file ?? FORECAST_FILE;
  const log = mergeForecast(readForecastLog(file), key, wb.id, markets, history, samples, nowS,
    key === "sandbox" ? { keepSinceS: nowS - 86_400 } : {});
  writeForecastLog(log, file);
  const d = log.deployments[key];
  console.log(`  forecast log (${key}): ${d.markets.length} market(s), ${d.markets.reduce((a, m) => a + m.points.length, 0)} point(s) -> ${file}`);
  return log;
}
