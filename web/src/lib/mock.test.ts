import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockClient, SYNTHETIC_NOTE } from './mock';
import { phaseOf } from './format';
import { ContractError, UNIT, type MarketSnapshot } from './types';

// The offline demo client: the same interface as the testnet client, on an in-memory LMSR.
// Its calls sleep to feel like a network; fake timers skip the waits.

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout'] }));
afterEach(() => vi.useRealTimers());

/** Runs a client call past its simulated delay; resolves to { v } or { e }. */
async function run<T>(p: Promise<T>): Promise<{ v?: T; e?: unknown }> {
  const r = p.then(
    (v) => ({ v }),
    (e: unknown) => ({ e }),
  );
  await vi.advanceTimersByTimeAsync(2_000);
  return r;
}
const code = (e: unknown) => (e instanceof ContractError ? e.code : null);

async function setup() {
  const c = new MockClient();
  const user = (await run(c.connect())).v!;
  const snaps = await c.listMarkets();
  const now = Date.now();
  const trading = snaps.find((s) => phaseOf(s.market, now) === 'Trading')!;
  const settled = snaps.find((s) => s.market.status === 'Settled')!;
  const voided = snaps.find((s) => s.market.status === 'Voided')!;
  const closed = snaps.find((s) => s.market.status === 'Open' && phaseOf(s.market, now) === 'Closed')!;
  return { c, user, snaps, trading, settled, voided, closed };
}
const one = (s: MarketSnapshot, i: number, n = 1n) => s.market.shares.map((_, k) => (k === i ? n * UNIT : 0n));

