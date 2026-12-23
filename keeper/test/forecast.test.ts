// Forecast log: marks from the contract ring, implied_open samples, the settled open left out, carry-forward. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_POINTS, emptyLog, mergeForecast, mergePoints, unionLogs } from "../src/forecast.ts";
import { Market } from "../src/wb.ts";

const S = (iso: string) => Date.parse(iso) / 1000;
function mk(id: number, symbol: string, created: string, close: string, open: string, status = "Open", replay = false): Market {
  return {
    id, symbol, feed_id: 1, funder: "G", ref_ts_us: BigInt(S(created)) * 1_000_000n, ref_price: 1n, exponent: -2,
    open_ts_us: BigInt(S(open)) * 1_000_000n, close_ts: BigInt(S(close)), b: 3_000_000_000n, fee_bps: 100,
    edges_bps: [0], prior_bps: [5000, 5000], shares: [0n, 0n], collateral: 0n, fees: 0n, deposit: 0n,
    status, open_price: 0n, winning: 0, replay, created_at: BigInt(S(created)), last_trade_ts: 0n,
  };
}
const tsla = mk(5, "TSLA", "2026-12-24T18:00:10Z", "2026-12-27T23:00:00Z", "2026-12-28T14:30:00Z");
const pt = (iso: string, price: number) => ({ price: BigInt(price), timestamp: BigInt(S(iso)) });

test("ring marks inside the trading window are kept; the settled open (after the close) is not", () => {
  const ring = [pt("2026-12-28T14:30:00Z", 4_000_000_000), pt("2026-12-26T10:00:00Z", 3_930_000_000), pt("2026-12-24T18:00:10Z", 3_920_000_000)];
  const log = mergeForecast(emptyLog(), "testnet", "C1", [{ ...tsla, status: "Settled" }], { TSLA: ring }, [], S("2026-12-28T15:00:00Z"));
  const m = log.deployments.testnet.markets[0];
  assert.deepEqual(m.points, [[S("2026-12-24T18:00:10Z"), 3_920_000_000], [S("2026-12-26T10:00:00Z"), 3_930_000_000]]);
  assert.equal(m.status, "Settled");
  assert.equal(m.resultAt, S("2026-12-28T14:30:00Z"));
  assert.match(log.note, /no Pyth prices/);
});

test("history grows across runs beyond the 32-point ring; replays and other contracts are ignored", () => {
  let log = mergeForecast(emptyLog(), "testnet", "C1", [tsla, mk(9, "TSLA", "2026-12-24T18:00:10Z", "2026-12-27T23:00:00Z", "2026-12-21T14:30:00Z", "Open", true)],
    { TSLA: [pt("2026-12-25T01:00:00Z", 1)] }, [], S("2026-12-25T01:05:00Z"));
  log = mergeForecast(log, "testnet", "C1", [tsla], { TSLA: [pt("2026-12-25T02:00:00Z", 2)] }, [], S("2026-12-25T02:05:00Z"));
  assert.equal(log.deployments.testnet.markets.length, 1);
  assert.deepEqual(log.deployments.testnet.markets[0].points.map((p) => p[1]), [1, 2]);
  // a redeploy (new contract id) starts afresh
  const fresh = mergeForecast(log, "testnet", "C2", [tsla], {}, [], S("2026-12-25T03:00:00Z"));
  assert.deepEqual(fresh.deployments.testnet.markets[0].points, []);
});

test("implied_open samples add a point only when the forecast changed, and only while trading", () => {
  let log = mergeForecast(emptyLog(), "testnet", "C1", [tsla], { TSLA: [pt("2026-12-25T01:00:00Z", 7)] }, [{ id: 5, price: 7n }], S("2026-12-25T01:30:00Z"));
  assert.equal(log.deployments.testnet.markets[0].points.length, 1);
  log = mergeForecast(log, "testnet", "C1", [tsla], {}, [{ id: 5, price: 8n }], S("2026-12-25T02:00:00Z"));
  assert.deepEqual(log.deployments.testnet.markets[0].points.at(-1), [S("2026-12-25T02:00:00Z"), 8]);
  log = mergeForecast(log, "testnet", "C1", [tsla], {}, [{ id: 5, price: 9n }], S("2026-12-28T00:00:00Z"));
  assert.equal(log.deployments.testnet.markets[0].points.at(-1)![1], 8);
});

test("a symbol's marks go to the market trading at that moment (back-to-back practice rounds)", () => {
  const a = mk(1, "TSLA", "2026-12-23T01:25:00Z", "2026-12-23T01:55:00Z", "2026-12-23T02:00:00Z");
  const b = mk(2, "TSLA", "2026-12-23T01:55:05Z", "2026-12-23T02:25:00Z", "2026-12-23T02:30:00Z");
  // round 1 settles at 02:00 without a mark (round 2 is the symbol's latest market by then)
  const ring = [pt("2026-12-23T01:30:00Z", 1), pt("2026-12-23T01:55:05Z", 2), pt("2026-12-23T02:10:00Z", 3)];
  const log = mergeForecast(emptyLog(), "sandbox", "S", [a, b], { TSLA: ring }, [], S("2026-12-23T02:12:00Z"), { keepSinceS: S("2026-12-22T02:12:00Z") });
  const [ma, mb] = log.deployments.sandbox.markets;
  assert.deepEqual(ma.points.map((p) => p[1]), [1]);
  assert.deepEqual(mb.points.map((p) => p[1]), [2, 3]);
  const later = mergeForecast(log, "sandbox", "S", [], {}, [], S("2026-12-24T02:00:00Z"), { keepSinceS: S("2026-12-23T02:00:00Z") });
  assert.deepEqual(later.deployments.sandbox.markets.map((m) => m.id), [2]);
});

test("union of two copies keeps every point; points are capped, newest kept", () => {
  const one = mergeForecast(emptyLog(), "testnet", "C1", [tsla], { TSLA: [pt("2026-12-25T01:00:00Z", 1)] }, [], S("2026-12-25T01:00:00Z"));
  const two = mergeForecast(emptyLog(), "testnet", "C1", [tsla], { TSLA: [pt("2026-12-25T02:00:00Z", 2)] }, [], S("2026-12-25T02:00:00Z"));
  assert.deepEqual(unionLogs(one, two).deployments.testnet.markets[0].points.map((p) => p[1]), [1, 2]);
  assert.deepEqual(unionLogs(emptyLog(), two).deployments.testnet.markets[0].points.map((p) => p[1]), [2]);
  const many = Array.from({ length: MAX_POINTS + 5 }, (_, i) => [i, i] as [number, number]);
  const capped = mergePoints(many, []);
  assert.equal(capped.length, MAX_POINTS);
  assert.equal(capped[0][0], 5);
});
