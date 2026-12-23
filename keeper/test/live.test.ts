// Live tick schedule logic: Christmas weekend (Thu 24 Dec early close, Fri 25 Dec holiday), phases, cadence. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blackouts, gapAt, guardRefreshEveryS, liveProblems, markDecision, markUnavailableVerdict, nextWeekendGap, phaseOf, sessionOpenAt, voidAfterS } from "../src/commands/live.ts";
import { archivedReference, existingLive, settleDue } from "../src/commands/weekend.ts";
import { botTurn } from "../src/commands/bots.ts";
import { Market } from "../src/wb.ts";

const T = (iso: string) => Date.parse(iso);
const us = (iso: string) => BigInt(T(iso)) * 1000n;

function mk(symbol: string, id: number, status = "Open", replay = false): Market {
  return {
    id, symbol, feed_id: 1, funder: "G", ref_ts_us: us("2026-12-24T17:59:59.800Z"), ref_price: 1n, exponent: -2,
    open_ts_us: us("2026-12-28T14:30:00Z"), close_ts: BigInt(T("2026-12-27T23:00:00Z") / 1000), b: 1n, fee_bps: 100,
    edges_bps: [0], prior_bps: [5000, 5000], shares: [0n, 0n], collateral: 0n, fees: 0n, deposit: 0n,
    status, open_price: 0n, winning: 0, replay, created_at: 0n, last_trade_ts: 0n,
  };
}
const xmas = ["TSLA", "QQQ", "VOO"].map((s, i) => mk(s, 2 + i));

test("next weekend from Tue 22 Dec is the Christmas gap: markets open Thu 24 Dec 18:00 UTC (13:00 ET early close)", () => {
  const g = nextWeekendGap(T("2026-12-22T14:00:00Z"));
  assert.equal(g.refDate, "2026-12-24");
  assert.equal(g.openDate, "2026-12-28");
  assert.equal(g.refTsUs, us("2026-12-24T17:59:59.800Z"));
  assert.equal(g.closeTs, BigInt(T("2026-12-27T23:00:00Z") / 1000));
});

test("gapAt: inside the gap only after Thursday's close; Wed→Thu overnight is not a weekend", () => {
  assert.equal(gapAt(T("2026-12-24T17:59:00Z")), undefined);
  assert.equal(gapAt(T("2026-12-24T18:00:05Z"))?.openDate, "2026-12-28");
  assert.equal(gapAt(T("2026-12-25T12:00:00Z"))?.openDate, "2026-12-28"); // Christmas holiday
  assert.equal(gapAt(T("2026-12-28T14:30:00Z")), undefined);
  assert.equal(gapAt(T("2026-12-23T23:00:00Z")), undefined);
  assert.equal(nextWeekendGap(T("2026-12-28T15:00:00Z")).refDate, "2026-12-31"); // New Year: Thu 31 Dec, Fri 1 Jan closed
});

test("session hours follow the early close", () => {
  assert.equal(sessionOpenAt(T("2026-12-24T17:55:00Z")), true);
  assert.equal(sessionOpenAt(T("2026-12-24T18:00:00Z")), false);
  assert.equal(sessionOpenAt(T("2026-12-25T15:00:00Z")), false);
  assert.equal(sessionOpenAt(T("2026-12-28T14:30:00Z")), true);
});

test("guard Pyth refresh only before the weekend close and in Monday's first hour", () => {
  assert.equal(guardRefreshEveryS(T("2026-12-24T17:30:00Z")), undefined);
  assert.equal(guardRefreshEveryS(T("2026-12-24T17:45:40Z")), 270);
  assert.equal(guardRefreshEveryS(T("2026-12-24T17:55:40Z")), 270);
  assert.equal(guardRefreshEveryS(T("2026-12-24T18:00:40Z")), undefined);
  assert.equal(guardRefreshEveryS(T("2026-12-28T14:30:40Z")), 570);
  assert.equal(guardRefreshEveryS(T("2026-12-28T16:00:00Z")), undefined);
  assert.equal(guardRefreshEveryS(T("2026-12-22T15:00:00Z")), undefined);
});

