// The live bots: one spaced trade per market per cadence slot, the perp signal, budget limits; and the demo's
// random bots. Fake chain (WeekendBell methods mocked) and a fake Hyperliquid; no network, no keys.
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { DEFAULT_EDGES_BPS, registerKeypair } from "../src/config.ts";
import { priorBps } from "../src/prior.ts";
import { rng } from "../src/strategy.ts";
import { Market, WeekendBell } from "../src/wb.ts";
import { WEEKEND_BOTS, beliefTrade, botTrades, cadenceTrade, cmdBots, perpMoveBps } from "../src/commands/bots.ts";

const keys = Object.fromEntries(["wb-alice", "wb-bob", "wb-carol"].map((n) => [n, Keypair.random()]));
for (const [n, kp] of Object.entries(keys)) registerKeypair(n, kp);
const who = (kp: Keypair) => Object.keys(keys).find((n) => keys[n] === kp)!;

const NOW = 1_934_000_000; // 2031, a Saturday
const market = (extra: Partial<Market> = {}): Market => {
  const prior = priorBps(0, 150, DEFAULT_EDGES_BPS);
  return {
    id: 0, symbol: "TSLA", feed_id: 1435, funder: "G", ref_ts_us: BigInt(NOW - 86_400) * 1_000_000n, ref_price: 40_000n, exponent: -2,
    open_ts_us: BigInt(NOW + 86_400) * 1_000_000n, close_ts: BigInt(NOW + 3600), b: 3_000_000_000n, fee_bps: 100, edges_bps: DEFAULT_EDGES_BPS,
    prior_bps: prior, shares: prior.map(() => 0n), collateral: 0n, fees: 0n, deposit: 0n, status: "Open", open_price: 0n, winning: 0,
    replay: false, created_at: 0n, last_trade_ts: BigInt(NOW - 3600), ...extra,
  };
};

let m: Market;
let trades: string[];
let quote: bigint;
let buyErr: Error | undefined;
let held: bigint[];
beforeEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  mock.method(console, "log", () => {});
  m = market(); trades = []; quote = 10_000_000n; buyErr = undefined; held = m.prior_bps.map(() => 0n);
  const wb = WeekendBell.prototype;
  mock.method(wb, "getMarket", async () => structuredClone(m));
  mock.method(wb, "marketCount", async () => 1);
  mock.method(wb, "odds", async () => m.prior_bps.map((x) => BigInt(x) * 1000n));
  mock.method(wb, "quoteBuy", async () => quote);
  mock.method(wb, "quoteSell", async () => quote);
  mock.method(wb, "position", async () => held);
  mock.method(wb, "buy", async (kp: Keypair) => { if (buyErr) throw buyErr; trades.push(`buy ${who(kp)}`); return { hash: `h${trades.length}`, value: quote }; });
  mock.method(wb, "sell", async (kp: Keypair) => { trades.push(`sell ${who(kp)}`); return { hash: `h${trades.length}`, value: quote }; });
});
afterEach(() => { process.exitCode = 0; });

const wb = () => new WeekendBell("CFAKE");

test("cadence: at most one trade per market per slot, none after the close or on a settled market", async () => {
  const r = rng(1);
  assert.match((await cadenceTrade(wb(), m, r, { nowS: NOW, cadenceMin: 30 })) ?? "", /^h\d$/);
  assert.equal(trades.length, 1);
  assert.equal(await cadenceTrade(wb(), market({ last_trade_ts: BigInt(NOW - 600) }), r, { nowS: NOW }), undefined);
  assert.equal(await cadenceTrade(wb(), m, r, { nowS: NOW + 3600 }), undefined);
  assert.equal(await cadenceTrade(wb(), market({ status: "Settled" }), r, { nowS: NOW }), undefined);
  assert.equal(trades.length, 1);
});

test("cadence: a failing bot is logged and the next one tries; if all fail there is no trade", async () => {
  buyErr = new Error("contract error #3 Slippage");
  assert.equal(await cadenceTrade(wb(), m, rng(2), { nowS: NOW }), undefined);
  assert.deepEqual(trades, []);
});

test("a bot never pays more than its budget: the trade is halved until it fits, else skipped", async () => {
  const carol = WEEKEND_BOTS.find((s) => s.strategy === "noisy")!;
  quote = 10n ** 12n; // far over any budget
  assert.equal(await beliefTrade(wb(), m, carol, rng(3)), undefined);
  assert.deepEqual(trades, []);
  quote = 1n;
  assert.ok(await beliefTrade(wb(), m, carol, rng(3)));
  assert.deepEqual(trades, ["buy wb-carol"]);
});

test("informed bots follow the perp signal and only trade with an edge after the fee", async () => {
  const alice = WEEKEND_BOTS[0];
  quote = 1n; // nearly free: a strong signal is worth trading
  assert.ok(await beliefTrade(wb(), m, alice, rng(4), 500));
  assert.deepEqual(trades, ["buy wb-alice"]);
  quote = 10_000_000_000n; // too dear for the expected payout (and over budget)
  assert.equal(await beliefTrade(wb(), m, alice, rng(4), 500), undefined);
});

test("perp move: log return of the 24/7 perp from the reference time to now; no perp or no data means no signal", async () => {
  mock.method(globalThis, "fetch", async (_u: string, init: RequestInit) => {
    const { req } = JSON.parse(String(init.body)) as { req: { endTime: number } };
    const ref = req.endTime < NOW * 1000;
    return new Response(JSON.stringify([{ t: req.endTime - 300_000, c: ref ? "100" : "101" }, { t: req.endTime + 1, c: "999" }]), { status: 200 });
  });
  const bps = await perpMoveBps(m, NOW * 1000);
  assert.ok(Math.abs(bps! - 1e4 * Math.log(1.01)) < 1e-6);
  assert.equal(await perpMoveBps(market({ symbol: "ZZZZ" }), NOW * 1000), undefined);
  mock.method(globalThis, "fetch", async () => new Response("down", { status: 502 }));
  assert.equal(await perpMoveBps(m, NOW * 1000), undefined);
});

test("demo bots: each wallet trades every round, and sometimes sells half of a holding", async () => {
  held = held.map((_, i) => (i === 3 ? 40_000_000n : 0n));
  const hashes = await botTrades(wb(), 0, 4, 7);
  assert.equal(hashes.length, 12);
  assert.ok(trades.some((t) => t.startsWith("sell")));
  assert.ok(trades.some((t) => t.startsWith("buy")));
  buyErr = new Error("contract error #2 TradingClosed");
  held = held.map(() => 0n);
  assert.deepEqual(await botTrades(wb(), 0, 1, 7), []); // failures are logged, not thrown
});

test("bots command: random, weekend (with and without a cadence) and closed markets", async () => {
  mock.timers.enable({ apis: ["Date"], now: NOW * 1000 });
  mock.method(globalThis, "fetch", async () => new Response("[]", { status: 200 })); // no perp candles: no signal
  await cmdBots(["--market", "0", "--rounds", "1", "--seed", "5"]);
  assert.equal(trades.length, 3);
  trades = [];
  quote = 1n;
  await cmdBots(["--market", "0", "--strategy", "weekend", "--cadence", "30", "--seed", "5"]);
  assert.equal(trades.length, 1);
  trades = [];
  await cmdBots(["--strategy", "weekend", "--seed", "5"]); // every open market, one round of all three
  assert.ok(trades.length >= 1);
  trades = [];
  m = market({ status: "Settled" });
  await cmdBots(["--market", "0"]);
  assert.deepEqual(trades, []);
});
