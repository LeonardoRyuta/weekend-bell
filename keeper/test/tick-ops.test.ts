// liveTick's live-path steps on a fake chain with a fake Pyth: Monday settle and claim, the guard's Pyth refresh and
// refresh_mark scheduling, the open-if-missing step, the forecast log and the status file; plus live:status,
// live:check and the manual guard command. Messages are SYNTHETIC (local test signer) at 2031 timestamps.
// No network, no keys.
import { after, afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import type { Market } from "../src/wb.ts";
import type { PythRecord } from "../src/pyth.ts";

const dir = mkdtempSync(join(tmpdir(), "wb-tick-ops-"));
process.env.WB_LIVE_STATUS_FILE = join(dir, "live-status.json");
process.env.WB_FORECAST_FILE = join(dir, "forecast-log.json");
process.env.WB_LIVE_TOPUP = "false";
process.env.WB_LIVE_SYMBOLS = "TSLA,QQQ,VOO";
for (const k of ["PYTH_API_KEY", "PYTH_API_KEY_2", "WB_GUARD_WEEKDAY_REFRESH_MIN", "WB_LIVE_OPEN", "GITHUB_ACTIONS"]) delete process.env[k];

const { liveTick, cmdLiveStatus, cmdLiveCheck, cmdGuard, cmdLiveTick, noteFor, gapInfo } = await import("../src/commands/live.ts");
const { WeekendBell } = await import("../src/wb.ts");
const { WeekendGuard } = await import("../src/guard.ts");
const { FEEDS, LIVE_FIXTURES_DIR, registerKeypair } = await import("../src/config.ts");
const { resetPythKeyPreference } = await import("../src/pyth.ts");
const { TestSigner, encodePayload } = await import("../src/synthetic.ts");
const { scheduleFromRefDate } = await import("../src/time.ts");

const T = (iso: string) => Date.parse(iso);
const us = (iso: string) => BigInt(T(iso)) * 1000n;
const S = (iso: string) => BigInt(T(iso) / 1000);
const keys = Object.fromEntries(["wb-admin", "wb-funder", "wb-guard", "wb-alice", "wb-bob", "wb-carol"].map((n) => [n, Keypair.random()]));
for (const [n, kp] of Object.entries(keys)) registerKeypair(n, kp);

// Fri 4 Apr 2031 close (16:00 EDT) -> Mon 7 Apr 2031 09:30 EDT; trading closes Sun 6 Apr 18:00 EDT
const W = scheduleFromRefDate("2031-04-04");
const REF = us("2031-04-04T19:59:59.800Z");
const OPEN = us("2031-04-07T13:30:00Z");
const CLOSE = S("2031-04-06T22:00:00Z");

function market(id: number, symbol: string, extra: Partial<Market> = {}): Market {
  return {
    id, symbol, feed_id: FEEDS[symbol], funder: keys["wb-funder"].publicKey(), ref_ts_us: REF, ref_price: 40_000n, exponent: -2,
    open_ts_us: OPEN, close_ts: CLOSE, b: 1n, fee_bps: 100, edges_bps: [-50, 0, 50], prior_bps: [2500, 2500, 2500, 2500],
    shares: [0n, 0n, 0n, 0n], collateral: 0n, fees: 0n, deposit: 0n, status: "Open", open_price: 0n, winning: 0, replay: false,
    created_at: S("2031-04-04T20:00:10Z"), last_trade_ts: 0n, ...extra,
  };
}
const weekend = (extra: Partial<Market> = {}) => ["TSLA", "QQQ", "VOO"].map((s, i) => market(i, s, extra));

// ---------------------------------------------------------------- fake Pyth (synthetic messages only)
const signer = new TestSigner();
function msg(symbol: string, tsUs: bigint, dollars: number): PythRecord {
  const price = BigInt(Math.round(dollars * 100));
  const payload = encodePayload(tsUs, {
    feedId: FEEDS[symbol], price, bestBidPrice: price - 1n, bestAskPrice: price + 1n, exponent: -2, publisherCount: 9,
    marketSession: 0, feedUpdateTimestamp: tsUs, confidence: 1n,
  });
  return { symbol, feed_id: FEEDS[symbol], kind: "test", timestamp_us: Number(tsUs), channel: "fixed_rate@200ms", properties: [], parsed: {}, payload_hex: signer.sign(payload).toString("hex") };
}
let pyth: Map<string, PythRecord>;
let keyStatus: number; // what Pyth answers latest_price with (200, or 401 for a rejected key)
const served: PythRecord[] = [];
const serve = (...recs: PythRecord[]) => { for (const r of recs) pyth.set(`${r.symbol}@${r.timestamp_us}`, r); };

after(() => {
  for (const r of served) {
    const f = join(LIVE_FIXTURES_DIR, `${r.symbol}_${r.timestamp_us}.json`);
    if (existsSync(f) && JSON.parse(readFileSync(f, "utf8")).payload_hex === r.payload_hex) rmSync(f);
  }
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the fake chain
interface Chain {
  markets: Market[];
  writes: string[];
  window?: bigint;
  snap?: { timestamp: bigint; window: bigint; price?: bigint };
  src?: { price: bigint; timestamp: bigint }; // the mark the guard would read (default: 1, stamped a minute into the window)
  oldest?: bigint;
  markErr?: Error;
  owed: bigint;
  held: bigint[];
  verdict: string;
}
let chain: Chain;
const tx = (value: unknown = 0) => ({ hash: "fake", value });

beforeEach(() => {
  chain = { markets: [], writes: [], owed: 0n, held: [0n, 0n, 0n, 0n], verdict: "Weekend" };
  pyth = new Map();
  keyStatus = 200;
  mock.restoreAll();
  mock.timers.reset();
  for (const f of ["log", "error", "warn"] as const) mock.method(console, f, () => {});
  process.env.PYTH_API_KEY = "test-key-not-real";
  resetPythKeyPreference();
  mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/v1/latest_price")) {
      return keyStatus === 200 ? new Response(JSON.stringify({ leEcdsa: { data: "00" } }), { status: 200 }) : new Response("no", { status: keyStatus });
    }
    if (keyStatus !== 200) return new Response("no", { status: keyStatus });
    const b = JSON.parse(String(init?.body)) as { timestamp: number; priceFeedIds: number[] };
    const sym = Object.keys(FEEDS).find((k) => FEEDS[k] === b.priceFeedIds[0])!;
    const rec = pyth.get(`${sym}@${b.timestamp}`);
    if (!rec) return new Response("not found", { status: 404 });
    served.push(rec);
    return new Response(JSON.stringify({ leEcdsa: { encoding: "hex", data: rec.payload_hex } }), { status: 200 });
  });

  const wb = WeekendBell.prototype;
  mock.method(wb, "marketCount", async () => chain.markets.length);
  mock.method(wb, "getMarket", async (id: number) => structuredClone(chain.markets[id]));
  mock.method(wb, "prices", async (sym: string) => [{ price: 4_000_000_000n, timestamp: S("2031-04-05T12:00:00Z") }].filter(() => sym === "TSLA"));
  mock.method(wb, "impliedOpen", async () => 4_010_000_000n);
  mock.method(wb, "withdrawable", async () => chain.owed);
  mock.method(wb, "position", async () => chain.held);
  mock.method(wb, "settle", async (_kp: Keypair, id: number) => {
    chain.writes.push(`settle #${id}`);
    Object.assign(chain.markets[id], { status: "Settled", winning: 2 });
    return tx(2);
  });
  mock.method(wb, "claim", async (kp: Keypair, id: number) => { chain.writes.push(`claim #${id} ${kp === keys["wb-alice"] ? "alice" : "?"}`); return tx(1n); });
  mock.method(wb, "withdrawFunder", async (_kp: Keypair, id: number) => { chain.writes.push(`withdraw #${id}`); chain.owed = 0n; return tx(1n); });
  mock.method(wb, "createMarket", async (p: { symbol: string; refTsUs: bigint; openTsUs: bigint; closeTs: bigint }) => {
    chain.writes.push(`create ${p.symbol}`);
    chain.markets.push(market(chain.markets.length, p.symbol, { ref_ts_us: p.refTsUs, open_ts_us: p.openTsUs, close_ts: p.closeTs }));
    return tx(chain.markets.length - 1);
  });
  mock.method(wb, "lastprice", async () => undefined);
  for (const name of ["buy", "sell", "settleLate", "refund", "voidMarket"] as const) {
    mock.method(wb, name, async () => { chain.writes.push(name); throw new Error(`unexpected ${name}`); });
  }
  const g = WeekendGuard.prototype;
  mock.method(g, "weekendWindow", async () => chain.window);
  mock.method(g, "markSnapshot", async () => chain.snap && { price: 1n, raw: 1n, source_ts: 0n, ...chain.snap });
  mock.method(g, "markSource", async () => chain.src ?? (chain.window && { price: 1n, timestamp: chain.window + 60n }));
  mock.method(g, "quote", async () => ({ verdict: chain.verdict }));
  mock.method(g, "pythPrice", async () => chain.oldest && { price: 1n, timestamp: chain.oldest, ts_us: 0n, publishers: 9 });
  mock.method(g, "oldestPythTs", async () => chain.oldest);
  mock.method(g, "refreshPyth", async (_kp: Keypair, dry: boolean) => { chain.writes.push(`refreshPyth${dry ? " (dry)" : ""}`); return { stored: 3, hash: "fake" }; });
  mock.method(g, "refreshMark", async (_kp: Keypair, token: string, dry: boolean) => {
    if (chain.markErr) throw chain.markErr;
    chain.writes.push(`refreshMark${dry ? " (dry)" : ""} ${token.slice(0, 4)}`);
    return { hash: "fake" };
  });
});
afterEach(() => { process.exitCode = 0; delete process.env.PYTH_API_KEY; });

