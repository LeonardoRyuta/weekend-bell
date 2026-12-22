// Practice rounds on Hyperliquid prices: schedule, sessions, price rule, ranges, signed messages.
// Synthetic candles only (no Hyperliquid data in the repo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeSigned } from "../src/pyth.ts";
import { TestSigner } from "../src/synthetic.ts";
import { type HlCandle, toMantissa } from "../src/practice/hl.ts";
import {
  CLOSE_BEFORE_S, MIN_TRADING_S, PRACTICE_SYMBOLS, REF_BEFORE_END_S, ROUND_S, fixPrice, gapBps, planAt,
} from "../src/practice/rounds.ts";
import { sessionAt, sessionOf } from "../src/practice/sessions.ts";
import { SESSIONS, bucketOf, empiricalPrior, loadEdges, rangesFor, sessionMoves, symmetricEdges } from "../src/practice/edges.ts";
import { firstIdOpeningAfter, practiceBelief, practiceMessage, voidDue } from "../src/practice/chain.ts";
import { rng, gauss } from "../src/strategy.ts";

const S = (iso: string) => Date.parse(iso) / 1000;

test("practice plan: on time at the close, the next round references that close and ends 35 min later", () => {
  const p = planAt(S("2026-12-22T15:25:20Z"))!;
  assert.equal(p.refS, S("2026-12-22T15:25:00Z"));
  assert.equal(p.closeS, S("2026-12-22T15:55:00Z"));
  assert.equal(p.endS, S("2026-12-22T16:00:00Z"));
  assert.equal(p.endS - p.refS, REF_BEFORE_END_S);
  assert.equal(p.session, "regular");
  // the :00 run (after the previous result) targets the same round, so it only checks that it exists
  assert.equal(planAt(S("2026-12-22T15:30:20Z"))!.endS, p.endS);
});

test("practice plan: a late run references the last whole minute; too late opens nothing", () => {
  const p = planAt(S("2026-12-22T15:31:40Z"))!;
  assert.equal(p.refS, S("2026-12-22T15:31:00Z"));
  assert.equal(p.endS, S("2026-12-22T16:00:00Z"));
  assert.equal(planAt(S("2026-12-22T15:46:00Z")), undefined); // 9 min of trading left
  // a run every 5 min (+20 s) always has a tradable round for each moment, never with a reference from the past round
  for (let t = S("2026-12-22T00:00:00Z"); t < S("2026-12-22T03:00:00Z"); t += 300) {
    const q = planAt(t + 20);
    if (!q) continue;
    assert.ok(q.closeS - (t + 20) >= MIN_TRADING_S);
    assert.ok(q.refS >= q.endS - REF_BEFORE_END_S && q.refS <= t + 20 - 3);
    assert.equal(q.endS % ROUND_S, 0);
    assert.equal(q.endS - q.closeS, CLOSE_BEFORE_S);
    assert.equal(q.refS % 60, 0);
  }
});

test("sessions: regular hours, closed weekday, weekend and holidays, DST", () => {
  assert.equal(sessionAt(S("2026-12-22T15:00:00Z")), "regular"); // Tue 10:00 ET
  assert.equal(sessionAt(S("2026-12-22T14:29:00Z")), "closed"); // 09:29 ET
  assert.equal(sessionAt(S("2026-12-22T21:00:00Z")), "closed"); // 16:00 ET
  assert.equal(sessionAt(S("2026-12-24T18:30:00Z")), "closed"); // early close 13:00 ET
  assert.equal(sessionAt(S("2026-12-25T15:00:00Z")), "weekend"); // Christmas
  assert.equal(sessionAt(S("2026-12-26T15:00:00Z")), "weekend"); // Sat
  assert.equal(sessionAt(S("2026-12-19T00:30:00Z")), "closed"); // Fri 19:30 ET
  assert.equal(sessionAt(S("2026-12-19T01:30:00Z")), "weekend"); // Fri 20:30 ET
  assert.equal(sessionAt(S("2026-12-21T00:30:00Z")), "weekend"); // Sun 19:30 ET
  assert.equal(sessionAt(S("2026-12-21T01:30:00Z")), "closed"); // Sun 20:30 ET, overnight session
  assert.equal(sessionAt(S("2026-10-15T13:45:00Z")), "regular"); // 09:45 EDT
  // a round spanning the 09:30 bell is sized as regular hours
  assert.equal(sessionOf(S("2026-12-22T14:25:00Z"), S("2026-12-22T15:00:00Z")), "regular");
});

