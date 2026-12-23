// StellarClient reads against a fake RPC: each simulation answers by contract method name.
// Synthetic values only; nothing touches the network.

import { describe, expect, it } from 'vitest';
import { nativeToScVal, scValToNative, type Transaction, type xdr } from '@stellar/stellar-sdk';
import { StellarClient, isNetworkError } from './contract';
import { ContractError, type Deployments } from './types';

// Public testnet ids from public/deployments.json.
const D: Deployments = {
  network: 'testnet',
  rpcUrl: 'https://rpc.invalid',
  networkPassphrase: 'Test SDF Network ; September 2015',
  contractId: 'CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D',
  token: { contractId: 'CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS', code: 'USDC', issuer: 'GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU' },
  pythVerifier: 'CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52',
  admin: 'GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU',
};
const SMART = 'CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM';

const N = 11;
function rawMarket(id: number, status: string) {
  return {
    id,
    symbol: 'TSLA',
    feed_id: 1,
    funder: D.admin,
    ref_ts_us: 1_766_091_600_000_000n,
    ref_price: 39_328_000n,
    exponent: -5,
    open_ts_us: 1_766_327_400_000_000n,
    close_ts: 1_766_300_000n,
    b: 1_000_000_000n,
    fee_bps: 100,
    edges_bps: [-500, -350, -250, -150, -50, 50, 150, 250, 350, 500],
    prior_bps: Array(N).fill(909),
    shares: Array(N).fill(0n),
    collateral: 5n,
    fees: 0n,
    deposit: 5n,
    status: [status],
    open_price: status === 'Settled' ? 40_138_000n : 0n,
    winning: status === 'Settled' ? 7 : 99,
    replay: false,
    created_at: 1_766_090_000n,
  };
}

type Answer = (args: unknown[]) => unknown;
/** A fake rpc.Server whose simulations answer from `answers[method]`; a thrown string becomes a simulation error. */
function fakeServer(answers: Record<string, Answer>, extra: Record<string, unknown> = {}) {
  return {
    async simulateTransaction(tx: Transaction) {
      // This SDK's XDR objects expose fields as getters.
      const call = (tx.operations[0] as unknown as { func: { value: { functionName: unknown; args: xdr.ScVal[] } } }).func.value;
      const method = String(call.functionName);
      const args = call.args.map((a) => scValToNative(a));
      const f = answers[method];
      if (!f) return { error: `HostError: Error(WasmVm, MissingValue) ${method}`, events: [], _parsed: true };
      try {
        const v = f(args);
        return { result: { retval: nativeToScVal(v), auth: [] }, events: [], _parsed: true, latestLedger: 1 };
      } catch (e) {
        if (typeof e === 'string') return { error: e, events: [], _parsed: true };
        throw e;
      }
    },
    ...extra,
  };
}
function client(answers: Record<string, Answer>, extra: Record<string, unknown> = {}) {
  const c = new StellarClient(D);
  Object.assign(c as unknown as Record<string, unknown>, { server: fakeServer(answers, extra), fallback: null });
  return c;
}

const odds = () => Array(N).fill(909_091n);
const base: Record<string, Answer> = {
  market_count: () => 2,
  get_market: ([id]) => rawMarket(Number(id), Number(id) === 0 ? 'Settled' : 'Open'),
  odds: () => odds(),
  implied_open: () => 3_935_000_000n,
};