const at = (iso: string) => { mock.timers.reset(); mock.timers.enable({ apis: ["Date"], now: T(iso) }); };
const statusFile = () => JSON.parse(readFileSync(process.env.WB_LIVE_STATUS_FILE!, "utf8"));
const only = (prefix: string) => chain.writes.filter((w) => w.startsWith(prefix));

// ---------------------------------------------------------------- Monday: settle, claim, status
test("Monday 09:40 ET with a working key: every market settles on Pyth's 09:30 message, bots claim, the funder withdraws", async () => {
  at("2031-04-07T13:40:00Z");
  chain.markets = weekend();
  chain.owed = 4n;
  chain.held = [0n, 0n, 5n, 0n]; // every bot holds the winning bucket
  serve(...["TSLA", "QQQ", "VOO"].map((s) => msg(s, OPEN, 400)));
  const { status, errors, alerts } = await liveTick({ noBots: true });
  assert.deepEqual(errors, []);
  assert.deepEqual(alerts, []);
  assert.deepEqual(only("settle"), ["settle #0", "settle #1", "settle #2"]);
  // Monday's first hour: the guards are put back on Pyth (none stored yet)
  assert.deepEqual(only("refreshPyth"), ["refreshPyth", "refreshPyth"]);
  assert.equal(only("claim #0").length, 3);
  assert.ok(chain.writes.includes("withdraw #0"));
  assert.equal(status.phase, "between");
  assert.equal(status.keyOk, true);
  assert.deepEqual(status.markets.map((m) => m.status), ["Settled", "Settled", "Settled"]);
  const f = statusFile();
  assert.equal(f.heartbeat, "2031-04-07T13:40:00.000Z");
  assert.equal(f.source, "pc");
  assert.equal(f.lastError, null);
  // the open messages were saved, so a second tick (key gone) has nothing left to do
  chain.writes = [];
  chain.held = [0n, 0n, 0n, 0n];
  delete process.env.PYTH_API_KEY;
  await liveTick({ noBots: true });
  assert.deepEqual(chain.writes, []);
});

