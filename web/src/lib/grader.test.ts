import { describe, expect, it } from 'vitest';
import {
  GRADER_ID,
  KNOWN_GRADE_TXS,
  bpsPct,
  canGrade,
  decodeGrade,
  decodeRecord,
  gradeTxsOf,
  gradeVerdict,
  graderIdOf,
  graderSentence,
  loadGrader,
  withGradeTxs,
  type GraderReader,
} from './grader';
import type { Deployments } from './types';

const V2 = 'CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT';
const V3 = 'CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D';

/** A Grade as scValToNative returns it (shape read from testnet). */
function rawGrade(o: Partial<Record<string, unknown>> = {}) {
  return {
    beat_close: true,
    bell: V2,
    bell_version: 2,
    close_err_bps: 205n,
    close_ts: 1797807600n,
    forecast: 3933275159n,
    forecast_bps: 1n,
    forecast_err_bps: 204n,
    forecast_ts: 1797633450n,
    gap_bps: 205n,
    graded_at: 1798048658n,
    market_id: 2,
    open_price: 4013750000n,
    open_ts_us: 1797863400000000n,
    ref_price: 3932751100n,
    ref_ts_us: 1797627599800000n,
    scored: false,
    settle_ts_us: 1797863400000000n,
    symbol: 'TSLA',
    traded: false,
    ...o,
  };
}

const rawRecord = (o: Partial<Record<string, unknown>> = {}) => ({
  graded: 3,
  scored: 0,
  wins: 0,
  sum_forecast_err_bps: 0n,
  sum_close_err_bps: 0n,
  mean_forecast_err_bps: 0n,
  mean_close_err_bps: 0n,
  ...o,
});

describe('graderIdOf / gradeTxsOf', () => {
  const d = (grader: unknown) => ({ grader }) as unknown as Deployments;
  it('reads a string or { contractId }, else the known id', () => {
    expect(graderIdOf(d('CXYZ'))).toBe('CXYZ');
    expect(graderIdOf(d({ contractId: 'CABC' }))).toBe('CABC');
    expect(graderIdOf(d({ contractId: 'GABC' }))).toBe(GRADER_ID);
    expect(graderIdOf(null)).toBe(GRADER_ID);
    expect(graderIdOf(d(42))).toBe(GRADER_ID);
  });
  it('merges listed grade txs over the known log, ignoring junk', () => {
    const h = 'A'.repeat(64);
    const t = gradeTxsOf(d({ contractId: 'C1', gradeTxs: { [`${V3}:2`]: h, bad: 'nothex', n: 5 } }));
    expect(t[`${V3}:2`]).toBe(h.toLowerCase());
    expect(t.bad).toBeUndefined();
    expect(t[`${V2}:2`]).toBe(KNOWN_GRADE_TXS[`${V2}:2`]);
    expect(gradeTxsOf(null)).toEqual(KNOWN_GRADE_TXS);
  });
});

describe('decode', () => {
  it('decodes a Record with bigint means', () => {
    expect(decodeRecord(rawRecord({ scored: 2, wins: 1, mean_forecast_err_bps: 41n, mean_close_err_bps: 80n }))).toEqual({
      graded: 3,
      scored: 2,
      wins: 1,
      meanForecastErrBps: 41,
      meanCloseErrBps: 80,
    });
    expect(() => decodeRecord(null)).toThrow();
    expect(() => decodeRecord({ graded: 'x' })).toThrow();
  });
  it('decodes a Grade and attaches a known tx', () => {
    const g = decodeGrade(rawGrade())!;
    expect(g).toMatchObject({ bell: V2, marketId: 2, symbol: 'TSLA', forecastErrBps: 204, closeErrBps: 205, scored: false, traded: false });
    expect(g.refMs).toBe(1797627599800);
    expect(g.tx).toBe(KNOWN_GRADE_TXS[`${V2}:2`]);
    expect(decodeGrade(rawGrade({ bell: V3, market_id: 9 }))!.tx).toBeNull();
  });
  it('drops malformed grades', () => {
    expect(decodeGrade(null)).toBeNull();
    expect(decodeGrade(rawGrade({ symbol: '' }))).toBeNull();
    expect(decodeGrade(rawGrade({ bell: 'G...' }))).toBeNull();
    expect(decodeGrade(rawGrade({ forecast_err_bps: undefined }))).toBeNull();
  });
});

