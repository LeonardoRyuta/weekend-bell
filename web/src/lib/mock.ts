// MOCK mode: the same client interface as the testnet client, backed by an in-memory LMSR
// and SYNTHETIC markets (made-up symbols and round prices). It uses no Pyth data at all.
// Used with ?mock=1 or before deployment. Nothing here touches a network; the UI labels it.

import * as L from './lmsr';
import { fromUsdc, toUsdc } from './format';
import { weekendWindow } from './nytime';
import {
  ContractError,
  UNIT,
  type Market,
  type MarketSnapshot,
  type OracleView,
  type TradeEvent,
  type TxResult,
  type WeekendBellClient,
} from './types';

const MOCK_USER = 'GDMOCKWEEKENDBELLDEMOWALLETXXXXXXXXXXXXXXXXXXXXXXXXXXXXX';
/** Made-up traders for the seeded activity. */
const MOCK_TRADERS = ['GBMOCKTRADERONEXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', 'GCMOCKTRADERTWOXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', 'GAMOCKTRADERTHREEXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'];
const B_USDC = 100;
const FEE_BPS = 100;
const EXP = -2; // synthetic prices in cents

/** Synthetic instruments: invented names, round reference prices, typical gap sizes. */
/** 12 buckets with an edge at 0 bps, so "Higher" / "Lower than Friday" are exact ranges. */
export const EDGES_12_BPS = [-600, -400, -250, -150, -50, 0, 50, 150, 250, 400, 600];

const SYNTH = [
  { symbol: 'DEMO-A', price: 250, sigma: 230, edges: L.DEFAULT_EDGES_BPS },
  { symbol: 'DEMO-B', price: 600, sigma: 110, edges: EDGES_12_BPS },
  { symbol: 'DEMO-C', price: 40, sigma: 320, edges: L.DEFAULT_EDGES_BPS },
];

export const SYNTHETIC_NOTE = 'Synthetic data: invented instruments and prices, not market data.';

interface SynthWeekend {
  symbol: string;
  refTsUs: bigint;
  openTsUs: bigint;
  refPrice: bigint; // cents
  openPrice: bigint; // cents
  gapBps: number;
}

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

export class MockClient implements WeekendBellClient {
  readonly mode = 'mock' as const;
  readonly contractId = 'MOCK';
  private markets: Market[] = [];
  private positions = new Map<string, bigint[]>(); // `${id}:${user}`
  private settleHashes = new Map<number, string>();
  private frozen = new Map<number, number[]>();
  private opens = new Map<number, bigint>(); // synthetic open price, revealed at settlement
  private balances = new Map<string, bigint>();
  private trades = new Map<number, TradeEvent[]>(); // newest first
  private trust = new Set<string>([MOCK_USER]);
  private r = rng(20261218);

