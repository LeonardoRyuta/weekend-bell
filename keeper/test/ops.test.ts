// Rolling sandbox schedule and walk, bot math, scoreboard metrics, settle freshness. Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLOSE_BEFORE_OPEN_S, CUTOVER_SLOT, CYCLE_S, GAP_SD_BPS, GENESIS_S, MIN_TRADING_S, ROUND_S, RUN_DELAY_S, plansAt, priceAt, slotOf, walkPrices,
} from "../src/rolling.ts";
import { expectedPayout, normalBuckets, rng, sharesToward } from "../src/strategy.ts";
import { brier, closingShares, lmsrOdds } from "../src/commands/scoreboard.ts";
import { bucketMid, botLabels, WEEKEND_BOTS } from "../src/commands/bots.ts";
import { priorBps } from "../src/prior.ts";
import { DEFAULT_EDGES_BPS, V3_EDGES_BPS, envKeyName } from "../src/config.ts";
import { bucketOf, bucketLabels, normMarket } from "../src/wb.ts";
import { TestSigner, syntheticMessage } from "../src/synthetic.ts";
import { isFresh, priceAgeUs } from "../src/commands/weekend.ts";
import { encodePayload } from "../src/synthetic.ts";
import { currentWeekend, liveTimeProblems } from "../src/time.ts";

test("weekend 2: opening on Thu 24 Dec after the early close picks the 12:59:59.800 ET reference and the Mon 28 open", () => {
  const s = currentWeekend(Date.parse("2026-12-24T18:07:00Z"));
  assert.equal(s.refDate, "2026-12-24");
  assert.equal(s.refTsUs, BigInt(Date.parse("2026-12-24T17:59:59.800Z")) * 1000n);
  assert.equal(s.openDate, "2026-12-28");
  assert.equal(s.openTsUs, BigInt(Date.parse("2026-12-28T14:30:00Z")) * 1000n);
  assert.equal(s.closeTs, BigInt(Date.parse("2026-12-27T23:00:00Z") / 1000));
  assert.deepEqual(liveTimeProblems(s.refTsUs, s.openTsUs, s.closeTs, BigInt(Date.parse("2026-12-24T18:07:00Z") / 1000)), []);
});

const KEY = new Uint8Array(32).fill(7);

test("rolling plan: an on-time run starts a 60-minute round; the previous generation still trades", () => {
  const t = GENESIS_S + 10 * CYCLE_S + RUN_DELAY_S; // the :00 run
  const ps = plansAt(t); // also lists the round settling at :30 (normally already created by the :30 run before)
  const p = ps[ps.length - 1];
  assert.equal(Number(p.openTsUs / 1_000_000n), t - RUN_DELAY_S + ROUND_S);
  assert.equal(Number(p.closeTs), t - RUN_DELAY_S + ROUND_S - CLOSE_BEFORE_OPEN_S);
  assert.equal(p.openSlot, p.refSlot + 2);
  assert.equal(p.refTsUs % 200_000n, 0n);
});

test("rolling plan: at every moment some round is trading; after downtime the run also fills the next slot", () => {
  // steady state: rounds created at each slot k (run at k+RUN_DELAY_S) trade [k+delay, k+ROUND_S-close)
  for (let t = GENESIS_S + 4 * CYCLE_S; t < GENESIS_S + 6 * CYCLE_S; t += 13) {
    const trading = [0, 1].some((back) => {
      const k = Math.floor((t - GENESIS_S) / CYCLE_S) * CYCLE_S + GENESIS_S - back * CYCLE_S;
      return t >= k + RUN_DELAY_S && t < k + ROUND_S - CLOSE_BEFORE_OPEN_S;
    });
    assert.ok(trading, `gap at ${t - GENESIS_S}`);
  }
  // a cold start at :00 also opens the round settling at :30 (if 15+ min of trading are left)
  const cold = plansAt(GENESIS_S + 8 * CYCLE_S + 60);
  assert.equal(cold.length, 2);
  for (let late = 0; late < CYCLE_S; late += 37) {
    const now = GENESIS_S + 5 * CYCLE_S + late;
    for (const p of plansAt(now)) {
      const open = Number(p.openTsUs / 1_000_000n);
      assert.equal((open - GENESIS_S) % CYCLE_S, 0);
      assert.ok(Number(p.closeTs) - now >= MIN_TRADING_S, `late ${late}`);
      assert.ok(open - now <= ROUND_S);
      assert.equal(slotOf(open), p.openSlot);
    }
  }
});