const candle = (tMs: number, c: string, n: number): HlCandle => ({ t: tMs, T: tMs + 59_999, s: "xyz:TEST", i: "1m", o: c, c, h: c, l: c, v: n ? "1" : "0.0", n });
function series(atS: number, closes: [string, number][]) {
  // closes for the minutes ending at atS − (len−1−k)·60 … atS
  return closes.map(([c, n], k) => candle((atS - 60 * (closes.length - k)) * 1000, c, n));
}

test("price rule: the 1-minute close ending at T, mark only when quiet or far from it", () => {
  const T = S("2026-12-22T16:00:00Z");
  const busy = series(T, Array.from({ length: 16 }, (_, k) => [(100 + k / 10).toFixed(2), 5] as [string, number]));
  const p = fixPrice(busy, T, { px: "101.40", atS: T + 25 });
  assert.equal(p.source, "trade");
  assert.equal(p.px, "101.50");
  assert.equal(p.mantissa, 10150000n);
  // last trade in the minute starting 15 min before T: still a trade; HL carries the close forward on empty minutes
  const sparse = series(T, [["99.00", 2], ...Array.from({ length: 1 }, () => ["99.00", 3] as [string, number]), ...Array.from({ length: 14 }, () => ["99.00", 0] as [string, number])]);
  assert.equal(fixPrice(sparse, T, { px: "99.10", atS: T + 20 }).source, "trade");
  // nothing traded in 15 min: mark (fresh), flagged
  const quiet = series(T, Array.from({ length: 16 }, () => ["99.00", 0] as [string, number]));
  const q = fixPrice(quiet, T, { px: "99.30", atS: T + 20 });
  assert.equal(q.source, "mark");
  assert.equal(q.px, "99.30");
  assert.match(q.flag!, /no trade/);
  // last trade > 0.5% away from the mark
  const far = fixPrice(busy, T, { px: "100.80", atS: T + 20 });
  assert.equal(far.source, "mark");
  assert.match(far.flag!, /0\.5%/);
  assert.equal(fixPrice(busy, T, { px: "101.00", atS: T + 20 }).source, "trade"); // 0.495%
  // settled late: the mark is from a different moment, so the candle close stands (quiet is flagged)
  assert.equal(fixPrice(busy, T, { px: "100.80", atS: T + 600 }).source, "trade");
  const late = fixPrice(quiet, T, { px: "99.30", atS: T + 600 });
  assert.equal(late.source, "trade-late-quiet");
  assert.equal(late.px, "99.00");
  // the candle ending at T must exist
  assert.throws(() => fixPrice(busy.slice(0, -1), T), /no 1-minute candle/);
});

test("decimal prices to mantissas and the contract's floored gap", () => {
  assert.equal(toMantissa("387.5"), 38750000n);
  assert.equal(toMantissa("27553.0"), 2755300000n);
  assert.equal(toMantissa("0.123456"), 12346n);
  assert.equal(toMantissa("7315"), 731500000n);
  assert.throws(() => toMantissa("-1"));
  assert.equal(gapBps(10000000n, 10010000n), 10);
  assert.equal(gapBps(10000000n, 9999999n), -1); // floor, like the contract
  assert.equal(gapBps(10000000n, 9990000n), -10);
  assert.equal(gapBps(10000000n, 10000000n), 0);
});

