// Settle (fresh open, stale open -> settle_late with the 09:35 fallback, v2 contracts), claim, withdraw and the
// idempotent open, against a fake chain and a fake Pyth. Messages are SYNTHETIC (local test signer, fake round
// prices) at 2031 timestamps, so they can never be mistaken for, or overwrite, a real archived Pyth message.
import { after, afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { FEEDS, LIVE_FIXTURES_DIR, registerKeypair } from "../src/config.ts";
import { PythRecord, resetPythKeyPreference } from "../src/pyth.ts";
import { TestSigner, encodePayload } from "../src/synthetic.ts";
import { Market, WeekendBell } from "../src/wb.ts";
import {
  FALLBACK_DELAY_US, archivedReference, claimAll, cmdClaim, cmdOpenWeekend, cmdSettle, cmdWithdraw, depositFor, isFresh, priceAgeUs,
  settleMany, settleOne,
} from "../src/commands/weekend.ts";

const T = (iso: string) => Date.parse(iso);
const us = (iso: string) => BigInt(T(iso)) * 1000n;
const keys = Object.fromEntries(["wb-admin", "wb-funder", "wb-alice", "wb-bob", "wb-carol"].map((n) => [n, Keypair.random()]));
for (const [n, kp] of Object.entries(keys)) registerKeypair(n, kp);

// ---------------------------------------------------------------- synthetic Pyth messages
const signer = new TestSigner();
/** A synthetic signed message for a real feed id (the keeper only parses it; the fake chain never verifies it). */
function msg(symbol: string, tsUs: bigint, dollars: number, o: { session?: number; staleMs?: number; noFut?: boolean } = {}): PythRecord {
  const price = BigInt(Math.round(dollars * 100));
  const payload = encodePayload(tsUs, {
    feedId: 1435, price, bestBidPrice: price - 1n, bestAskPrice: price + 1n, exponent: -2, publisherCount: 9,
    marketSession: o.session ?? 0, feedUpdateTimestamp: o.noFut ? null : tsUs - BigInt(o.staleMs ?? 0) * 1000n, confidence: 1n,
  });
  return { symbol, feed_id: 1435, kind: "test", timestamp_us: Number(tsUs), channel: "fixed_rate@200ms", properties: [], parsed: {}, payload_hex: signer.sign(payload).toString("hex") };
}

/** Fake Pyth: answers /v1/price by exact timestamp from `pyth`, 404 otherwise. Records what it served. */
let pyth: Map<string, PythRecord>;
const serve = (...recs: PythRecord[]) => { for (const r of recs) pyth.set(`${r.symbol}@${r.timestamp_us}`, r); };
const served: PythRecord[] = [];
function fakePyth() {
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body)) as { timestamp?: number; priceFeedIds: number[] };
    const symbol = Object.keys(FEEDS).find((k) => FEEDS[k] === b.priceFeedIds[0])!;
    const rec = pyth.get(`${symbol}@${b.timestamp}`);
    if (!rec) return new Response("not found", { status: 404 });
    served.push(rec);
    return new Response(JSON.stringify({ leEcdsa: { encoding: "hex", data: rec.payload_hex } }), { status: 200 });
  });
}