test("rolling walk is deterministic, key-dependent, calm per round with rare big moves", () => {
  const N = 6000;
  const a = walkPrices(KEY, "SYNTH_A", 100, N);
  assert.deepEqual(a, walkPrices(KEY, "SYNTH_A", 100, N));
  assert.equal(priceAt(KEY, "SYNTH_A", 100, 1234), a[1234]);
  assert.notDeepEqual(a.slice(1, 20), walkPrices(new Uint8Array(32).fill(8), "SYNTH_A", 100, 19).slice(1));
  assert.notDeepEqual(a.slice(1, 20), walkPrices(KEY, "SYNTH_B", 100, 19).slice(1));
  assert.equal(a[0], 100);
  assert.ok(Math.min(...a) > 60 && Math.max(...a) < 170, `${Math.min(...a)}..${Math.max(...a)}`);
  // one-round (two-slot) moves after the cutover: sd near GAP_SD_BPS, mostly inside +-1.5%, a few beyond 2.5%
  const g: number[] = [];
  for (let k = CUTOVER_SLOT + 2; k <= N; k++) g.push(1e4 * (a[k] / a[k - 2] - 1));
  const sd = Math.sqrt(g.reduce((s, x) => s + x * x, 0) / g.length);
  assert.ok(sd > GAP_SD_BPS * 0.8 && sd < GAP_SD_BPS * 1.25, `sd ${sd} vs ${GAP_SD_BPS}`);
  const inside = g.filter((x) => Math.abs(x) <= 150).length / g.length;
  const big = g.filter((x) => Math.abs(x) >= 250).length / g.length;
  assert.ok(inside > 0.8, `inside ${inside}`);
  assert.ok(big > 0.01 && big < 0.1, `big ${big}`);
  const hit = new Set(g.map((x) => bucketOf(10000n, BigInt(Math.round(10000 + x)), V3_EDGES_BPS)));
  assert.ok(hit.size >= 10, `buckets hit ${hit.size}`);
});

test("v3 edges: 12 buckets with an edge at 0; prior sums to 10000", () => {
  assert.equal(V3_EDGES_BPS.length + 1, 12);
  assert.ok(V3_EDGES_BPS.includes(0));
  const p = priorBps(0, GAP_SD_BPS, V3_EDGES_BPS);
  assert.equal(p.length, 12);
  assert.equal(p.reduce((a, b) => a + b, 0), 10000);
  assert.ok(p.every((x) => x >= 100));
  assert.equal(bucketLabels(V3_EDGES_BPS).length, 12);
  assert.equal(bucketOf(10000n, 10000n, V3_EDGES_BPS), 6); // flat open lands at or above the 0 edge
  assert.equal(bucketOf(10000n, 9999n, V3_EDGES_BPS), 5);
});

test("bot trade moves odds toward the belief, buy-only, with positive EV under that belief", () => {
  const edges = DEFAULT_EDGES_BPS;
  const p = normalBuckets(0, 200, edges);
  const bel = normalBuckets(300, 120, edges);
  const s = sharesToward(p, bel, 100e7, 0.5);
  assert.equal(s.length, 11);
  assert.ok(s.every((x) => x >= 0n));
  assert.ok(s.some((x) => x === 0n));
  const up = s.slice(7).reduce((a, b) => a + b, 0n), down = s.slice(0, 4).reduce((a, b) => a + b, 0n);
  assert.ok(up > down);
  assert.ok(expectedPayout(s, bel) > 0);
  assert.deepEqual(sharesToward(p, p, 100e7, 1), Array(11).fill(0n));
});

test("seeded rng is reproducible", () => {
  const a = rng(42), b = rng(42);
  for (let i = 0; i < 5; i++) assert.equal(a(), b());
});