  constructor() {
    const now = Date.now();
    const week = 7 * 86400_000;
    // Weekends: [3] voided, [2] settled, [1] waiting for settlement, [0] trading now.
    const w0 = weekendWindow(new Date(now));
    // An instant one hour into each earlier weekend, so weekendWindow returns that weekend.
    const past = [1, 2, 3, 4].map((k) => weekendWindow(new Date(w0.fridayClose.getTime() - k * week + 3600_000)));
    // Trading markets ask about the coming (or current) weekend's Monday open, so dates read
    // coherently: the Monday is in the future and trading closes before it. Earlier weekends
    // hold the waiting, settled and voided markets. None are replays.
    const windows = [w0, ...past];
    let id = 0;
    SYNTH.forEach((inst, n) => {
      const prior = L.normalPriorBps(inst.sigma, inst.edges);
      const phases = ['trading', 'closed', 'settled', ...(n === 0 ? ['voided'] : [])] as const;
      phases.forEach((phase, k) => {
        const w = windows[k];
        const gap = this.normalish() * inst.sigma;
        const refPrice = BigInt(Math.round(inst.price * (1 + (this.r() - 0.5) * 0.04) * 100));
        const wk: SynthWeekend = {
          symbol: inst.symbol,
          refTsUs: BigInt(w.fridayClose.getTime()) * 1000n - 200_000n,
          openTsUs: BigInt(w.mondayBell.getTime()) * 1000n,
          refPrice,
          openPrice: BigInt(Math.round(Number(refPrice) * (1 + gap / 10_000))),
          gapBps: gap,
        };
        const close =
          phase === 'trading'
            ? Math.min(now + (2.2 + n * 3.5) * 3600_000, Math.max(w.sundayCutoff.getTime(), now + 600_000))
            : w.sundayCutoff.getTime();
        const m = this.blank(id++, wk, prior, Math.floor(close / 1000), false, inst.edges);
        this.markets.push(m);
        this.opens.set(m.id, wk.openPrice);
        this.seedTrades(m, wk, phase === 'trading' ? 6 : 10);
        if (phase === 'settled') {
          const win = L.bucketForGap(Number(L.gapBps(wk.openPrice, m.ref_price)), m.edges_bps);
          const pos = m.shares.map((_, i) => (i === win ? 12n * UNIT : i === win + 1 ? 5n * UNIT : 0n));
          this.record(m, MOCK_USER, 'buy', pos, this.withFee(m, this.grossBuy(m, pos)), Number(m.close_ts) * 1000 - 5 * 3600_000);
          this.applySettle(m, wk.openPrice);
          // One demo market shows the late-open path (settle_late: the 09:35 message, after a provably stale 09:30).
          if (n === 2) m.settle_ts_us = m.open_ts_us + 300_000_000n;
          this.positions.set(`${m.id}:${MOCK_USER}`, pos);
        }
        if (phase === 'voided') {
          const pos = m.shares.map((_, i) => (i === 6 ? 8n * UNIT : i === 7 ? 4n * UNIT : 0n));
          this.record(m, MOCK_USER, 'buy', pos, this.withFee(m, this.grossBuy(m, pos)), Number(m.close_ts) * 1000 - 5 * 3600_000);
          m.status = 'Voided';
          this.frozen.set(m.id, this.snapshot(m).odds);
          m.shares = m.shares.map((x, i) => x + pos[i]);
          this.positions.set(`${m.id}:${MOCK_USER}`, pos);
        }
      });
    });
    this.markets.sort((a, b) => Number(b.close_ts - a.close_ts));
  }

  /** Roughly standard normal (sum of uniforms). */
  private normalish() {
    let x = 0;
    for (let i = 0; i < 6; i++) x += this.r();
    return (x - 3) / Math.sqrt(0.5);
  }

  private blank(id: number, w: SynthWeekend, prior: number[], closeTs: number, replay: boolean, edges: number[] = L.DEFAULT_EDGES_BPS): Market {
    const b = BigInt(B_USDC) * UNIT;
    const deposit = fromUsdc(L.maxLoss(B_USDC, prior.map((p) => p / 10_000))) + 1n;
    return {
      id,
      symbol: w.symbol,
      feed_id: 0,
      funder: 'GMOCKFUNDER',
      ref_ts_us: w.refTsUs,
      ref_price: w.refPrice,
      exponent: EXP,
      open_ts_us: w.openTsUs,
      close_ts: BigInt(closeTs),
      b,
      fee_bps: FEE_BPS,
      edges_bps: [...edges],
      prior_bps: prior,
      shares: Array(edges.length + 1).fill(0n),
      collateral: deposit,
      fees: 0n,
      deposit,
      status: 'Open',
      open_price: 0n,
      winning: 99,
      replay,
      min_publishers: 3,
      created_at: BigInt(Math.floor(Date.now() / 1000) - 3600),
      last_trade_ts: BigInt(Math.floor(Date.now() / 1000) - 600),
    };
  }

