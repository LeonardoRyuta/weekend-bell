// pool:create's pure logic: arguments, Blend factors, the guard's depth rule (same numbers as the Rust tests in
// contracts/weekend-guard/src/rules.rs), the supply cap and the snippets. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LIVE, LIVE_TOKENS, SYMBOL_FEEDS, assertNotLive, capacityFrom, chooseCap, parsePoolArgs, requiredFor, reserveFactors,
  securedFor, snippets, usd,
} from "./pool-config.ts";

const $ = (x: number) => BigInt(Math.round(x * 1e7));

test("defaults: TSLA at a 50% collateral factor on the live Weekend Bell, cap sized to capacity", () => {
  const o = parsePoolArgs([]);
  assert.deepEqual(o, {
    symbol: "TSLA", feedId: 1435, ltvPct: 50, cap: "auto", supply: 10_000, safety: 1, bell: LIVE.bell,
    reference: "auto", dry: false, fresh: false,
  });
});

test("arguments: symbol is case-insensitive, numbers are checked, unknown flags refused", () => {
  const o = parsePoolArgs(["--symbol", "qqq", "--ltv", "60", "--cap", "20.9", "--supply", "500", "--dry", "--reference", "none"]);
  assert.equal(o.symbol, "QQQ");
  assert.equal(o.feedId, 1363);
  assert.equal(o.ltvPct, 60);
  assert.equal(o.cap, 20);
  assert.equal(o.supply, 500);
  assert.equal(o.dry, true);
  assert.equal(o.reference, "none");
  assert.throws(() => parsePoolArgs(["--symbol", "AAPL"]), /TSLA, QQQ, VOO/);
  assert.throws(() => parsePoolArgs(["--ltv", "0"]), /--ltv/);
  assert.throws(() => parsePoolArgs(["--ltv", "96"]), /--ltv/);
  assert.throws(() => parsePoolArgs(["--ltv", "abc"]), /--ltv/);
  assert.throws(() => parsePoolArgs(["--cap", "0"]), /--cap/);
  assert.throws(() => parsePoolArgs(["--bell", "GABC"]), /--bell/);
  assert.throws(() => parsePoolArgs(["--reference", "web"]), /--reference/);
  assert.throws(() => parsePoolArgs(["--nope"]));
});

test("every symbol has a Pyth feed and a live guard token", () => {
  for (const s of Object.keys(SYMBOL_FEEDS)) assert.match(LIVE_TOKENS[s], /^C[A-Z2-7]{55}$/);
});

test("live instances are refused as write targets", () => {
  for (const id of Object.values(LIVE)) assert.throws(() => assertNotLive(id, "x"), /refusing/);
  assert.doesNotThrow(() => assertNotLive("C".padEnd(56, "A"), "a new guard"));
});

test("Blend factors: collateral factor x the USDC liability factor is the LTV the guard checks", () => {
  assert.deepEqual(reserveFactors(50), { stockC: 5_000_000, usdcL: 9_500_000, ltvBps: 4_750 });
  assert.deepEqual(reserveFactors(90), { stockC: 9_000_000, usdcL: 9_500_000, ltvBps: 8_550 }); // the demo pools
  assert.equal(reserveFactors(33.3).stockC, 3_330_000);
});

test("capacity and required match the guard's rules (contracts/weekend-guard/src/rules.rs tests)", () => {
  assert.equal(capacityFrom($(170), 300, 10_000), 56_666_666_666n);
  assert.equal(capacityFrom($(170), 300, 20_000), 28_333_333_333n);
  assert.equal(capacityFrom(0n), 0n);
  assert.equal(requiredFor($(100_000), 5_000, 300, 10_000), $(1_500));
  assert.equal(requiredFor($(100_000), 5_000, 300, 20_000), $(3_000));
  assert.equal(requiredFor(1n, 1, 1, 10_000), 1n); // rounded up
  // the threshold: borrowing at capacity passes, one unit over fails
  const cost = $(105.67), cap = capacityFrom(cost);
  assert.ok(requiredFor(cap, 10_000) <= cost);
  assert.ok(requiredFor(cap + 1n, 10_000) > cost);
});

test("about $18.8 of borrowing per $1 of depth: b = 300 backs about $5.6k (docs/BACKTEST.md)", () => {
  // an untraded market at b = 300 costs about $169 of capital per 3% step
  const c = capacityFrom($(169.2));
  assert.ok(Math.abs(Number(c) / 1e7 / 300 - 18.8) < 0.05);
});

test("supply cap: given, sized to capacity, or a 10-token fallback without a market", () => {
  assert.deepEqual(chooseCap(25, $(5_000), $(400), 4_750), { cap: 25, why: "given with --cap" });
  // $5,640 of capacity, $400 x 47.5% = $190 of borrowing per token -> 29 tokens
  assert.equal(chooseCap("auto", $(5_640), $(400), 4_750).cap, 29);
  const borrow = (n: number) => securedFor(n, $(400)) * 4_750n / 10_000n;
  assert.ok(borrow(29) <= $(5_640) && borrow(30) > $(5_640));
  assert.equal(chooseCap("auto", $(100), $(400), 4_750).cap, 1);
  assert.equal(chooseCap("auto", undefined, $(400), 4_750).cap, 10);
  assert.equal(chooseCap("auto", $(5_640), 0n, 4_750).cap, 10);
});

test("snippets name the guard and the token, ask for Stellar(token) and keep Blend's 24 h rule", () => {
  const g = "CGUARD".padEnd(56, "A"), t = "CTOKEN".padEnd(56, "B");
  const s = snippets(g, t, "TSLA");
  for (const code of [s.rust, s.ts, s.cli]) { assert.ok(code.includes(g)); assert.ok(code.includes(t)); }
  assert.match(s.rust, /Asset::Stellar\(token\)/);
  assert.match(s.rust, /24 \* 3600/);
  assert.match(s.ts, /"lastprice"/);
  assert.match(s.cli, /--send=no/);
  assert.doesNotMatch(s.rust + s.ts + s.cli, /\bS[A-Z2-7]{55}\b/); // no secret keys
});

test("usd formatting", () => {
  assert.equal(usd($(1234.5)), "$1,234.50");
  assert.equal(usd(undefined), "none");
  assert.equal(usd(null), "none");
});