test("an open message still missing 30+ min after the open, with a working key: the settle error is retried and alerted", async () => {
  at("2031-04-07T14:05:00Z");
  chain.markets = weekend({ open_ts_us: OPEN + 200_000n }); // nothing served for this timestamp
  chain.oldest = S("2031-04-07T14:00:00Z"); // guards fresh: no refresh
  const { status, errors, alerts } = await liveTick({ noBots: true });
  assert.equal(errors.length, 3);
  assert.match(errors[0], /^settle #0: Pyth has no message/);
  assert.equal(alerts.length, 3);
  assert.match(alerts[0], /settle #0 still failing 30\+ min after the open/);
  assert.deepEqual(chain.writes, []);
  assert.equal(status.phase, "settling");
  assert.match(statusFile().lastError, /settle #0/);
  assert.equal(statusFile().lastErrorAt, "2031-04-07T14:05:00.000Z");
});

test("a rejected key: awaiting Pyth; settle is only tried every other 5-minute slot", async () => {
  keyStatus = 401;
  chain.markets = weekend({ open_ts_us: OPEN + 400_000n }); // no saved open message for this timestamp
  at("2031-04-07T13:45:00Z"); // slot 13:45 is odd: skipped
  let r = await liveTick({ noBots: true });
  assert.equal(r.status.keyOk, false);
  assert.equal(r.status.phase, "awaiting-pyth");
  assert.equal(r.status.note, noteFor("awaiting-pyth", false));
  assert.deepEqual(r.errors, []);
  at("2031-04-07T13:50:00Z"); // even slot: tried, and fails on the rejected key
  r = await liveTick({ noBots: true });
  assert.equal(r.errors.length, 3);
  assert.match(r.errors[0], /every configured key was rejected/);
  assert.deepEqual(r.alerts, []); // only alerted while the key works
  assert.deepEqual(chain.writes, []);
});

// ---------------------------------------------------------------- guard scheduling
test("the last 20 min before the weekend close: the guards' Pyth price is refreshed when older than 270 s", async () => {
  at("2031-04-04T19:50:00Z");
  chain.oldest = S("2031-04-04T19:44:00Z"); // 6 min old
  await liveTick({ noBots: true, noOpen: true });
  assert.deepEqual(only("refreshPyth"), ["refreshPyth", "refreshPyth"]);
  chain.writes = [];
  chain.oldest = S("2031-04-04T19:48:00Z"); // 2 min old: fresh
  await liveTick({ noBots: true, noOpen: true });
  assert.deepEqual(only("refreshPyth"), []);
  // mid-week, v1 off and v2 hourly: only v2 refreshes
  at("2031-04-02T15:00:00Z");
  chain.oldest = S("2031-04-02T13:00:00Z");
  await liveTick({ noBots: true, noOpen: true });
  assert.deepEqual(only("refreshPyth"), ["refreshPyth"]);
  // no key: never
  chain.writes = [];
  delete process.env.PYTH_API_KEY;
  at("2031-04-04T19:50:00Z");
  await liveTick({ noBots: true, noOpen: true });
  assert.deepEqual(only("refreshPyth"), []);
});

test("refresh_mark inside the weekend window: fresh snapshots are left alone, stale ones refreshed, TooSoon ignored, other guard errors named", async () => {
  at("2031-04-05T12:00:00Z");
  chain.markets = weekend();
  chain.window = S("2031-04-04T20:00:00Z");
  chain.snap = { timestamp: S("2031-04-05T11:50:00Z"), window: chain.window }; // 10 min old
  let r = await liveTick({ noBots: true });
  assert.deepEqual(only("refreshMark"), []);
  assert.equal(r.status.phase, "trading");
  assert.equal(r.status.guard?.window, true);
  assert.deepEqual(Object.values(r.status.guard?.verdicts ?? {}), ["Weekend", "Weekend", "Weekend"]);

  chain.snap = { timestamp: S("2031-04-05T11:00:00Z"), window: chain.window }; // an hour old
  await liveTick({ noBots: true });
  assert.equal(only("refreshMark").length, 6); // 3 tokens x 2 guards
  chain.writes = [];
  chain.snap = { timestamp: S("2031-04-05T11:55:00Z"), window: chain.window - 86_400n }; // last weekend's snapshot
  await liveTick({ noBots: true, dryRun: true });
  assert.equal(only("refreshMark (dry)").length, 6);

  chain.writes = [];
  chain.markErr = new Error("HostError: contract error Error(Contract, #11)");
  r = await liveTick({ noBots: true });
  assert.deepEqual(r.errors, []);
  chain.markErr = new Error("HostError: contract error Error(Contract, #12)");
  r = await liveTick({ noBots: true });
  assert.equal(r.errors.length, 6);
  assert.match(r.errors[0], /^guard refresh_mark wb\w+: guard error #12 MarkUnavailable$/);
  // outside the window nothing is attempted
  chain.window = undefined;
  chain.markErr = undefined;
  await liveTick({ noBots: true });
  assert.deepEqual(only("refreshMark"), []);
});

test("refresh_mark never snapshots a mark from before the window (last Monday's open); alerts 30 min after the close; re-snapshots a changed mark at min_interval", async () => {
  chain.window = S("2031-04-04T20:00:00Z");
  chain.src = { price: 4_000_000_000n, timestamp: S("2031-03-31T13:30:00Z") }; // last Monday's settled open
  // 10 s into the window, markets not open yet: nothing submitted, no error, no alert
  at("2031-04-04T20:00:10Z");
  let r = await liveTick({ noBots: true, noOpen: true });
  assert.deepEqual(only("refreshMark"), []);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.alerts, []);
  // 45 min later the markets exist but the mark is still from before the window: still skipped, now alerted
  chain.markets = weekend();
  at("2031-04-04T20:45:00Z");
  r = await liveTick({ noBots: true });
  assert.deepEqual(only("refreshMark"), []);
  assert.equal(r.alerts.length, 6); // 3 tokens x 2 guards
  assert.match(r.alerts[0], /^guard wbTSLA: skipped: the mark \(2031-03-31T13:30:00.000Z\) predates the window \(2031-04-04T20:00:00.000Z\), 45 min after the close$/);
  // the manual command applies the same rule
  await cmdGuard(["mark"]);
  assert.deepEqual(only("refreshMark"), []);

  // a mark from this window, same price as a 10-min-old snapshot: fresh; a different price: snapshot now
  chain.src = { price: 1n, timestamp: S("2031-04-05T11:40:00Z") };
  chain.snap = { timestamp: S("2031-04-05T11:50:00Z"), window: chain.window };
  at("2031-04-05T12:00:00Z");
  await liveTick({ noBots: true });
  assert.deepEqual(only("refreshMark"), []);
  chain.src = { price: 2n, timestamp: S("2031-04-05T11:58:00Z") };
  r = await liveTick({ noBots: true });
  assert.equal(only("refreshMark").length, 6);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.alerts, []);
});

// ---------------------------------------------------------------- open, forecast log
test("inside the gap with markets missing: the tick opens them from Pyth's reference, once; late opens are alerted", async () => {
  at("2031-04-04T20:30:00Z"); // 30 min after the close
  serve(...["TSLA", "QQQ", "VOO"].map((s) => msg(s, REF, 400)));
  const r = await liveTick({ noBots: true });
  assert.deepEqual(only("create"), ["create TSLA", "create QQQ", "create VOO"]);
  assert.match(r.alerts.join(), /open: TSLA,QQQ,VOO still missing 30 min after the close/);
  assert.equal(r.status.phase, "trading");
  assert.equal(r.status.current?.refDate, "2031-04-04");
  assert.deepEqual(r.status.markets.map((m) => m.symbol), ["TSLA", "QQQ", "VOO"]);
  chain.writes = [];
  const again = await liveTick({ noBots: true });
  assert.deepEqual(only("create"), []);
  assert.deepEqual(again.alerts, []);
  // the forecast log holds the deployment's markets and the implied_open sample
  const log = JSON.parse(readFileSync(process.env.WB_FORECAST_FILE!, "utf8"));
  const ms = log.deployments.testnet.markets;
  assert.deepEqual(ms.map((m: { symbol: string }) => m.symbol), ["TSLA", "QQQ", "VOO"]);
  assert.ok(ms.every((m: { points: unknown[] }) => m.points.length >= 1));
  assert.match(log.note, /no Pyth prices/);
});

test("no key and no saved reference: the open is skipped and nothing is alerted yet", async () => {
  delete process.env.PYTH_API_KEY;
  at("2031-04-11T20:05:00Z"); // a weekend with nothing saved
  const r = await liveTick({ noBots: true });
  assert.deepEqual(chain.writes, []);
  assert.deepEqual(r.alerts, []);
  assert.equal(r.status.phase, "opening");
  assert.equal(r.status.keyOk, null);
});

test("Sunday night after the close: markets show Closed; the note points to Monday's open", async () => {
  at("2031-04-07T02:00:00Z");
  chain.markets = weekend();
  const { status } = await liveTick({ noBots: true, dryRun: true });
  assert.equal(status.phase, "closed");
  assert.deepEqual(status.markets.map((m) => m.status), ["Closed", "Closed", "Closed"]);
  assert.equal(status.note, noteFor("closed", true));
  assert.deepEqual(status.nextOpen, gapInfo(scheduleFromRefDate("2031-04-11")));
  assert.equal(gapInfo(W).result, "2031-04-07T13:30:00.000Z");
});

// ---------------------------------------------------------------- read-only commands
test("live:status recomputes phase and markets from the chain; heartbeat, key state and the last error carry over", async () => {
  writeFileSync(process.env.WB_LIVE_STATUS_FILE!, JSON.stringify({ heartbeat: "2031-04-05T11:55:00.000Z", source: "github-actions", keyOk: true, lastError: "x", lastErrorAt: "y" }));
  at("2031-04-05T12:00:00Z");
  chain.markets = weekend();
  chain.window = S("2031-04-04T20:00:00Z");
  await cmdLiveStatus();
  const f = statusFile();
  assert.equal(f.phase, "trading");
  assert.equal(f.heartbeat, "2031-04-05T11:55:00.000Z");
  assert.equal(f.source, "github-actions");
  assert.equal(f.keyOk, true);
  assert.equal(f.lastError, "x");
  assert.equal(f.generatedAt, "2031-04-05T12:00:00.000Z");
  assert.equal(f.guard.window, true);
});

test("live:check passes when all is well and fails on a stale heartbeat or a refused guard price", async () => {
  at("2031-04-05T12:00:00Z");
  chain.markets = weekend();
  chain.window = S("2031-04-04T20:00:00Z");
  writeFileSync(process.env.WB_LIVE_STATUS_FILE!, JSON.stringify({ heartbeat: "2031-04-05T11:55:00.000Z", keyOk: true }));
  await cmdLiveCheck([]);
  assert.equal(process.exitCode ?? 0, 0);
  chain.verdict = "Diverged";
  writeFileSync(process.env.WB_LIVE_STATUS_FILE!, JSON.stringify({ heartbeat: "2031-04-05T08:00:00.000Z", keyOk: true }));
  const lines: string[] = [];
  mock.method(console, "log", (s: string) => lines.push(s));
  await cmdLiveCheck([]);
  assert.equal(process.exitCode, 1);
  assert.ok(lines.some((l) => /::error::runner heartbeat is 240 min old during phase trading/.test(l)));
  assert.ok(lines.some((l) => /::error::guard wbTSLA: Diverged inside the weekend window/.test(l)));
});

test("guard command: quote prints every token; mark reports guard errors; pyth refreshes; anything else is a usage error", async () => {
  at("2031-04-05T12:00:00Z");
  chain.window = S("2031-04-04T20:00:00Z");
  chain.oldest = S("2031-04-04T19:59:00Z");
  const lines: string[] = [];
  mock.method(console, "log", (s: string) => lines.push(s));
  await cmdGuard(["quote"]);
  assert.match(lines[0], /weekend window: yes \(since 2031-04-04T20:00:00.000Z\)/);
  assert.equal(lines.filter((l) => /^wb\w+: Weekend {2}pyth stored 2031-04-04T19:59:00.000Z \(reference valid until 2031-04-08/.test(l)).length, 3);
  await cmdGuard(["mark", "--dry-run", "--v2"]);
  assert.equal(only("refreshMark (dry)").length, 3);
  chain.markErr = new Error("HostError: contract error Error(Contract, #9)");
  await cmdGuard(["mark"]);
  assert.ok(lines.some((l) => /refresh_mark wb\w+: guard error #9 NotWeekend/.test(l)));
  assert.equal(process.exitCode, 1);
  await cmdGuard(["pyth"]);
  assert.deepEqual(only("refreshPyth"), ["refreshPyth"]);
  await assert.rejects(cmdGuard(["nope"]), /usage: guard/);
});

test("live:tick --blackouts prints the relay windows; an alert makes the command exit 2", async () => {
  at("2031-04-04T12:00:00Z");
  const lines: string[] = [];
  mock.method(console, "log", (s: string) => lines.push(s));
  await cmdLiveTick(["--blackouts"]);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\d+ \d+$/);
  at("2031-04-25T20:30:00Z"); // Pyth has no reference for this weekend: the open fails and is late
  await cmdLiveTick(["--no-bots"]);
  assert.equal(process.exitCode, 2);
});