function reader(over: Partial<GraderReader> = {}): GraderReader & { calls: string[] } {
  const calls: string[] = [];
  const grades: Record<string, unknown[]> = {
    TSLA: [rawGrade()],
    QQQ: [rawGrade({ symbol: 'QQQ', market_id: 3 }), rawGrade({ symbol: 'QQQ', bell: V3, market_id: 2, ref_ts_us: 1798232399000000n, traded: true, scored: true })],
  };
  return {
    calls,
    graderScorecard: async (id) => (calls.push(`scorecard:${id}`), rawRecord({ graded: 3, scored: 1, wins: 1 })),
    graderSymbols: async () => ['TSLA', 'QQQ'],
    graderGrades: async (_id, s) => grades[s] ?? [],
    ...over,
  };
}

describe('loadGrader', () => {
  it('reads the scorecard and every symbol, newest weekend first', async () => {
    const r = await loadGrader(reader(), GRADER_ID);
    expect(r.record.scored).toBe(1);
    expect(r.grades.map((g) => `${g.symbol}:${g.bell === V3 ? 'v3' : 'v2'}:${g.marketId}`)).toEqual(['QQQ:v3:2', 'QQQ:v2:3', 'TSLA:v2:2']);
  });
  it('rejects when the scorecard fails, keeps going when one symbol fails', async () => {
    await expect(loadGrader(reader({ graderScorecard: () => Promise.reject(new Error('rpc down')) }), GRADER_ID)).rejects.toThrow('rpc down');
    const r = await loadGrader(reader({ graderGrades: (_i, s) => (s === 'QQQ' ? Promise.reject(new Error('x')) : Promise.resolve([rawGrade()])) }), GRADER_ID);
    expect(r.grades).toHaveLength(1);
  });
  it('fills unknown grade txs from events; leaves known ones; tolerates failures', async () => {
    const asked: number[] = [];
    const rd = reader({
      graderTxHash: async (_id, _bell, m) => {
        asked.push(m);
        return 'f'.repeat(64);
      },
    });
    const filled = await withGradeTxs(rd, await loadGrader(rd, GRADER_ID));
    expect(asked).toEqual([2]); // only the v3 grade is not in the known log
    expect(filled.grades[0].tx).toBe('f'.repeat(64));
    const failing = reader({ graderTxHash: () => Promise.reject(new Error('gone')) });
    const kept = await withGradeTxs(failing, await loadGrader(failing, GRADER_ID));
    expect(kept.grades[0].tx).toBeNull();
    const none = reader();
    const same = await loadGrader(none, GRADER_ID);
    expect(await withGradeTxs(none, same)).toBe(same);
  });
  it('canGrade tells a grader reader from the offline demo', () => {
    expect(canGrade(reader())).toBe(true);
    expect(canGrade({})).toBe(false);
    expect(canGrade(null)).toBe(false);
  });
});

describe('wording', () => {
  const rec = { graded: 3, scored: 0, wins: 0, meanForecastErrBps: 0, meanCloseErrBps: 0 };
  it('says why nothing is scored', () => {
    expect(graderSentence(rec)).toBe('3 markets graded, none scored: they had no trades, so the forecast was only the starting guess.');
    expect(graderSentence({ ...rec, graded: 0 })).toMatch(/No market graded yet/);
  });
  it('gives k of n and both mean misses once scored', () => {
    const s = graderSentence({ graded: 6, scored: 3, wins: 2, meanForecastErrBps: 41, meanCloseErrBps: 120 });
    expect(s).toBe('The forecast beat Friday’s close in 2 of 3 traded markets. Average miss 0.41%, against 1.20% for Friday’s close. 3 more had no trades and are not scored.');
    expect(s).not.toMatch(/odds|payout|\bwin\b/i);
  });
  it('labels each grade; an untraded one is never a win', () => {
    const g = decodeGrade(rawGrade())!; // beat_close true but untraded
    expect(gradeVerdict(g)).toBe('Not scored: no trades');
    expect(gradeVerdict({ ...g, scored: true })).toBe('Forecast closer');
    expect(gradeVerdict({ ...g, scored: true, beatClose: false })).toBe('Friday’s close closer');
    expect(bpsPct(-205)).toBe('2.05%');
  });
});
