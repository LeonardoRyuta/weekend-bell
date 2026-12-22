// Practice price ranges (bucket edges) per symbol and per session, fitted to Hyperliquid's real moves.
//
// Method (docs/PRACTICE.md §Ranges): take ~100 days of 30-minute candles, compute close-to-close moves in
// bps, scale them by sqrt(2100 / 1800) to the round's ref → result horizon (35 min), split them by the
// session of the half-hour they cover, and place the five edges on each side of 0 at the 1/6 … 5/6
// quantiles of |move|. Each of the 12 ranges then won about 1 round in 12 over the sample, so rounds don't
// all land in the middle. Edges are rounded to readable bps. The prior is each range's historical win
// rate (mirrored, so up and down are treated alike), floored at 1%.
//
// Only these derived parameters are committed (edges.json); raw Hyperliquid prices are not.
import { readFileSync } from "node:fs";
import { SESSIONS, type Session, sessionOf } from "./sessions.ts";

export const FIT_QUANTILES = [1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6];
export const CANDLE_S = 1800;
/** A round's reference is taken 35 minutes before its result (30 min of trading + 5 min to the result). */
export const HORIZON_S = 2100;
export const PRIOR_FLOOR = 0.01;

export interface SessionFit { n: number; sdBps: number; edgesBps: number[]; priorBps: number[]; hitsPct: number[] }
export interface EdgesFile {
  method: string;
  source: string;
  fittedAt: string;
  sample: { from: string; to: string; candles: string };
  horizonSecs: number;
  symbols: Record<string, Record<Session, SessionFit>>;
}

/** Readable bps: integers below 30, then steps of 5 below 100, then 10. */
export function niceBps(x: number): number {
  if (x < 30) return Math.max(1, Math.round(x));
  if (x < 100) return Math.round(x / 5) * 5;
  return Math.round(x / 10) * 10;
}

export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Symmetric edges around 0 at the |move| quantiles: [-e5 … -e1, 0, e1 … e5], strictly increasing. */
export function symmetricEdges(movesBps: number[], qs = FIT_QUANTILES): number[] {
  const abs = movesBps.map(Math.abs).sort((a, b) => a - b);
  const pos: number[] = [];
  for (const q of qs) {
    const e = niceBps(quantile(abs, q));
    pos.push(Math.max(e, (pos.at(-1) ?? 0) + 1));
  }
  return [...pos.map((e) => -e).reverse(), 0, ...pos];
}

/** The contract's bucket: the number of edges <= floor(gap). */
export const bucketOf = (edges: number[], gapBps: number) => edges.filter((e) => Math.floor(gapBps) >= e).length;

/** Historical win rate of each range, mirrored (bucket i and n−1−i averaged), as integer bps summing to 10000. */
export function empiricalPrior(movesBps: number[], edges: number[], floor = PRIOR_FLOOR): { bps: number[]; hits: number[] } {
  const n = edges.length + 1;
  const hits = new Array(n).fill(0);
  for (const g of movesBps) hits[bucketOf(edges, g)]++;
  const tot = Math.max(1, movesBps.length);
  let q = hits.map((h, i) => Math.max((h + hits[n - 1 - i]) / (2 * tot), floor));
  for (let k = 0; k < 5; k++) { const s = q.reduce((a, b) => a + b, 0); q = q.map((x) => Math.max(x / s, floor)); }
  const s = q.reduce((a, b) => a + b, 0);
  const bps = q.map((x) => Math.max(1, Math.round((x / s) * 10000)));
  bps[bps.indexOf(Math.max(...bps))] += 10000 - bps.reduce((a, b) => a + b, 0);
  return { bps, hits: hits.map((h) => Math.round((1000 * h) / tot) / 10) };
}

/** Close-to-close moves (bps, scaled to the round horizon) of consecutive candles, tagged by session. */
export function sessionMoves(candles: { t: number; c: string }[], horizonS = HORIZON_S): Record<Session, number[]> {
  const out: Record<Session, number[]> = { regular: [], closed: [], weekend: [] };
  const scale = Math.sqrt(horizonS / CANDLE_S);
  for (let k = 1; k < candles.length; k++) {
    const a = candles[k - 1], b = candles[k];
    if (b.t - a.t !== CANDLE_S * 1000) continue;
    const startS = b.t / 1000; // a's close is the price at b's open time
    out[sessionOf(startS, startS + CANDLE_S)].push(1e4 * (Number(b.c) / Number(a.c) - 1) * scale);
  }
  return out;
}

export function fitSession(moves: number[]): SessionFit {
  const edgesBps = symmetricEdges(moves);
  const { bps, hits } = empiricalPrior(moves, edgesBps);
  const mu = moves.reduce((a, b) => a + b, 0) / Math.max(1, moves.length);
  const sd = Math.sqrt(moves.reduce((a, g) => a + (g - mu) ** 2, 0) / Math.max(1, moves.length - 1));
  return { n: moves.length, sdBps: Math.round(sd * 10) / 10, edgesBps, priorBps: bps, hitsPct: hits };
}

const EDGES_URL = new URL("./edges.json", import.meta.url);
let cached: EdgesFile | undefined;
export function loadEdges(): EdgesFile {
  cached ??= JSON.parse(readFileSync(EDGES_URL, "utf8")) as EdgesFile;
  return cached;
}

/** Edges and prior for a round of `symbol` covering [startS, endS). */
export function rangesFor(symbol: string, startS: number, endS: number, file = loadEdges()) {
  const session = sessionOf(startS, endS);
  const fit = file.symbols[symbol]?.[session];
  if (!fit) throw new Error(`no fitted ranges for ${symbol}/${session}`);
  return { session, edgesBps: fit.edgesBps, priorBps: fit.priorBps };
}

export { SESSIONS };