test("brier score and bucket midpoints", () => {
  assert.equal(brier([1, 0, 0], 0), 0);
  assert.equal(brier([0, 1, 0], 0), 2);
  assert.ok(Math.abs(brier([0.5, 0.5], 0) - 0.5) < 1e-12);
  assert.equal(bucketMid(DEFAULT_EDGES_BPS, 5), 0);
  assert.equal(bucketMid(DEFAULT_EDGES_BPS, 0), -800);
});

test("bot labels name every weekend bot and its strategy", () => {
  const l = botLabels(WEEKEND_BOTS, (w) => `G-${w}`);
  assert.equal(l.length, WEEKEND_BOTS.length);
  assert.ok(l.every((x) => x.label.startsWith("Weekend Bell bot") && x.strategy.length > 10));
});

test("CI secrets map to identities via env names", () => {
  assert.equal(envKeyName("wb-sbx-admin"), "WB_SECRET_SBX_ADMIN");
  assert.equal(envKeyName("sbx-admin"), "WB_SECRET_SBX_ADMIN");
});

test("normMarket decodes the contract's map", () => {
  const m = normMarket({
    id: 3, symbol: "SYNTH_A", feed_id: 990101, funder: "G", ref_ts_us: 1n, ref_price: 100n, exponent: -5, open_ts_us: 2n,
    close_ts: 1n, b: 1n, fee_bps: 100, edges_bps: V3_EDGES_BPS, prior_bps: Array(12).fill(1), shares: Array(12).fill(0n),
    collateral: 0n, fees: 0n, deposit: 0n, status: ["Settled"], open_price: 101n, winning: 7, replay: true,
    created_at: 5n, last_trade_ts: 6n,
  });
  assert.equal(m.status, "Settled");
  assert.equal(m.shares.length, 12);
  assert.equal(m.replay, true);
});

test("settle freshness: feedUpdateTimestamp age decides settle vs settle_late", () => {
  const s = new TestSigner();
  const ts = 1797258600000000n;
  const fresh = { symbol: "X", feed_id: 1, kind: "open", timestamp_us: Number(ts), channel: "", properties: [], parsed: {}, payload_hex: syntheticMessage(s, ts, 100) };
  assert.equal(priceAgeUs(fresh), 0n);
  assert.ok(isFresh(fresh));
  const stalePayload = encodePayload(ts, {
    feedId: 1, price: 10_000_000n, bestBidPrice: 0n, bestAskPrice: 0n, exponent: -5, publisherCount: 5, marketSession: 0,
    feedUpdateTimestamp: ts - 30_000_000n, confidence: 0n,
  });
  const stale = { ...fresh, payload_hex: s.sign(stalePayload).toString("hex") };
  assert.equal(priceAgeUs(stale), 30_000_000n);
  assert.ok(!isFresh(stale));
});

test("scoreboard: closing odds put the claimed winning shares back (claims move odds after the settle)", () => {
  const m = { prior_bps: [2500, 5000, 2500], b: 1_000_000_000n, winning: 1, shares: [0n, 500_000_000n, 0n] };
  const p = lmsrOdds(m, m.shares);
  assert.ok(Math.abs(p.reduce((a, x) => a + x, 0) - 1) < 1e-12);
  // prior only: odds = prior
  assert.deepEqual(lmsrOdds(m, [0n, 0n, 0n]).map((x) => Math.round(x * 1e4)), [2500, 5000, 2500]);
  // p_i ∝ prior_i · e^(q_i/b): 0.5·e^0.5 / (0.25 + 0.5·e^0.5 + 0.25)
  assert.ok(Math.abs(p[1] - (0.5 * Math.E ** 0.5) / (0.5 + 0.5 * Math.E ** 0.5)) < 1e-12);
  // a 300-share claim leaves 200 outstanding; the closing state has all 500
  const after = { ...m, shares: [0n, 200_000_000n, 0n] };
  assert.deepEqual(closingShares(after, 300_000_000n), m.shares);
  assert.ok(lmsrOdds(after, after.shares)[1] < p[1]);
});