test("phases across the Christmas weekend", () => {
  assert.equal(phaseOf(T("2026-12-22T15:00:00Z"), [], true).phase, "between");
  assert.equal(phaseOf(T("2026-12-24T18:00:10Z"), [], true).phase, "opening");
  assert.equal(phaseOf(T("2026-12-24T18:02:00Z"), xmas.slice(0, 2), true).phase, "opening");
  assert.equal(phaseOf(T("2026-12-25T21:00:00Z"), xmas, true).phase, "trading");
  assert.equal(phaseOf(T("2026-12-28T02:00:00Z"), xmas, true).phase, "closed");
  assert.equal(phaseOf(T("2026-12-28T14:31:00Z"), xmas, true).phase, "settling");
  assert.equal(phaseOf(T("2026-12-28T14:31:00Z"), xmas, null).phase, "awaiting-pyth");
  assert.equal(phaseOf(T("2026-12-28T14:31:00Z"), xmas, false).phase, "awaiting-pyth");
  assert.equal(phaseOf(T("2026-12-28T15:00:00Z"), xmas.map((m) => ({ ...m, status: "Settled" })), null).phase, "between");
  // missed the whole open window: nothing pretends to be live
  assert.equal(phaseOf(T("2026-12-27T22:30:00Z"), [], true).phase, "between");
});

test("idempotent open: a live market with the same open blocks a second one; replays don't", () => {
  const open = us("2026-12-28T14:30:00Z");
  assert.equal(existingLive(xmas, "tsla", open)?.id, 2);
  assert.equal(existingLive([mk("TSLA", 9, "Open", true)], "TSLA", open), undefined);
  assert.equal(existingLive(xmas, "TSLA", us("2027-01-04T14:30:00Z")), undefined);
});

test("settle is due 5 s after the open; void deadline is 72 h after", () => {
  assert.equal(settleDue(xmas[0], T("2026-12-28T14:30:04Z")), false);
  assert.equal(settleDue(xmas[0], T("2026-12-28T14:30:05Z")), true);
  assert.equal(settleDue({ ...xmas[0], status: "Settled" }, T("2026-12-28T15:00:00Z")), false);
  assert.equal(voidAfterS(xmas[0]), T("2026-12-31T14:30:00Z") / 1000);
});

test("relay blackouts cover the timed open and Monday's settle", () => {
  const b = blackouts(T("2026-12-24T12:00:00Z"));
  const inAny = (iso: string) => b.some(([a, z]) => T(iso) / 1000 >= a && T(iso) / 1000 <= z);
  assert.ok(inAny("2026-12-24T17:45:00Z"));
  assert.ok(inAny("2026-12-24T18:05:00Z"));
  assert.ok(inAny("2026-12-28T14:35:00Z"));
  assert.ok(!inAny("2026-12-26T12:00:00Z"));
});

test("bot rotation changes every cadence slot", () => {
  const s = T("2026-12-25T21:00:00Z") / 1000;
  assert.notEqual(botTurn(s, 1800), botTurn(s + 1800, 1800));
  assert.equal(botTurn(s, 1800), botTurn(s + 1799 - (s % 1800), 1800));
});

test("no saved reference on a fresh clone", () => {
  assert.equal(archivedReference("ZZZZ", us("2026-12-24T17:59:59.800Z")), undefined);
});

test("live:check alerts when Pyth rejects the key, in any phase; no key only matters inside a weekend", () => {
  const hb = (iso: string) => ({ heartbeat: new Date(T(iso) - 60_000).toISOString() });
  const between = T("2026-12-23T12:00:00Z");
  assert.deepEqual(liveProblems(between, [], { ...hb("2026-12-23T12:00:00Z"), keyOk: true }).problems, []);
  assert.deepEqual(liveProblems(between, [], { ...hb("2026-12-23T12:00:00Z"), keyOk: null }).problems, []);
  const dead = liveProblems(between, [], { ...hb("2026-12-23T12:00:00Z"), keyOk: false }).problems;
  assert.equal(dead.length, 1);
  assert.match(dead[0], /Pyth rejected the key/);
  // trading with a dead key: the alert is raised even though nothing else looks wrong yet
  assert.match(liveProblems(T("2026-12-25T21:00:00Z"), xmas, { ...hb("2026-12-25T21:00:00Z"), keyOk: false }).problems.join(), /Pyth rejected/);
  assert.match(liveProblems(T("2026-12-25T21:00:00Z"), xmas, { ...hb("2026-12-25T21:00:00Z"), keyOk: null }).problems.join(), /no Pyth key configured during phase trading/);
  // Monday, key rejected: one key alert (the unsettled-market alert stays tied to a working key)
  const mon = liveProblems(T("2026-12-28T15:10:00Z"), xmas, { ...hb("2026-12-28T15:10:00Z"), keyOk: false });
  assert.equal(mon.phase, "awaiting-pyth");
  assert.deepEqual(mon.problems.map((p) => p.slice(0, 20)), ["Pyth rejected the ke"]);
  assert.equal(liveProblems(T("2026-12-28T15:10:00Z"), xmas, { ...hb("2026-12-28T15:10:00Z"), keyOk: true }).problems.length, 3);
});

