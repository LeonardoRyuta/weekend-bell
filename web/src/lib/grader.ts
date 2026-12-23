// The forecast's report card, read from the admin-less wb_grader contract (contracts/wb-grader).
// Pure decoding and wording here (tested in grader.test.ts); the reads are simulations on
// StellarClient (graderScorecard, graderSymbols, graderGrades, graderTxHash). No signing.

import type { Deployments } from './types';
import { REPO_URL } from '../marks/onchain';

export const GRADER_README_URL = `${REPO_URL}/tree/main/contracts/wb-grader`;

/** wb_grader on testnet (contracts/wb-grader/deployment.testnet.json): no admin, bells v2 and v3. */
export const GRADER_ID = 'CDVUMOJGEJT666MASY47NQ37NG5CKND4RCSCLLBO5WNBWMWDTEXUCRTH';

/**
 * Grade transactions known from the testnet log (contracts/wb-grader/README.md), keyed
 * `${bell}:${marketId}`. RPC keeps events about 7 days, so older grades link here or to the contract.
 */
export const KNOWN_GRADE_TXS: Readonly<Record<string, string>> = {
  'CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT:2': '11de9c2b171c1b19a5cac4387e45544d4b3f3038d158777628f3d528a1a63a4f',
  'CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT:3': 'f71eb68eae36ac00634fa6bbdc9f85ee6b1c8eac13653a65a6e856e81c3d5442',
  'CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT:4': '01d74bfce21201f94b4e531cdd7fe6e2b1fc105fd1ed26c446a11e9ec91782ba',
};

type GraderEntry = string | { contractId?: unknown; gradeTxs?: unknown } | undefined;

/** The grader id from the deployments file (grader: "C…" or { contractId }), else the known one. */
export function graderIdOf(d: Deployments | null | undefined): string {
  const g = (d as unknown as Record<string, unknown> | null | undefined)?.grader as GraderEntry;
  if (typeof g === 'string' && g.startsWith('C')) return g;
  const id = typeof g === 'object' && g ? g.contractId : undefined;
  return typeof id === 'string' && id.startsWith('C') ? id : GRADER_ID;
}

/** Known grade transactions: the built-in log plus any the deployments file lists (grader.gradeTxs). */
export function gradeTxsOf(d: Deployments | null | undefined): Record<string, string> {
  const g = (d as unknown as Record<string, unknown> | null | undefined)?.grader as GraderEntry;
  const extra = typeof g === 'object' && g && g.gradeTxs && typeof g.gradeTxs === 'object' ? (g.gradeTxs as Record<string, unknown>) : {};
  const out: Record<string, string> = { ...KNOWN_GRADE_TXS };
  for (const [k, v] of Object.entries(extra)) if (typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v)) out[k] = v.toLowerCase();
  return out;
}

export const gradeKey = (bell: string, marketId: number) => `${bell}:${marketId}`;

export interface GraderRecord {
  graded: number;
  scored: number;
  /** Scored markets where the forecast beat Friday's close. */
  wins: number;
  /** Means over scored markets, bps (0 when nothing is scored). */
  meanForecastErrBps: number;
  meanCloseErrBps: number;
}

export interface GradeRow {
  bell: string;
  marketId: number;
  symbol: string;
  bellVersion: number;
  /** Friday reference time (ms). */
  refMs: number;
  /** Monday open time (ms). */
  openMs: number;
  forecastErrBps: number;
  closeErrBps: number;
  beatClose: boolean;
  traded: boolean;
  scored: boolean;
  /** Grading time (unix s). */
  gradedAt: number;
  /** The grade's transaction, when known. */
  tx: string | null;
}

const n = (x: unknown): number => {
  if (typeof x === 'bigint') return Number(x);
  if (typeof x === 'number') return x;
  if (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x))) return Number(x);
  return NaN;
};

/** A Record as scValToNative returns it. Throws on a shape it does not know. */
export function decodeRecord(raw: unknown): GraderRecord {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') throw new Error('grader: no scorecard');
  const out = {
    graded: n(r.graded),
    scored: n(r.scored),
    wins: n(r.wins),
    meanForecastErrBps: n(r.mean_forecast_err_bps),
    meanCloseErrBps: n(r.mean_close_err_bps),
  };
  if (Object.values(out).some((v) => !Number.isFinite(v))) throw new Error('grader: unexpected scorecard');
  return out;
}

