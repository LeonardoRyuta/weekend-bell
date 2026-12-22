import { describe, expect, it } from 'vitest';
import { cliLine, markInfo } from './markInfo';
import * as L from './lmsr';
import { EDGES_12_BPS } from './mock';
import type { Market, MarketSnapshot } from './types';

const U = 10_000_000n;
function snap(over: Partial<Market> = {}): MarketSnapshot {
  const prior = L.normalPriorBps(150, EDGES_12_BPS);
  const market = {
    id: 3, symbol: 'TSLA', feed_id: 1, funder: 'G', ref_ts_us: 0n, ref_price: 10000n, exponent: -2, open_ts_us: 2_000_000_000n, close_ts: 1000n,
    b: 100n * U, fee_bps: 100, edges_bps: EDGES_12_BPS, prior_bps: prior, shares: prior.map(() => 0n), collateral: 0n, fees: 0n,
    deposit: 0n, status: 'Open', open_price: 0n, winning: 0, ...over,
  } as Market;
  const odds = L.prices(100, prior.map((p) => p / 10_000), prior.map(() => 0));
  return { market, odds, impliedOpen: L.impliedOpen(100, odds, EDGES_12_BPS) };
}

describe('markInfo', () => {
  it('describes a trading market as a forecast with a likely range and a local cost estimate', () => {
    const i = markInfo('TSLA', snap(), { decimals: 7, price: 1_000_100_000n, timestamp: 1700n });
    expect(i.kind).toBe('forecast');
    expect(i.price).toBeCloseTo(100, 0);
    expect(i.ts).toBe(1700);
    expect(i.ref).toBe(100);
    expect(i.p10!).toBeLessThan(100);
    expect(i.p90!).toBeGreaterThan(100);
    expect(i.costSource).toBe('estimate');
    expect(i.costUp!).toBeGreaterThan(0);
    expect(i.costDown!).toBeGreaterThan(0);
    expect(i.closeAt).toBe(1_000_000);
    expect(i.openAt).toBe(2_000_000);
  });

  it('prefers the contract’s mark_cost', () => {
    const i = markInfo('TSLA', snap(), null, { up: 156_000_000n, down: null });
    expect(i.costSource).toBe('contract');
    expect(i.costUp).toBeCloseTo(15.6, 6);
    expect(i.costDown).toBeNull();
  });

  it('reports the verified open once settled, and nothing for a voided or missing market', () => {
    const s = markInfo('TSLA', snap({ status: 'Settled', open_price: 10150n }));
    expect(s).toMatchObject({ kind: 'verified-open', price: 101.5, open: 101.5, p10: null, costUp: null });
    expect(markInfo('TSLA', snap({ status: 'Voided' })).kind).toBe('none');
    expect(markInfo('QQQ', null).kind).toBe('none');
    expect(markInfo('QQQ', null, { decimals: 7, price: 5_000_000_000n, timestamp: 9n }).price).toBe(500);
  });

  it('builds the CLI line', () => {
    expect(cliLine('CABC', 'TSLA')).toBe(`stellar contract invoke --network testnet --source-account GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU --send=no --id CABC -- lastprice --asset '{"Other":"TSLA"}'`);
  });
});
