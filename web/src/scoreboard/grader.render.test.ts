// The "Graded on chain" card rendered to HTML in Node from reads mocked at the client boundary.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { clearWindow, fakeWindow, ssr, textOf } from '../../testing/ssr';
import { MockClient } from '../lib/mock';
import { GRADER_ID, KNOWN_GRADE_TXS, loadGrader, type GraderReader } from '../lib/grader';
import { GraderCardView } from './GraderCard';

const V2 = 'CB63FPWJMWA27CRFL6463L7GLXI6ABTI5LN444VS4RHDU3QOHO35CAGT';
const V3 = 'CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D';
const grade = (symbol: string, bell: string, market_id: number, o: Record<string, unknown> = {}) => ({
  bell, market_id, symbol, bell_version: bell === V2 ? 2 : 3,
  ref_ts_us: 1797627599800000n, open_ts_us: 1797863400000000n, close_ts: 1797807600n, settle_ts_us: 1797863400000000n,
  ref_price: 3932751100n, forecast: 3933275159n, forecast_ts: 1797633450n, open_price: 4013750000n,
  forecast_bps: 1n, gap_bps: 205n, forecast_err_bps: 204n, close_err_bps: 205n,
  beat_close: true, traded: false, scored: false, graded_at: 1798048658n, ...o,
});
const W2 = 1798135200000000n; // Thu 24 Dec 2026 early close, 13:00 New York (µs)

function mocked(scored: boolean): GraderReader {
  const w1 = [grade('TSLA', V2, 2), grade('QQQ', V2, 3), grade('VOO', V2, 4)];
  const w2 = scored
    ? [
        grade('TSLA', V3, 2, { ref_ts_us: W2, traded: true, scored: true, forecast_err_bps: 41n, close_err_bps: 120n, beat_close: true }),
        grade('QQQ', V3, 3, { ref_ts_us: W2, traded: true, scored: true, forecast_err_bps: 30n, close_err_bps: 12n, beat_close: false }),
      ]
    : [];
  const all = [...w1, ...w2];
  return {
    graderScorecard: async () =>
      scored
        ? { graded: 5, scored: 2, wins: 1, sum_forecast_err_bps: 71n, sum_close_err_bps: 132n, mean_forecast_err_bps: 35n, mean_close_err_bps: 66n }
        : { graded: 3, scored: 0, wins: 0, sum_forecast_err_bps: 0n, sum_close_err_bps: 0n, mean_forecast_err_bps: 0n, mean_close_err_bps: 0n },
    graderSymbols: async () => ['TSLA', 'QQQ', 'VOO'],
    graderGrades: async (_id, s) => all.filter((g) => g.symbol === s),
  };
}

let client: MockClient;
beforeAll(() => {
  fakeWindow('#/leaderboard');
  client = new MockClient();
});
afterAll(clearWindow);

const html = (el: Parameters<typeof ssr>[0]) => ssr(el, client);

describe('GraderCardView', () => {
  it('weekend 1 as on testnet: 3 graded, 0 scored, each "Not scored: no trades" linking its grade tx', async () => {
    const report = await loadGrader(mocked(false), GRADER_ID);
    const out = html(h(GraderCardView, { load: { state: 'ok', report }, graderId: GRADER_ID }));
    const t = textOf(out);
    expect(t).toContain('Graded on chain');
    expect(t).toMatch(/Graded\s*3/);
    expect(t).toMatch(/Scored\s*0/);
    expect(t).toContain('3 markets graded, none scored');
    expect(t.match(/Not scored: no trades/g)).toHaveLength(3);
    expect(t).toContain('Weekend of 18 Dec 2026');
    for (const k of ['2', '3', '4']) expect(out).toContain(`https://stellar.expert/explorer/testnet/tx/${KNOWN_GRADE_TXS[`${V2}:${k}`]}`);
    expect(out).toContain(`https://stellar.expert/explorer/testnet/contract/${GRADER_ID}`);
    expect(t).not.toMatch(/house bot/); // no trades to attribute
    expect(t).not.toMatch(/odds|payout/i);
  });

  it('scored weekend: k of n, mean misses, per-row verdicts, house bots named, contract link when the tx is unknown', async () => {
    const report = await loadGrader(mocked(true), GRADER_ID);
    const out = html(h(GraderCardView, { load: { state: 'ok', report }, graderId: GRADER_ID }));
    const t = textOf(out);
    expect(t).toMatch(/Beat Friday’s close\s*1 of 2/);
    expect(t).toContain('0.35% vs 0.66%');
    expect(t).toContain('The forecast beat Friday’s close in 1 of 2 traded markets.');
    expect(t).toContain('Forecast closer (0.41% vs 1.20%)');
    expect(t).toContain('Friday’s close closer (0.30% vs 0.12%)');
    expect(t).toContain('house bots alice, bob and carol');
    expect(t.indexOf('Weekend of 24 Dec 2026')).toBeLessThan(t.indexOf('Weekend of 18 Dec 2026'));
    expect(out).toContain('aria-label="Grader contract"');
  });

  it('falls back when the RPC fails, and shows a placeholder while loading', () => {
    const err = textOf(html(h(GraderCardView, { load: { state: 'error' }, graderId: GRADER_ID })));
    expect(err).toContain('Couldn’t read the grader right now');
    expect(err).toContain('npm run grade -- --read');
    const loading = html(h(GraderCardView, { load: { state: 'loading' }, graderId: GRADER_ID }));
    expect(loading).toContain('aria-busy="true"');
    expect(textOf(loading)).toContain('Graded on chain');
  });
});