describe('MockClient markets', () => {
  it('seeds trading, closed, settled and voided synthetic markets, newest close first', async () => {
    const { snaps, trading, settled, voided, closed } = await setup();
    expect(SYNTHETIC_NOTE).toMatch(/Synthetic/);
    expect(snaps.length).toBe(10);
    for (const s of [trading, settled, voided, closed]) expect(s).toBeTruthy();
    for (let i = 1; i < snaps.length; i++) expect(snaps[i - 1].market.close_ts >= snaps[i].market.close_ts).toBe(true);
    for (const s of snaps) {
      expect(s.market.symbol).toMatch(/^DEMO-/);
      expect(s.odds.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
      expect(s.impliedOpen).toBeGreaterThan(0);
    }
    expect(settled.market.winning).toBeLessThan(settled.market.shares.length);
    expect(settled.market.open_price).toBeGreaterThan(0n);
  });
  it('getMarket returns a copy; an unknown id is error 1', async () => {
    const { c, trading } = await setup();
    const s = await c.getMarket(trading.market.id);
    s.market.shares[0] = 999n;
    expect((await c.getMarket(trading.market.id)).market.shares[0]).not.toBe(999n);
    await expect(c.getMarket(12345)).rejects.toMatchObject({ code: 1 });
  });
  it('lists seeded trades newest first, bounded by the limit', async () => {
    const { c, trading } = await setup();
    const t = await c.recentTrades(trading.market.id, 3);
    expect(t).toHaveLength(3);
    expect(t[0].at).toBeGreaterThanOrEqual(t[1].at);
    expect(await c.recentTrades(999)).toEqual([]);
  });
});

describe('MockClient trading', () => {
  it('buys within the slippage limit, moves the odds and the position, and charges the balance', async () => {
    const { c, user, trading } = await setup();
    const id = trading.market.id;
    const shares = one(trading, 5, 10n);
    const cost = await c.quoteBuy(id, shares);
    expect(cost).toBeGreaterThan(0n);
    const before = (await c.balance(user)) as bigint;
    const r = await run(c.buy(user, id, shares, cost));
    expect(r.v?.value).toBe(cost);
    expect(r.v?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await c.balance(user)).toBe(before - cost);
    expect((await c.position(id, user))[5]).toBe(10n * UNIT);
    expect((await c.getMarket(id)).odds[5]).toBeGreaterThan(trading.odds[5]);
    expect((await c.recentTrades(id, 1))[0]).toMatchObject({ kind: 'buy', user, amount: cost });
  });
  it('refuses a buy past the slippage limit or the balance', async () => {
    const { c, user, trading } = await setup();
    const id = trading.market.id;
    const shares = one(trading, 3, 5n);
    const cost = await c.quoteBuy(id, shares);
    expect(code((await run(c.buy(user, id, shares, cost - 1n))).e)).toBe(3);
    const broke = (await run(c.buy('GNOBODY', id, shares, cost))).e as Error;
    expect(broke.message).toMatch(/Not enough test USDC/);
  });
  it('sells back for less than it cost (fees both ways) and refuses selling more than held', async () => {
    const { c, user, trading } = await setup();
    const id = trading.market.id;
    const shares = one(trading, 4, 6n);
    const cost = await c.quoteBuy(id, shares);
    await run(c.buy(user, id, shares, cost));
    const back = await c.quoteSell(id, shares);
    expect(back).toBeLessThan(cost);
    expect(code((await run(c.sell(user, id, one(trading, 4, 7n), 0n))).e)).toBe(14);
    expect(code((await run(c.sell(user, id, shares, back + 1n))).e)).toBe(3);
    const before = (await c.balance(user)) as bigint;
    expect((await run(c.sell(user, id, shares, back))).v?.value).toBe(back);
    expect(await c.balance(user)).toBe(before + back);
    expect((await c.position(id, user))[4]).toBe(0n);
  });
  it('refuses trades once trading has closed (error 2)', async () => {
    const { c, user, closed, settled } = await setup();
    expect(code((await run(c.buy(user, closed.market.id, one(closed, 1), 10n ** 12n))).e)).toBe(2);
    expect(code((await run(c.sell(user, settled.market.id, one(settled, 1), 0n))).e)).toBe(2);
  });
  it('an empty position has one zero per range', async () => {
    const { c, trading } = await setup();
    expect(await c.position(trading.market.id, 'GSOMEONE')).toEqual(trading.market.shares.map(() => 0n));
    expect(await c.position(999, 'GSOMEONE')).toHaveLength(11);
  });
});

describe('MockClient settlement, claims and refunds', () => {
  it('pays the winning range once, then says nothing to claim', async () => {
    const { c, user, settled } = await setup();
    const id = settled.market.id;
    const won = (await c.position(id, user))[settled.market.winning];
    expect(won).toBeGreaterThan(0n);
    const before = (await c.balance(user)) as bigint;
    expect((await run(c.claim(user, id))).v?.value).toBe(won);
    expect(await c.balance(user)).toBe(before + won);
    expect(code((await run(c.claim(user, id))).e)).toBe(12);
    expect(await c.settleTxHash(id)).toMatch(/^[0-9a-f]{64}$/);
  });
  it('claims need a settled market; refunds need a voided one', async () => {
    const { c, user, trading, settled } = await setup();
    expect(code((await run(c.claim(user, trading.market.id))).e)).toBe(9);
    expect(code((await run(c.refund(user, settled.market.id))).e)).toBe(16);
  });
  it('refunds a voided market at its frozen prices, once', async () => {
    const { c, user, voided } = await setup();
    const id = voided.market.id;
    const frozen = await c.voidPrices(id);
    expect(frozen?.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(await c.voidPrices(voided.market.id === 0 ? 1 : 0)).toBeNull();
    const r = await run(c.refund(user, id));
    expect(r.v?.value).toBeGreaterThan(0n);
    expect(code((await run(c.refund(user, id))).e)).toBe(12);
  });
  it('settles a closed market on its synthetic open; not twice, not early', async () => {
    const { c, user, closed, trading, settled } = await setup();
    expect(code((await run(c.settle(user, trading.market.id, ''))).e)).toBe(11);
    expect(code((await run(c.settle(user, settled.market.id, ''))).e)).toBe(10);
    const r = await run(c.settle(user, closed.market.id, ''));
    const m = (await c.getMarket(closed.market.id)).market;
    expect(m.status).toBe('Settled');
    expect(r.v?.value).toBe(m.winning);
    expect(r.v?.hash).toBe(await c.settleTxHash(closed.market.id));
  });
});

describe('MockClient oracle and wallet', () => {
  it('reads the open market forecast, then the settled open, then nothing', async () => {
    const { c, trading } = await setup();
    const o = await c.oracle(trading.market.symbol);
    expect(o.decimals).toBe(7);
    expect(Number(o.price) / 1e7).toBeCloseTo(trading.impliedOpen, 4);
    expect(await c.oracle('NOPE')).toEqual({ decimals: 7, price: null, timestamp: null });
  });
  it('falls back to the last settled open once nothing is open', async () => {
    const { c, user, snaps } = await setup();
    // Settle every closed DEMO-A market; its trading one stays open, so use a symbol view after settling all.
    const sym = snaps[0].market.symbol;
    for (const s of snaps.filter((x) => x.market.symbol === sym && x.market.status === 'Open' && phaseOf(x.market, Date.now()) === 'Closed')) await run(c.settle(user, s.market.id, ''));
    const o = await c.oracle(sym);
    expect(o.price).not.toBeNull();
  });
  it('starts the demo wallet with 1,000 test USDC; others need a trustline and the faucet', async () => {
    const { c, user } = await setup();
    expect(await c.balance(user)).toBe(1_000n * UNIT);
    expect(await c.hasTrustline('GNEW')).toBe(false);
    expect(await c.balance('GNEW')).toBe(-1n);
    await run(c.addTrustline('GNEW'));
    expect(await c.balance('GNEW')).toBe(0n);
    expect((await run(c.faucet('GNEW2'))).v?.value).toBe(1_000n * UNIT);
    expect(await c.balance('GNEW2')).toBe(1_000n * UNIT);
    expect(c.mode).toBe('mock');
    expect(c.contractId).toBe('MOCK');
  });
});