// saveLive writes what it fetched to fixtures/pyth/live (gitignored): remove exactly the synthetic files we caused
const scratch = mkdtempSync(join(tmpdir(), "wb-settle-"));
after(() => {
  for (const r of served) {
    const f = join(LIVE_FIXTURES_DIR, `${r.symbol}_${r.timestamp_us}.json`);
    if (existsSync(f) && JSON.parse(readFileSync(f, "utf8")).payload_hex === r.payload_hex) rmSync(f);
  }
  rmSync(scratch, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the fake chain
// Fri 14 Mar 2031 close (16:00 EDT) -> Mon 17 Mar 2031 09:30 EDT
const REF = us("2031-03-14T19:59:59.800Z");
const OPEN = us("2031-03-17T13:30:00Z");
const CLOSE = BigInt(T("2031-03-16T22:00:00Z") / 1000);
/** Each test that reads the archive gets its own open timestamp: saved messages persist across tests. */
const openAt = (k: number) => OPEN + BigInt(k) * 1000n;

function market(id: number, symbol: string, extra: Partial<Market> = {}): Market {
  return {
    id, symbol, feed_id: 1435, funder: keys["wb-funder"].publicKey(), ref_ts_us: REF, ref_price: 40_000n, exponent: -2,
    open_ts_us: OPEN, close_ts: CLOSE, b: 1n, fee_bps: 100, edges_bps: [-50, 0, 50], prior_bps: [2500, 2500, 2500, 2500],
    shares: [0n, 0n, 0n, 0n], collateral: 0n, fees: 0n, deposit: 0n, status: "Open", open_price: 0n, winning: 0, replay: false,
    created_at: 0n, last_trade_ts: 0n, ...extra,
  };
}

let markets: Market[];
let calls: string[];
let positions: Record<string, bigint[]>; // "<id>:<G>" -> shares
let fail: Record<string, Error>; // method -> error to throw
const tx = (value: unknown = 0) => ({ hash: "fake", value });

beforeEach(() => {
  mock.restoreAll();
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
  mock.method(console, "warn", () => {});
  markets = []; calls = []; positions = {}; fail = {}; pyth = new Map();
  process.env.PYTH_API_KEY = "test-key-not-real";
  resetPythKeyPreference();
  fakePyth();
  const wb = WeekendBell.prototype;
  const guard = (name: string) => { calls.push(name); if (fail[name]) throw fail[name]; };
  mock.method(wb, "marketCount", async () => markets.length);
  mock.method(wb, "getMarket", async (id: number) => { if (!markets[id]) throw new Error("contract error #1 NotFound"); return structuredClone(markets[id]); });
  mock.method(wb, "settle", async (_kp: Keypair, id: number, hex: string) => {
    guard(`settle #${id} ${hex.slice(-8)}`);
    Object.assign(markets[id], { status: "Settled", winning: 2, open_price: 40_010n });
    return tx(2);
  });
  mock.method(wb, "settleLate", async (_kp: Keypair, id: number, a: string, b: string) => {
    guard("settleLate");
    calls.push(`settleLate #${id} ${a.slice(-8)} ${b.slice(-8)}`);
    Object.assign(markets[id], { status: "Settled", winning: 1, open_price: 39_990n });
    return tx(1);
  });
  mock.method(wb, "position", async (id: number, g: string) => positions[`${id}:${g}`] ?? [0n, 0n, 0n, 0n]);
  mock.method(wb, "claim", async (kp: Keypair, id: number) => { guard(`claim #${id} ${kp.publicKey().slice(0, 4)}`); return tx(10n); });
  mock.method(wb, "refund", async (kp: Keypair, id: number) => { guard(`refund #${id} ${kp.publicKey().slice(0, 4)}`); return tx(5n); });
  mock.method(wb, "withdrawFunder", async (_kp: Keypair, id: number) => { guard(`withdraw #${id}`); return tx(1n); });
  mock.method(wb, "withdrawable", async () => (fail.owed ? 0n : 3n));
  mock.method(wb, "simulateCreate", async () => { calls.push("simulateCreate"); return { minResourceFee: "1" }; });
  mock.method(wb, "createMarket", async (p: { symbol: string }) => {
    guard(`create ${p.symbol}`);
    markets.push(market(markets.length, p.symbol));
    return tx(markets.length - 1);
  });
});
afterEach(() => {
  process.exitCode = 0; // settleMany / claimAll flag failures on the exit code; the test runner must not inherit it
  delete process.env.PYTH_API_KEY;
  mock.timers.reset();
});

const wb = () => new WeekendBell("CFAKE");
const tail = (r: PythRecord) => r.payload_hex.slice(-8);

// ---------------------------------------------------------------- freshness
test("price age: fresh within 1 s of the message, stale beyond, unknown without feedUpdateTimestamp", () => {
  assert.equal(priceAgeUs(msg("TSLA", OPEN, 400)), 0n);
  assert.equal(isFresh(msg("TSLA", OPEN, 400, { staleMs: 1000 })), true);
  assert.equal(isFresh(msg("TSLA", OPEN, 400, { staleMs: 1200 })), false);
  assert.equal(priceAgeUs(msg("TSLA", OPEN, 400, { noFut: true })), null);
  assert.equal(isFresh(msg("TSLA", OPEN, 400, { noFut: true })), false);
  assert.equal(Math.round(depositFor(300)), 1382);
});

// ---------------------------------------------------------------- settle
test("a fresh 09:30:00.000 message settles with settle(), fetched from Pyth and saved", async () => {
  markets = [market(0, "TSLA")];
  const open = msg("TSLA", OPEN, 400.1);
  serve(open);
  const r = await settleOne(wb(), 0);
  assert.equal(r?.value, 2);
  assert.deepEqual(calls, [`settle #0 ${tail(open)}`]);
  assert.equal(markets[0].status, "Settled");
  assert.ok(existsSync(join(LIVE_FIXTURES_DIR, `TSLA_${OPEN}.json`)));
  // already settled: nothing is sent
  calls = [];
  assert.equal(await settleOne(wb(), 0), undefined);
  assert.deepEqual(calls, []);
});

test("a stale open goes to settle_late with the fresh message at open + 5 min", async () => {
  const o = openAt(1);
  markets = [market(0, "TSLA", { open_ts_us: o })];
  const stale = msg("TSLA", o, 400, { staleMs: 4000 });
  const fb = msg("TSLA", o + FALLBACK_DELAY_US, 399.9);
  serve(fb);
  await settleOne(wb(), 0, { openRec: stale });
  assert.deepEqual(calls.filter((c) => c.startsWith("settleLate #")), [`settleLate #0 ${tail(stale)} ${tail(fb)}`]);
  assert.equal(markets[0].winning, 1);
});

test("stale open on a v2 contract (no settle_late): falls back to settle with the 09:30 message", async () => {
  markets = [market(0, "TSLA")];
  const stale = msg("TSLA", OPEN, 400, { staleMs: 4000 });
  const fb = msg("TSLA", OPEN + FALLBACK_DELAY_US, 399.9);
  fail.settleLate = new Error("HostError: function settle_late non-existent");
  await settleOne(wb(), 0, { openRec: stale, fallbackRec: fb });
  assert.deepEqual(calls, ["settleLate", `settle #0 ${tail(stale)}`]);
});

test("settle_late errors other than a missing function are not swallowed", async () => {
  markets = [market(0, "TSLA")];
  fail.settleLate = new Error("contract error #21 StaleFallback");
  await assert.rejects(settleOne(wb(), 0, { openRec: msg("TSLA", OPEN, 400, { staleMs: 4000 }), fallbackRec: msg("TSLA", OPEN, 1) }), /StaleFallback/);
  assert.equal(markets[0].status, "Open");
});

test("a stale fallback cannot settle (void after 72 h); a missing message is reported", async () => {
  const [o2, o3] = [openAt(2), openAt(3)];
  markets = [market(0, "TSLA", { open_ts_us: o2 }), market(1, "TSLA", { open_ts_us: o3 })];
  serve(msg("TSLA", o2 + FALLBACK_DELAY_US, 399, { staleMs: 9000 }));
  await assert.rejects(settleOne(wb(), 0, { openRec: msg("TSLA", o2, 400, { staleMs: 4000 }) }), /fallback message is stale too/);
  pyth.clear();
  await assert.rejects(settleOne(wb(), 1, { openRec: msg("TSLA", o3, 400, { staleMs: 4000 }) }), /no message at open \+ 5 min/);
  await assert.rejects(settleOne(wb(), 1), /Pyth has no message at/);
  assert.deepEqual(calls, []);
});

test("an open message from a file, without feedUpdateTimestamp or outside the regular session, is still submitted (the contract decides)", async () => {
  markets = [market(0, "TSLA")];
  const rec = msg("TSLA", OPEN, 400, { noFut: true, session: 1 });
  const file = join(scratch, "open.json");
  writeFileSync(file, JSON.stringify(rec));
  await settleOne(wb(), 0, { payloadFile: file });
  assert.deepEqual(calls, [`settle #0 ${tail(rec)}`]);
});

test("settleMany: one failure never stops the others; a missing key fails at once without retries", async () => {
  const o = openAt(4);
  markets = ["TSLA", "QQQ", "VOO"].map((s, i) => market(i, s, { open_ts_us: o }));
  const open = msg("QQQ", o, 401);
  serve(msg("TSLA", o, 400), open, msg("VOO", o, 400));
  fail[`settle #1 ${tail(open)}`] = new Error("rpc 503");
  const failed = await settleMany(wb(), [0, 3, 1], { tries: 2, gapS: 0 });
  assert.deepEqual(failed.map((f) => f.id), [3, 1]);
  assert.match(failed[0].error, /NotFound/);
  assert.equal(calls.filter((c) => c.startsWith("settle #1")).length, 2); // retried once
  assert.deepEqual(markets.map((m) => m.status), ["Settled", "Open", "Open"]);

  delete process.env.PYTH_API_KEY;
  const t0 = Date.now();
  const noKey = await settleMany(wb(), [2], { tries: 5, gapS: 30 });
  assert.match(noKey[0].error, /PYTH_API_KEY is not set/);
  assert.ok(Date.now() - t0 < 5_000, "no 30 s retry gap without a key");
});

test("settle command: settles every due market, lists the ones not due, and flags failures", async () => {
  mock.timers.enable({ apis: ["Date"], now: T("2031-03-17T14:00:00Z") });
  markets = [market(0, "TSLA"), market(1, "QQQ", { open_ts_us: us("2031-03-24T13:30:00Z") }), market(2, "VOO", { status: "Settled" })];
  serve(msg("TSLA", OPEN, 400));
  await cmdSettle(["--tries", "1"]);
  assert.deepEqual(markets.map((m) => m.status), ["Settled", "Open", "Settled"]);
  assert.equal(process.exitCode ?? 0, 0);
  markets = [market(0, "TSLA", { status: "Settled" })];
  calls = [];
  await cmdSettle([]); // nothing to settle
  assert.deepEqual(calls, []);
  markets = [market(0, "TSLA", { open_ts_us: openAt(5) })];
  pyth.clear();
  await cmdSettle(["0", "--tries", "1"]);
  assert.equal(process.exitCode, 1);
});

// ---------------------------------------------------------------- claim / withdraw
test("claimAll: winners claim, voided holders are refunded, empty wallets are skipped, the funder withdraws", async () => {
  const a = keys["wb-alice"].publicKey(), b = keys["wb-bob"].publicKey();
  markets = [market(0, "TSLA", { status: "Settled", winning: 2 }), market(1, "QQQ", { status: "Voided" })];
  positions[`0:${a}`] = [0n, 0n, 4n, 0n];
  positions[`0:${b}`] = [4n, 0n, 0n, 0n]; // lost: nothing to claim
  positions[`1:${b}`] = [0n, 1n, 0n, 0n];
  await claimAll(wb(), 0);
  await claimAll(wb(), 1);
  assert.deepEqual(calls, [`claim #0 ${a.slice(0, 4)}`, "withdraw #0", `refund #1 ${b.slice(0, 4)}`, "withdraw #1"]);
  assert.equal(process.exitCode ?? 0, 0);

  // a failed claim is flagged; a failed withdraw (nothing owed) is only logged
  calls = [];
  fail[`claim #0 ${a.slice(0, 4)}`] = new Error("contract error #12 NothingToClaim");
  fail["withdraw #0"] = new Error("contract error #12 NothingToClaim");
  await claimAll(wb(), 0);
  assert.equal(process.exitCode, 1);
});

test("claim --all skips open, replay and fully paid markets; withdraw needs ids", async () => {
  const a = keys["wb-alice"].publicKey();
  markets = [market(0, "TSLA", { status: "Settled", winning: 2 }), market(1, "QQQ"), market(2, "VOO", { status: "Settled", replay: true })];
  positions[`0:${a}`] = [0n, 0n, 4n, 0n];
  await cmdClaim(["--all"]);
  assert.deepEqual(calls, [`claim #0 ${a.slice(0, 4)}`, "withdraw #0"]);
  calls = [];
  fail.owed = new Error("nothing owed");
  positions = {};
  await cmdClaim(["--all"]);
  assert.deepEqual(calls, []);
  await cmdClaim(["1"]);
  assert.deepEqual(calls, ["withdraw #1"]);
  await assert.rejects(cmdClaim([]), /usage: claim/);
  calls = [];
  await cmdWithdraw(["0", "1"]);
  assert.deepEqual(calls, ["withdraw #0", "withdraw #1"]);
  await assert.rejects(cmdWithdraw([]), /usage: withdraw/);
});

// ---------------------------------------------------------------- open
test("open-weekend: the reference steps back past an unusable message, markets open once, a re-run skips them", async () => {
  mock.timers.enable({ apis: ["Date"], now: T("2031-03-14T20:00:10Z") });
  // TSLA: the exact close message is post-market, the one 200 ms earlier is usable; QQQ: no message at all
  serve(msg("TSLA", REF, 400, { session: 2 }));
  serve(msg("TSLA", REF - 200_000n, 400));
  const dry = await cmdOpenWeekend(["--symbols", "TSLA", "--ref-ts", "2031-03-14", "--dry-run"]);
  assert.deepEqual(dry.failed, []);
  assert.equal(dry.results[0].dryRun, true);
  assert.deepEqual(calls, ["simulateCreate"]);
  // the reference fetched by the dry run is saved, so the real open (and a later one without a key) reuses it
  assert.equal(archivedReference("TSLA", REF)?.steppedBackMs, 200);

  calls = [];
  const real = await cmdOpenWeekend(["--symbols", "TSLA,QQQ", "--ref-ts", "2031-03-14"]);
  assert.deepEqual(real.results.map((r) => `${r.symbol}:${r.id}:${r.existed}`), ["TSLA:0:false"]);
  assert.deepEqual(real.failed.map((f) => f.symbol), ["QQQ"]);
  assert.match(real.failed[0].error, /no regular-session reference/);
  assert.equal(process.exitCode, 1);
  assert.equal(markets[0].open_ts_us, OPEN);

  calls = [];
  const again = await cmdOpenWeekend(["--symbols", "TSLA", "--ref-ts", "2031-03-14"]);
  assert.deepEqual(again.results.map((r) => r.existed), [true]);
  assert.deepEqual(calls, []);
});

test("open-weekend refuses a live market that breaks the time rules or closes in the past", async () => {
  mock.timers.enable({ apis: ["Date"], now: T("2031-03-17T00:00:00Z") }); // after Sunday's close
  await assert.rejects(cmdOpenWeekend(["--symbols", "TSLA", "--ref-ts", "2031-03-14"]), /live time rules|close_ts is in the past/);
  await assert.rejects(cmdOpenWeekend(["--symbols", "TSLA", "--ref-ts", "2031-03-14", "--close-ts", "2031-03-18T00:00:00Z"]), /live time rules/);
});