test("guard v2 (Blend: prices older than 24 h are refused) refreshes hourly in every session, v1 only when asked", () => {
  assert.equal(guardRefreshEveryS(T("2026-12-23T15:00:00Z"), 60), 3570);
  assert.equal(guardRefreshEveryS(T("2026-12-23T20:30:00Z"), 60), 3570);
  assert.equal(guardRefreshEveryS(T("2026-12-23T15:00:00Z"), 0), undefined);
  assert.equal(guardRefreshEveryS(T("2026-12-23T22:00:00Z"), 60), undefined); // after the close
  assert.equal(guardRefreshEveryS(T("2026-12-24T17:50:00Z"), 60), 270);       // Thursday pre-close: the weekend reference
  assert.equal(guardRefreshEveryS(T("2026-12-25T15:00:00Z"), 60), undefined); // Christmas: closed (the v2 closure serves marks)
  // worst overnight age with hourly in-session refreshes: from the last pre-close refresh to the next session's first tick
  const worstH = (T("2026-12-23T14:35:40Z") - T("2026-12-22T20:56:00Z")) / 3_600_000;
  assert.ok(worstH < 24);
});

test("guard snapshots: never of a mark from before the window; heartbeat every 45 min; a changed mark after min_interval", () => {
  const S = (iso: string) => BigInt(T(iso) / 1000);
  const win = S("2026-12-24T18:00:00Z"); // the Christmas closure joins the weekend window
  const o = { everyS: 45 * 60 - 30, minIntervalS: 300 };
  const now = T("2026-12-24T18:00:40Z");
  // Thu 18:00:40, this weekend's markets not created yet: Bell's lastprice is last Monday's settled open
  const monday = { price: 4_000_000_000n, timestamp: S("2026-12-21T14:30:00Z") };
  const d = markDecision(now, win, undefined, monday, o);
  assert.equal(d.refresh, false);
  assert.equal(d.stale, true);
  assert.match(d.why, /predates the window/);
  // also when an old snapshot is in place, and a mark one second before the window start
  assert.equal(markDecision(now, win, { price: 1n, timestamp: S("2026-12-21T12:00:00Z"), window: S("2026-12-18T21:00:00Z") }, monday, o).refresh, false);
  assert.equal(markDecision(now, win, undefined, { price: 1n, timestamp: win - 1n }, o).refresh, false);
  // the market exists (mark stamped at creation): first snapshot of the window
  const mark = { price: 4_100_000_000n, timestamp: S("2026-12-24T18:00:06Z") };
  assert.deepEqual(markDecision(now, win, undefined, mark, o), { refresh: true, why: "no snapshot in this window" });
  assert.equal(markDecision(now, win, { price: 1n, timestamp: win - 60n, window: win - 86_400n }, mark, o).refresh, true);
  // same price as the snapshot: only the heartbeat (the guard serves a snapshot for 1 h)
  const snap = (iso: string, price = mark.price) => ({ price, timestamp: S(iso), window: win });
  const at = T("2026-12-26T12:00:00Z");
  assert.equal(markDecision(at, win, snap("2026-12-26T11:20:00Z"), mark, o).refresh, false);
  assert.equal(markDecision(at, win, snap("2026-12-26T11:15:30Z"), mark, o).refresh, true);
  // the mark moved, a step was capped, or an outsider snapshotted a pushed mark (buy, refresh_mark, sell in one tx):
  // refresh as soon as min_interval allows, not 45 min later
  const pushed = snap("2026-12-26T11:55:00Z", (mark.price * 103n) / 100n);
  assert.equal(markDecision(at, win, pushed, mark, o).refresh, true);
  assert.equal(markDecision(at, win, snap("2026-12-26T11:56:00Z", pushed.price), mark, o).refresh, false); // 4 min: TooSoon
  // no published mark: the old rule (the contract answers MarkUnavailable)
  assert.equal(markDecision(at, win, undefined, undefined, o).refresh, true);
  assert.equal(markDecision(at, win, snap("2026-12-26T11:55:00Z"), undefined, o).refresh, false);
});

