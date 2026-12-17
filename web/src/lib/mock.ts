// MOCK mode: the same client interface as the testnet client, backed by an in-memory
// LMSR and the real archived Pyth fixtures. Used with ?mock=1 or before deployment.
// Nothing here touches a network. The UI labels mock mode on every page.

import { FIXTURES, gapHistory, type FixtureMeta } from './fixtures';
import * as L from './lmsr';
import { fromUsdc, toUsdc } from './format';
import {
  ContractError,
  UNIT,
  type Market,
  type MarketSnapshot,
  type OracleView,
  type TxResult,
  type WeekendBellClient,
} from './types';

const MOCK_USER = 'GDMOCKWEEKENDBELLDEMOWALLETXXXXXXXXXXXXXXXXXXXXXXXXXXXXX';
const B_USDC = 100;
const FEE_BPS = 100;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const fakeHash = (r: () => number) =>
  Array.from({ length: 64 }, () => Math.floor(r() * 16).toString(16)).join('');

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

function stdev(xs: number[]): number {
  if (xs.length < 2) return 150;
  const m = xs.reduce((a, x) => a + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

export class MockClient implements WeekendBellClient {
  readonly mode = 'mock' as const;
  readonly contractId = 'MOCK';
  private markets: Market[] = [];
  private positions = new Map<string, bigint[]>(); // `${id}:${user}`
  private paid = new Map<string, bigint>();
  private settleHashes = new Map<number, string>();
  private balances = new Map<string, bigint>();
  private trust = new Set<string>([MOCK_USER]);
  private r = rng(20261218);

  constructor() {
    const now = Date.now();
    const bySymbol = new Map<string, FixtureMeta[]>();
    for (const f of FIXTURES) bySymbol.set(f.symbol, [...(bySymbol.get(f.symbol) ?? []), f]);
    const closeIn: Record<string, number> = { TSLA: 2.2, QQQ: 5.7, VOO: 26.4 };
    let id = 0;
    for (const [symbol, list] of bySymbol) {
      const sigma = Math.min(400, Math.max(60, stdev(gapHistory(symbol))));
      const prior = L.normalPriorBps(sigma, L.DEFAULT_EDGES_BPS);
      const picks = list.slice(-3); // settled, closed, trading
      picks.forEach((f, k) => {
        const phase = k === picks.length - 1 ? 'trading' : k === picks.length - 2 ? 'closed' : 'settled';
        const close =
          phase === 'trading' ? now + (closeIn[symbol] ?? 3) * 3600_000 : now - (phase === 'closed' ? 20 : 300) * 60_000;
        const m = this.blank(id++, f, prior, Math.floor(close / 1000));
        this.markets.push(m);
        this.seedTrades(m, f, phase === 'trading' ? 6 : 10);
        if (phase === 'settled') {
          this.applySettle(m, f.open_price);
          this.positions.set(`${m.id}:${MOCK_USER}`, m.shares.map((_, i) => (i === m.winning ? 12n * UNIT : i === m.winning + 1 ? 5n * UNIT : 0n)));
        }
      });
    }
    this.markets.sort((a, b) => Number(b.close_ts - a.close_ts));
  }

  private blank(id: number, f: FixtureMeta, prior: number[], closeTs: number): Market {
    const b = BigInt(B_USDC) * UNIT;
    const deposit = fromUsdc(L.maxLoss(B_USDC, prior.map((p) => p / 10_000))) + 1n;
    return {
      id,
      symbol: f.symbol,
      feed_id: f.feed_id,
      funder: 'GMOCKFUNDER',
      ref_ts_us: BigInt(f.ref_ts_us),
      ref_price: BigInt(f.ref_price),
      exponent: f.exponent,
      open_ts_us: BigInt(f.open_ts_us),
      close_ts: BigInt(closeTs),
      b,
      fee_bps: FEE_BPS,
      edges_bps: [...L.DEFAULT_EDGES_BPS],
      prior_bps: prior,
      shares: Array(11).fill(0n),
      collateral: deposit,
      fees: 0n,
      deposit,
      status: 'Open',
      open_price: 0n,
      winning: 99,
      replay: true,
    };
  }

  /** A few bot trades around a noisy view of the real gap, so markets are not flat. */
  private seedTrades(m: Market, f: FixtureMeta, n: number) {
    for (let t = 0; t < n; t++) {
      const view = f.gap_bps * (0.3 + this.r() * 0.6) + (this.r() - 0.5) * 220;
      const k = L.bucketForGap(view, m.edges_bps);
      const delta = Array(11).fill(0n);
      delta[k] = fromUsdc(4 + this.r() * 18);
      if (k > 0 && this.r() > 0.5) delta[k - 1] = fromUsdc(3 + this.r() * 6);
      if (k < 10 && this.r() > 0.5) delta[k + 1] = fromUsdc(3 + this.r() * 6);
      const cost = this.grossBuy(m, delta);
      m.shares = m.shares.map((s, i) => s + delta[i]);
      m.collateral += cost;
      m.fees += (cost * BigInt(m.fee_bps)) / 10_000n;
    }
  }

  private priorP = (m: Market) => m.prior_bps.map((p) => p / 10_000);
  private sharesF = (m: Market) => m.shares.map(toUsdc);
  private bF = (m: Market) => toUsdc(m.b);

  private grossBuy(m: Market, delta: bigint[]): bigint {
    const c = L.buyCost(this.bF(m), this.priorP(m), this.sharesF(m), delta.map(toUsdc));
    return BigInt(Math.ceil(c * Number(UNIT)));
  }
  private grossSell(m: Market, delta: bigint[]): bigint {
    const c = L.sellProceeds(this.bF(m), this.priorP(m), this.sharesF(m), delta.map(toUsdc));
    return BigInt(Math.floor(c * Number(UNIT)));
  }

  private snapshot(m: Market): MarketSnapshot {
    const odds = L.prices(this.bF(m), this.priorP(m), this.sharesF(m));
    const ref = Number(m.ref_price) * 10 ** m.exponent;
    return { market: structuredClone(m), odds, impliedOpen: L.impliedOpen(ref, odds, m.edges_bps) };
  }

  private get(id: number): Market {
    const m = this.markets.find((x) => x.id === id);
    if (!m) throw new ContractError(1, 'Market not found.');
    return m;
  }

  private applySettle(m: Market, openPrice: number) {
    const gap = Number(L.gapBps(BigInt(openPrice), m.ref_price));
    m.status = 'Settled';
    m.open_price = BigInt(openPrice);
    m.winning = L.bucketForGap(gap, m.edges_bps);
    this.settleHashes.set(m.id, fakeHash(this.r));
  }

  private tx(value?: bigint): TxResult {
    return { hash: fakeHash(this.r), value };
  }

  async listMarkets() {
    return this.markets.map((m) => this.snapshot(m));
  }
  async getMarket(id: number) {
    return this.snapshot(this.get(id));
  }
  async quoteBuy(id: number, shares: bigint[]) {
    const m = this.get(id);
    const g = this.grossBuy(m, shares);
    return g + (g * BigInt(m.fee_bps) + 9_999n) / 10_000n;
  }
  async quoteSell(id: number, shares: bigint[]) {
    const m = this.get(id);
    const g = this.grossSell(m, shares);
    return g - (g * BigInt(m.fee_bps) + 9_999n) / 10_000n;
  }
  async position(id: number, user: string) {
    return [...(this.positions.get(`${id}:${user}`) ?? Array(11).fill(0n))];
  }

  private requireTrading(m: Market) {
    if (m.status !== 'Open' || Date.now() >= Number(m.close_ts) * 1000) throw new ContractError(2, 'Trading has closed.');
  }

  async buy(user: string, id: number, shares: bigint[], maxCost: bigint) {
    await sleep(650);
    const m = this.get(id);
    this.requireTrading(m);
    const total = await this.quoteBuy(id, shares);
    if (total > maxCost) throw new ContractError(3, 'Slippage.');
    const bal = this.balances.get(user) ?? 0n;
    if (bal < total) throw new Error('Not enough test USDC. Use "Get test USDC" first.');
    const gross = this.grossBuy(m, shares);
    this.balances.set(user, bal - total);
    m.shares = m.shares.map((s, i) => s + shares[i]);
    m.collateral += gross;
    m.fees += total - gross;
    const key = `${id}:${user}`;
    const pos = await this.position(id, user);
    this.positions.set(key, pos.map((p, i) => p + shares[i]));
    this.paid.set(key, (this.paid.get(key) ?? 0n) + gross);
    return this.tx(total);
  }

  async sell(user: string, id: number, shares: bigint[], minReturn: bigint) {
    await sleep(650);
    const m = this.get(id);
    this.requireTrading(m);
    const pos = await this.position(id, user);
    if (shares.some((s, i) => s > pos[i])) throw new ContractError(14, 'Insufficient position.');
    const net = await this.quoteSell(id, shares);
    if (net < minReturn) throw new ContractError(3, 'Slippage.');
    const gross = this.grossSell(m, shares);
    m.shares = m.shares.map((s, i) => s - shares[i]);
    m.collateral -= gross;
    m.fees += gross - net;
    this.positions.set(`${id}:${user}`, pos.map((p, i) => p - shares[i]));
    this.balances.set(user, (this.balances.get(user) ?? 0n) + net);
    return this.tx(net);
  }

  async claim(user: string, id: number) {
    await sleep(500);
    const m = this.get(id);
    if (m.status !== 'Settled') throw new ContractError(9, 'Not settled.');
    const pos = await this.position(id, user);
    const amount = pos[m.winning] ?? 0n;
    if (amount === 0n) throw new ContractError(12, 'Nothing to claim.');
    pos[m.winning] = 0n;
    this.positions.set(`${id}:${user}`, pos);
    this.balances.set(user, (this.balances.get(user) ?? 0n) + amount);
    return this.tx(amount);
  }

  async refund(user: string, id: number) {
    await sleep(500);
    const m = this.get(id);
    if (m.status !== 'Voided') throw new ContractError(16, 'Not voided.');
    const key = `${id}:${user}`;
    const amount = this.paid.get(key) ?? 0n;
    if (amount === 0n) throw new ContractError(12, 'Nothing to refund.');
    this.paid.delete(key);
    this.positions.delete(key);
    this.balances.set(user, (this.balances.get(user) ?? 0n) + amount);
    return this.tx(amount);
  }

  async settle(_user: string, id: number, openPayloadHex: string) {
    await sleep(900);
    const m = this.get(id);
    if (m.status === 'Settled') throw new ContractError(10, 'Already settled.');
    if (Date.now() < Number(m.close_ts) * 1000) throw new ContractError(11, 'Too early.');
    const f = FIXTURES.find((x) => x.symbol === m.symbol && BigInt(x.open_ts_us) === m.open_ts_us);
    if (!f || !openPayloadHex) throw new ContractError(5, 'Wrong timestamp.');
    this.applySettle(m, f.open_price);
    return { hash: this.settleHashes.get(id)!, value: m.winning };
  }

  async oracle(symbol: string): Promise<OracleView> {
    // Same rule as the contract (v2): the newest live (non-replay) market for the symbol, while still Open.
    const newest = this.markets.filter((m) => m.symbol === symbol && !m.replay).sort((a, b) => b.id - a.id)[0];
    if (!newest || newest.status !== 'Open') return { decimals: 7, price: null, timestamp: null };
    const s = this.snapshot(newest);
    return { decimals: 7, price: BigInt(Math.round(s.impliedOpen * 1e7)), timestamp: BigInt(Math.floor(Date.now() / 1000)) };
  }

  async settleTxHash(id: number) {
    return this.settleHashes.get(id) ?? null;
  }

  async connect() {
    await sleep(250);
    return MOCK_USER;
  }
  async balance(user: string) {
    return this.trust.has(user) ? (this.balances.get(user) ?? 0n) : -1n;
  }
  async hasTrustline(user: string) {
    return this.trust.has(user);
  }
  async addTrustline(user: string) {
    await sleep(400);
    this.trust.add(user);
    return this.tx();
  }
  async faucet(user: string) {
    await sleep(400);
    this.trust.add(user);
    this.balances.set(user, (this.balances.get(user) ?? 0n) + 1_000n * UNIT);
    return this.tx(1_000n * UNIT);
  }
}