test("ranges: symmetric quantile edges spread outcomes; fitted file passes the contract's checks", () => {
  const r = rng(7);
  const moves = Array.from({ length: 4000 }, () => 20 * gauss(r));
  const e = symmetricEdges(moves);
  assert.equal(e.length, 11);
  assert.equal(e[5], 0);
  for (let i = 0; i < 5; i++) assert.equal(e[i], -e[10 - i]);
  const { bps, hits } = empiricalPrior(moves, e);
  assert.equal(bps.reduce((a, b) => a + b, 0), 10000);
  for (const h of hits) assert.ok(h > 5 && h < 12, `hit ${h}%`);
  assert.equal(bucketOf(e, -0.4), 5); // floor(-0.4) = -1: the bucket below 0
  assert.equal(bucketOf(e, 0.4), 6);

  const f = loadEdges();
  for (const s of PRACTICE_SYMBOLS) for (const x of SESSIONS) {
    const fit = f.symbols[s.symbol][x];
    assert.equal(fit.edgesBps.length, 11, `${s.symbol}/${x}`);
    assert.ok(fit.edgesBps.every((v, i, a) => i === 0 || v > a[i - 1]));
    assert.ok(fit.edgesBps.every((v) => Math.abs(v) <= 10000));
    assert.equal(fit.priorBps.length, 12);
    assert.equal(fit.priorBps.reduce((a, b) => a + b, 0), 10000);
    assert.ok(fit.priorBps.every((p) => p >= 1));
  }
  // calmer sessions get tighter ranges
  for (const s of PRACTICE_SYMBOLS) {
    const t = (x: (typeof SESSIONS)[number]) => f.symbols[s.symbol][x].edgesBps.at(-1)!;
    assert.ok(t("regular") > t("closed") && t("closed") > t("weekend"), s.symbol);
  }
  assert.equal(rangesFor("US500", S("2026-12-26T15:00:00Z"), S("2026-12-26T15:35:00Z")).session, "weekend");
});

test("session moves: consecutive 30-minute closes, gaps in the candle list skipped", () => {
  const t0 = S("2026-12-22T15:00:00Z") * 1000;
  const c = [{ t: t0, c: "100" }, { t: t0 + 1_800_000, c: "101" }, { t: t0 + 5_400_000, c: "102" }];
  const m = sessionMoves(c, 1800);
  assert.equal(m.regular.length, 1);
  assert.ok(Math.abs(m.regular[0] - 100) < 1e-9);
});

test("practice message: Pyth layout, regular session, fresh, source code in confidence", () => {
  const signer = new TestSigner();
  const ts = BigInt(S("2026-12-22T16:00:00Z")) * 1_000_000n;
  const { payload } = decodeSigned(Buffer.from(practiceMessage(signer, ts, 990201, { mantissa: 38750000n, source: "mark" }), "hex"));
  const f = payload.feeds[0];
  assert.equal(payload.timestampUs, ts);
  assert.equal(payload.channel, 3);
  assert.equal(f.feedId, 990201);
  assert.equal(f.price, 38750000n);
  assert.equal(f.exponent, -5);
  assert.equal(f.marketSession, 0);
  assert.equal(f.feedUpdateTimestamp, ts);
  assert.equal(f.confidence, 1n);
  assert.ok((f.publisherCount ?? 0) >= 3);
});

test("void sweep helpers and practice bot belief", async () => {
  const opens = [10, 20, 20, 30, 40].map((s) => ({ open_ts_us: BigInt(s) * 1_000_000n }));
  const read = async (i: number) => opens[i] as never;
  assert.equal(await firstIdOpeningAfter({} as never, opens.length, 20_000_000n, read), 1);
  assert.equal(await firstIdOpeningAfter({} as never, opens.length, 31_000_000n, read), 4);
  assert.equal(await firstIdOpeningAfter({} as never, opens.length, 99_000_000n, read), 5);
  const end = S("2026-12-22T16:00:00Z");
  const m = { open_ts_us: BigInt(end) * 1_000_000n, close_ts: BigInt(end - 300) };
  assert.equal(voidDue(m, end + 72 * 3600), false);
  assert.equal(voidDue(m, end + 72 * 3600 + 60), true);
  const fit = loadEdges().symbols.TSLA.weekend;
  const bel = practiceBelief({ edges_bps: fit.edgesBps, prior_bps: fit.priorBps }, rng(3));
  assert.equal(bel.length, 12);
  assert.ok(Math.abs(bel.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(bel.every((p) => p > 0.005));
});