/** A Grade as scValToNative returns it, or null when a field is missing. */
export function decodeGrade(raw: unknown, txs: Record<string, string> = KNOWN_GRADE_TXS): GradeRow | null {
  const g = raw as Record<string, unknown> | null;
  if (!g || typeof g !== 'object') return null;
  const bell = String(g.bell ?? '');
  const marketId = n(g.market_id);
  const row: GradeRow = {
    bell,
    marketId,
    symbol: String(g.symbol ?? ''),
    bellVersion: n(g.bell_version),
    refMs: n(g.ref_ts_us) / 1000,
    openMs: n(g.open_ts_us) / 1000,
    forecastErrBps: n(g.forecast_err_bps),
    closeErrBps: n(g.close_err_bps),
    beatClose: g.beat_close === true,
    traded: g.traded === true,
    scored: g.scored === true,
    gradedAt: n(g.graded_at),
    tx: txs[gradeKey(bell, marketId)] ?? null,
  };
  if (!bell.startsWith('C') || !row.symbol || ![row.marketId, row.refMs, row.openMs, row.forecastErrBps, row.closeErrBps, row.gradedAt].every(Number.isFinite)) return null;
  return row;
}

/** What the card needs from a client: StellarClient has these; the offline demo does not. */
export interface GraderReader {
  graderScorecard(graderId: string): Promise<unknown>;
  graderSymbols(graderId: string): Promise<unknown>;
  graderGrades(graderId: string, symbol: string): Promise<unknown>;
  graderTxHash?(graderId: string, bell: string, marketId: number, gradedAt: number): Promise<string | null>;
}

export const canGrade = (c: unknown): c is GraderReader =>
  !!c && typeof (c as GraderReader).graderScorecard === 'function' && typeof (c as GraderReader).graderGrades === 'function';

export interface GraderReport {
  graderId: string;
  record: GraderRecord;
  /** Newest weekend first, then by symbol. */
  grades: GradeRow[];
}

/** Scorecard and every symbol's grades. Rejects when the scorecard cannot be read. */
export async function loadGrader(reader: GraderReader, graderId: string, txs: Record<string, string> = KNOWN_GRADE_TXS): Promise<GraderReport> {
  const [rawRecord, rawSymbols] = await Promise.all([reader.graderScorecard(graderId), reader.graderSymbols(graderId)]);
  const record = decodeRecord(rawRecord);
  const symbols = Array.isArray(rawSymbols) ? rawSymbols.map(String) : [];
  const lists = await Promise.all(symbols.map((s) => reader.graderGrades(graderId, s).catch(() => [] as unknown[])));
  const grades = lists
    .flatMap((l) => (Array.isArray(l) ? l : []))
    .map((g) => decodeGrade(g, txs))
    .filter((g): g is GradeRow => g !== null)
    .sort((a, b) => b.refMs - a.refMs || a.symbol.localeCompare(b.symbol) || b.marketId - a.marketId);
  return { graderId, record, grades };
}

/** Fills in grade transactions the known list lacks, from the grader's events (rows keep null if not found). */
export async function withGradeTxs(reader: GraderReader, report: GraderReport): Promise<GraderReport> {
  const find = reader.graderTxHash;
  if (!find || report.grades.every((g) => g.tx)) return report;
  const grades = await Promise.all(
    report.grades.map(async (g) => (g.tx ? g : { ...g, tx: await find.call(reader, report.graderId, g.bell, g.marketId, g.gradedAt).catch(() => null) })),
  );
  return { ...report, grades };
}

/** bps to "0.42%". */
export const bpsPct = (bps: number) => `${(Math.abs(bps) / 100).toFixed(2)}%`;

/** The card's one-line summary, in plain lender words. */
export function graderSentence(r: GraderRecord): string {
  if (r.graded === 0) return 'No market graded yet. Anyone can grade a settled market once Monday’s open is in.';
  if (r.scored === 0)
    return `${r.graded} market${r.graded === 1 ? '' : 's'} graded, none scored: ${r.graded === 1 ? 'it' : 'they'} had no trades, so the forecast was only the starting guess.`;
  const quiet = r.graded - r.scored;
  return (
    `The forecast beat Friday’s close in ${r.wins} of ${r.scored} traded market${r.scored === 1 ? '' : 's'}. ` +
    `Average miss ${bpsPct(r.meanForecastErrBps)}, against ${bpsPct(r.meanCloseErrBps)} for Friday’s close.` +
    (quiet ? ` ${quiet} more had no trades and ${quiet === 1 ? 'is' : 'are'} not scored.` : '')
  );
}

/** One grade's result. */
export function gradeVerdict(g: GradeRow): string {
  if (!g.scored) return 'Not scored: no trades';
  return g.beatClose ? 'Forecast closer' : 'Friday’s close closer';
}