describe('StellarClient reads', () => {
  it('lists markets newest first, decoding every field', async () => {
    const c = client(base);
    const snaps = await c.listMarkets();
    expect(snaps.map((s) => s.market.id)).toEqual([1, 0]);
    const m = snaps[1].market;
    expect(m.status).toBe('Settled');
    expect(m.ref_price).toBe(39_328_000n);
    expect(m.edges_bps).toHaveLength(10);
    expect(m.winning).toBe(7);
    expect(m.replay).toBe(false);
    expect(m.created_at).toBe(1_766_090_000n);
    expect(snaps[0].impliedOpen).toBeCloseTo(393.5, 6);
    expect(snaps[0].odds[0]).toBeCloseTo(0.0909091, 6);
    expect((await c.getMarket(1)).market.id).toBe(1);
  });
  it('estimates the implied open locally when the view is missing', async () => {
    const { implied_open: _drop, ...rest } = base;
    void _drop;
    const s = await client(rest).getMarket(1);
    expect(s.impliedOpen).toBeGreaterThan(380);
    expect(s.impliedOpen).toBeLessThan(410);
  });
  it('quotes, positions (both shapes) and markCost', async () => {
    const c = client({
      ...base,
      quote_buy: () => 1_010_000n,
      quote_sell: () => 990_000n,
      position: ([id]) => (Number(id) === 1 ? Array(N).fill(2n) : { shares: Array(N).fill(3n), net_paid: 5n }),
      mark_cost: ([, bps]) => {
        if (Number(bps) > 1000) throw 'HostError: Error(Contract, #13)';
        return { bucket: 6, shares: 10n, cost: 20n, mark_before: 30n, mark_after: 40n };
      },
    });
    expect(await c.quoteBuy(1, Array(N).fill(0n))).toBe(1_010_000n);
    expect(await c.quoteSell(1, Array(N).fill(0n))).toBe(990_000n);
    expect(await c.position(1, D.admin)).toEqual(Array(N).fill(2n));
    expect(await c.position(2, D.admin)).toEqual(Array(N).fill(3n));
    expect(await c.markCost(1, 50)).toEqual({ bucket: 6, shares: 10n, cost: 20n, markBefore: 30n, markAfter: 40n });
    expect(await c.markCost(1, 5000)).toBeNull();
  });
  it('hides markCost for good on a contract without it', async () => {
    const c = client(base);
    expect(await c.markCost(1, 50)).toBeNull();
    expect(await c.markCost(1, 50)).toBeNull();
  });
  it('turns contract errors into readable ContractErrors', async () => {
    const c = client({ ...base, quote_buy: () => { throw 'HostError: Error(Contract, #3)'; } });
    const e = await c.quoteBuy(1, Array(N).fill(0n)).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ContractError);
    expect((e as ContractError).code).toBe(3);
    expect((e as Error).message).toMatch(/slippage/);
  });
  it('reads the SEP-40 view and the guard quote', async () => {
    const c = client({
      ...base,
      decimals: () => 7,
      lastprice: () => ({ price: 3_935_000_000n, timestamp: 1_766_300_000n }),
      quote: () => [['Held'], { price: 3_921_100_000n, timestamp: 1_766_300_000n }],
    });
    expect(await c.oracle('TSLA')).toEqual({ decimals: 7, price: 3_935_000_000n, timestamp: 1_766_300_000n });
    const g = await c.guardQuote('CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT', D.token.contractId);
    expect(g).toEqual({ verdict: 'Held', price: 3_921_100_000n, timestamp: 1_766_300_000n });
  });
  it('an empty SEP-40 answer reads as no price', async () => {
    const c = client({ ...base, decimals: () => 7, lastprice: () => null });
    expect(await c.oracle('VOO')).toEqual({ decimals: 7, price: null, timestamp: null });
  });
  it('balances: smart accounts need no trustline; a missing trustline reads -1', async () => {
    let entries: unknown[] = [];
    const c = client({ ...base, balance: () => 25_000_000n }, { getLedgerEntries: async () => ({ entries, latestLedger: 1 }) });
    expect(await c.balance(SMART)).toBe(25_000_000n);
    expect(await c.hasTrustline(D.token.issuer)).toBe(true);
    expect(await c.balance('GBUCEY7DNA6JPX2DAPU44WB525UOERM2DE4C5FQ4QE3NOMZVYSPFOXJD')).toBe(-1n);
    entries = [{}];
    expect(await c.balance('GBUCEY7DNA6JPX2DAPU44WB525UOERM2DE4C5FQ4QE3NOMZVYSPFOXJD')).toBe(25_000_000n);
  });
  it('void prices: null when the entry is missing or unreadable', async () => {
    expect(await client(base, { getLedgerEntries: async () => ({ entries: [] }) }).voidPrices(1)).toBeNull();
    expect(await client(base, { getLedgerEntries: async () => { throw new Error('down'); } }).voidPrices(1)).toBeNull();
  });
  it('events: trades and the settle hash, empty or null when events cannot be read', async () => {
    const down = client(base, { getLatestLedger: async () => { throw new Error('down'); } });
    expect(await down.recentTrades(1)).toEqual([]);
    expect(await down.settleTxHash(1)).toBeNull();
    const quiet = client(base, { getLatestLedger: async () => ({ sequence: 1000 }), getEvents: async () => ({ events: [], cursor: '' }) });
    expect(await quiet.recentTrades(1)).toEqual([]);
    expect(await quiet.settleTxHash(1)).toBeNull();
  });
});

describe('isNetworkError', () => {
  it('tells an unreachable RPC from a contract refusal', () => {
    expect(isNetworkError(new Error('Network Error'))).toBe(true);
    expect(isNetworkError({ message: 'x', response: { status: 503 } })).toBe(true);
    expect(isNetworkError(new ContractError(3, 'Slippage'))).toBe(false);
    expect(isNetworkError(new Error('Error(Contract, #3)'))).toBe(false);
  });
});