  /** A few bot trades around a noisy view of the (synthetic) gap, so markets are not flat. */
  private seedTrades(m: Market, w: SynthWeekend, n: number) {
    for (let t = 0; t < n; t++) {
      const view = w.gapBps * (0.3 + this.r() * 0.6) + (this.r() - 0.5) * 220;
      const k = L.bucketForGap(view, m.edges_bps);
      const delta = Array(m.edges_bps.length + 1).fill(0n);
      delta[k] = fromUsdc(4 + this.r() * 18);
      if (k > 0 && this.r() > 0.5) delta[k - 1] = fromUsdc(3 + this.r() * 6);
      if (k < 10 && this.r() > 0.5) delta[k + 1] = fromUsdc(3 + this.r() * 6);
      const cost = this.grossBuy(m, delta);
      this.record(m, MOCK_TRADERS[t % MOCK_TRADERS.length], 'buy', delta, this.withFee(m, cost), Number(m.close_ts) * 1000 - (n - t) * 40 * 60_000 - 6 * 3600_000);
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

  private applySettle(m: Market, openPrice: bigint) {
    const gap = Number(L.gapBps(openPrice, m.ref_price));
    m.status = 'Settled';
    m.open_price = openPrice;
    m.winning = L.bucketForGap(gap, m.edges_bps);
    m.settle_ts_us = m.open_ts_us;
    this.settleHashes.set(m.id, fakeHash(this.r));
  }

  private tx(value?: bigint): TxResult {
    return { hash: fakeHash(this.r), value };
  }

  private withFee(m: Market, gross: bigint): bigint {
    return gross + (gross * BigInt(m.fee_bps) + 9_999n) / 10_000n;
  }

  /** Keeps a trade for the activity list and for "Paid" in the portfolio (newest first). */
  private record(m: Market, user: string, kind: 'buy' | 'sell', shares: bigint[], amount: bigint, at = Date.now(), hash = fakeHash(this.r)) {
    const list = this.trades.get(m.id) ?? [];
    list.push({ kind, user, shares: [...shares], amount, at: Math.min(at, Date.now()), txHash: hash });
    list.sort((a, b) => b.at - a.at);
    this.trades.set(m.id, list);
  }

  async recentTrades(id: number, limit = 12): Promise<TradeEvent[]> {
    return (this.trades.get(id) ?? []).slice(0, limit).map((t) => ({ ...t, shares: [...t.shares] }));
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
    return [...(this.positions.get(`${id}:${user}`) ?? Array((this.markets.find((m) => m.id === id)?.edges_bps.length ?? 10) + 1).fill(0n))];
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
    const r = this.tx(total);
    this.record(m, user, 'buy', shares, total, Date.now(), r.hash);
    return r;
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
    const r = this.tx(net);
    this.record(m, user, 'sell', shares, net, Date.now(), r.hash);
    return r;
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
    const pos = await this.position(id, user);
    const p = this.frozen.get(id) ?? [];
    const amount = BigInt(Math.floor(pos.reduce((a, s, i) => a + Number(s) * (p[i] ?? 0), 0)));
    if (amount === 0n) throw new ContractError(12, 'Nothing to refund.');
    this.positions.delete(key);
    m.shares = m.shares.map((s, i) => s - pos[i]);
    this.balances.set(user, (this.balances.get(user) ?? 0n) + amount);
    return this.tx(amount);
  }

  async settle(_user: string, id: number, _openPayloadHex: string) {
    await sleep(900);
    const m = this.get(id);
    if (m.status === 'Settled') throw new ContractError(10, 'Already settled.');
    if (Date.now() < Number(m.close_ts) * 1000) throw new ContractError(11, 'Too early.');
    // Simulated: the synthetic open was drawn when the market was created.
    this.applySettle(m, this.opens.get(id)!);
    return { hash: this.settleHashes.get(id)!, value: m.winning };
  }

  async voidPrices(id: number) {
    return this.frozen.get(id) ?? null;
  }

  async oracle(symbol: string): Promise<OracleView> {
    // Same rule as the contract (v3): the newest live market's implied open while it is Open; after it
    // settles, the last settled open (stamped with the settling time). None before any live market.
    const live = this.markets.filter((m) => m.symbol === symbol && !m.replay);
    const open = live.filter((m) => m.status === 'Open').sort((a, b) => Number(b.open_ts_us - a.open_ts_us))[0];
    if (open) {
      const s = this.snapshot(open);
      return { decimals: 7, price: BigInt(Math.round(s.impliedOpen * 1e7)), timestamp: open.last_trade_ts ?? BigInt(Math.floor(Date.now() / 1000)) };
    }
    const done = live.filter((m) => m.status === 'Settled').sort((a, b) => Number(b.open_ts_us - a.open_ts_us))[0];
    if (!done) return { decimals: 7, price: null, timestamp: null };
    const usd = Number(done.open_price) * 10 ** done.exponent;
    return { decimals: 7, price: BigInt(Math.round(usd * 1e7)), timestamp: (done.settle_ts_us ?? done.open_ts_us) / 1_000_000n };
  }

  async settleTxHash(id: number) {
    return this.settleHashes.get(id) ?? null;
  }

  async connect() {
    await sleep(250);
    // The demo wallet starts with 1,000 test dollars so the buy flow works straight away.
    if (!this.balances.get(MOCK_USER)) this.balances.set(MOCK_USER, 1_000n * UNIT);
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