test("Guard v2.1 TWAP snapshot vs a stable spot: refreshes at most once per min_interval, and stops once the average reaches the spot", () => {
  const S = (iso: string) => BigInt(T(iso) / 1000);
  const win = S("2026-12-24T18:00:00Z");
  const o = { everyS: 45 * 60 - 30, minIntervalS: 300 };
  const spot = { price: 4_100_000_000n, timestamp: S("2026-12-26T11:58:00Z") }; // a trade 2 min before the snapshot
  // the stored TWAP still lags the spot: a 2-tick-per-5-min runner refreshes only once min_interval has passed
  let snap = { price: 4_090_000_000n, timestamp: S("2026-12-26T12:00:00Z"), window: win };
  let n = 0;
  for (let t = T("2026-12-26T12:00:00Z"); t <= T("2026-12-26T13:00:00Z"); t += 150_000) {
    const d = markDecision(t, win, snap, spot, o);
    if (!d.refresh) continue;
    n++;
    assert.ok(t / 1000 - Number(snap.timestamp) >= o.minIntervalS);
    // after the spot has been in force for mark_twap seconds the guard stores it exactly
    snap = { price: t / 1000 - Number(spot.timestamp) >= 300 ? spot.price : (snap.price + spot.price) / 2n, timestamp: BigInt(t / 1000), window: win };
  }
  assert.equal(n, 2); // 12:05 (min_interval; the average then equals the spot) and the 44.5-min heartbeat at 12:50
});

test("refresh_mark MarkUnavailable (Guard v2.1 TWAP): quiet for mark_twap after a market is created, alert if it persists", () => {
  const S = (iso: string) => BigInt(T(iso) / 1000);
  const close = T("2026-12-24T18:00:00.200Z");
  const created = Number(S("2026-12-24T18:00:06Z"));
  const at = (iso: string) => ({ nowMs: T(iso), sinceCloseMs: T(iso) - close });
  // 2 min after creation: expected, logged
  let x = at("2026-12-24T18:02:06Z");
  assert.equal(markUnavailableVerdict(x.nowMs, { twapS: 300, srcTs: BigInt(created), createdS: created, sinceCloseMs: x.sinceCloseMs }).quiet, true);
  // 6 min after creation, newest mark 1 min old (a bot trade), soon after the close: still quiet
  x = at("2026-12-24T18:06:06Z");
  assert.equal(markUnavailableVerdict(x.nowMs, { twapS: 300, srcTs: S("2026-12-24T18:05:06Z"), createdS: created, sinceCloseMs: x.sinceCloseMs }).quiet, true);
  // 6 min after creation with an old mark: the history should cover the period, an error but not yet an alert
  const v = markUnavailableVerdict(x.nowMs, { twapS: 300, srcTs: BigInt(created), createdS: created, sinceCloseMs: x.sinceCloseMs });
  assert.deepEqual([v.quiet, v.alert], [false, false]);
  // 40 min after the close, newest mark 1 min old: it persists, alert
  x = at("2026-12-24T18:40:00Z");
  const late = markUnavailableVerdict(x.nowMs, { twapS: 300, srcTs: S("2026-12-24T18:39:00Z"), createdS: created, sinceCloseMs: x.sinceCloseMs });
  assert.deepEqual([late.quiet, late.alert], [false, true]);
  // a market (re)created late is still in its first mark_twap: quiet (the open's own alert covers the lateness)
  assert.equal(markUnavailableVerdict(x.nowMs, { twapS: 300, createdS: Number(S("2026-12-24T18:38:00Z")), sinceCloseMs: x.sinceCloseMs }).quiet, true);
  // a longer mark_twap read from the guard widens the quiet period; outside a gap: an error, never an alert
  assert.equal(markUnavailableVerdict(T("2026-12-24T18:10:06Z"), { twapS: 900, createdS: created }).quiet, true);
  assert.deepEqual(markUnavailableVerdict(T("2026-12-24T19:00:00Z"), { twapS: 300, createdS: created }), { quiet: false, alert: false, why: "history does not cover mark_twap" });
});
