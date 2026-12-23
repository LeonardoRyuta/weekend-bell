// liveTick end to end against a fake chain: WeekendBell and WeekendGuard methods are replaced with an
// in-memory chain, the clock is mocked, and the status/forecast files go to a temp dir. No network, no keys.
import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import type { Market } from "../src/wb.ts";

// Module-level settings are read at import time, so set them before the dynamic imports below.
const dir = mkdtempSync(join(tmpdir(), "wb-tick-"));
process.env.WB_LIVE_STATUS_FILE = join(dir, "live-status.json");
process.env.WB_FORECAST_FILE = join(dir, "forecast-log.json");
process.env.WB_LIVE_TOPUP = "false";
process.env.WB_LIVE_SYMBOLS = "TSLA,QQQ,VOO";
for (const k of ["PYTH_API_KEY", "PYTH_API_KEY_2", "WB_GUARD_WEEKDAY_REFRESH_MIN"]) delete process.env[k];

const { liveTick } = await import("../src/commands/live.ts");
const { WeekendBell } = await import("../src/wb.ts");
const { WeekendGuard } = await import("../src/guard.ts");
const { registerKeypair } = await import("../src/config.ts");

after(() => rmSync(dir, { recursive: true, force: true }));

const T = (iso: string) => Date.parse(iso);
const us = (iso: string) => BigInt(T(iso)) * 1000n;
const keys = Object.fromEntries(["wb-admin", "wb-funder", "wb-guard", "wb-alice", "wb-bob", "wb-carol"].map((n) => [n, Keypair.random()]));
for (const [n, kp] of Object.entries(keys)) registerKeypair(n, kp);

/** Christmas gap markets: reference Thu 24 Dec 13:00 ET (early close), open Mon 28 Dec 09:30 ET. */
function xmas(symbol: string, id: number, extra: Partial<Market> = {}): Market {
  return {
    id, symbol, feed_id: 1, funder: keys["wb-funder"].publicKey(), ref_ts_us: us("2026-12-24T17:59:59.800Z"), ref_price: 1n, exponent: -2,
    open_ts_us: us("2026-12-28T14:30:00Z"), close_ts: BigInt(T("2026-12-27T23:00:00Z") / 1000), b: 1n, fee_bps: 100,
    edges_bps: [0], prior_bps: [5000, 5000], shares: [0n, 0n], collateral: 0n, fees: 0n, deposit: 0n,
    status: "Open", open_price: 0n, winning: 0, replay: false, created_at: 0n, last_trade_ts: 0n, ...extra,
  };
}

// ---------------------------------------------------------------- the fake chain
interface Chain {
  markets: Market[];
  writes: string[]; // every state-changing call, "method #id" / "method code"
  window?: bigint; // guard weekend window start, undefined outside it
  owed: bigint; // funder's withdrawable on every market
  failReads?: boolean;
}
let chain: Chain;
const tx = { hash: "fake", value: 0n };

beforeEach(() => {
  chain = { markets: [], writes: [], owed: 0n };
  mock.restoreAll();
  mock.timers.reset();
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
  const wb = WeekendBell.prototype;
  mock.method(wb, "marketCount", async () => { if (chain.failReads) throw new Error("rpc 503"); return chain.markets.length; });
  mock.method(wb, "getMarket", async (id: number) => structuredClone(chain.markets[id]));
  mock.method(wb, "prices", async () => []);
  mock.method(wb, "impliedOpen", async () => undefined);
  mock.method(wb, "withdrawable", async () => chain.owed);
  mock.method(wb, "position", async () => [0n, 0n]);
  mock.method(wb, "voidMarket", async (_kp: Keypair, id: number) => {
    chain.writes.push(`void #${id}`);
    chain.markets[id].status = "Voided";
    return tx;
  });
  mock.method(wb, "withdrawFunder", async (kp: Keypair, id: number) => {
    assert.equal(kp.publicKey(), keys["wb-funder"].publicKey());
    chain.writes.push(`withdraw #${id}`);
    chain.owed = 0n;
    return tx;
  });
  for (const name of ["createMarket", "buy", "sell", "settle", "settleLate", "claim", "refund"] as const) {
    mock.method(wb, name, async () => { chain.writes.push(name); throw new Error(`unexpected ${name}`); });
  }
  const g = WeekendGuard.prototype;
  mock.method(g, "weekendWindow", async () => chain.window);
  mock.method(g, "markSnapshot", async () => undefined);
  mock.method(g, "markSource", async () => chain.window && { price: 1n, timestamp: chain.window + 60n });
  mock.method(g, "quote", async () => ({ verdict: chain.window ? "Mark" : "StalePrice" }));
  mock.method(g, "oldestPythTs", async () => undefined);
  mock.method(g, "refreshPyth", async () => { chain.writes.push("refreshPyth"); throw new Error("unexpected refreshPyth"); });
  mock.method(g, "refreshMark", async (_kp: Keypair, token: string, dry: boolean) => {
    chain.writes.push(`refreshMark${dry ? " (dry)" : ""} ${token.slice(0, 4)}`);
    return { hash: "fake" };
  });
});

const at = (iso: string) => mock.timers.enable({ apis: ["Date"], now: T(iso) });
const readStatusFile = () => JSON.parse(readFileSync(process.env.WB_LIVE_STATUS_FILE!, "utf8"));

// ---------------------------------------------------------------- scenarios
test("Saturday of the Christmas gap, dry run: trading, no duplicate open, guard marks simulated, nothing submitted", async () => {
  at("2026-12-26T12:00:00Z");
  chain.markets = ["TSLA", "QQQ", "VOO"].map((s, i) => xmas(s, i));
  chain.window = BigInt(T("2026-12-24T18:00:00Z") / 1000);
  const { status, errors, alerts } = await liveTick({ dryRun: true });
  assert.deepEqual(errors, []);
  assert.deepEqual(alerts, []);
  assert.equal(status.phase, "trading");
  assert.deepEqual(status.markets.map((m) => `${m.symbol}#${m.id}:${m.status}`), ["TSLA#0:Open", "QQQ#1:Open", "VOO#2:Open"]);
  assert.equal(status.current?.refDate, "2026-12-24");
  assert.equal(status.keyOk, null);
  assert.equal(status.guard?.window, true);
  // all three markets exist, so no create_market; the only "writes" are dry-run guard snapshots
  assert.ok(chain.writes.length > 0);
  assert.ok(chain.writes.every((w) => w.startsWith("refreshMark (dry)")), chain.writes.join(", "));
});

test("Monday after the open with no Pyth key and no saved open message: awaiting-pyth, settle not attempted", async () => {
  at("2027-01-04T15:00:00Z");
  // New Year gap: Thu 31 Dec close (16:00 ET), Mon 4 Jan open; no archived open message for this timestamp
  chain.markets = ["TSLA", "QQQ", "VOO"].map((s, i) => xmas(s, i, {
    ref_ts_us: us("2026-12-31T20:59:59.800Z"), open_ts_us: us("2027-01-04T14:30:00Z"), close_ts: BigInt(T("2027-01-03T23:00:00Z") / 1000),
  }));
  const { status, errors } = await liveTick({ dryRun: true });
  assert.deepEqual(errors, []);
  assert.equal(status.phase, "awaiting-pyth");
  assert.match(status.note, /\S/);
  assert.deepEqual(chain.writes, []);
});

test("past the 72 h void deadline: each unsettled market is voided once, the funder withdraws, the status file is written", async () => {
  at("2026-12-31T15:00:00Z"); // Thu, regular session; deadline was Thu 31 Dec 14:30 UTC
  chain.markets = ["TSLA", "QQQ", "VOO"].map((s, i) => xmas(s, i));
  chain.owed = 5n;
  const { status, errors, alerts } = await liveTick({});
  assert.deepEqual(errors, []);
  assert.deepEqual(alerts, []);
  assert.deepEqual(chain.writes.filter((w) => w.startsWith("void")), ["void #0", "void #1", "void #2"]);
  assert.ok(chain.writes.includes("withdraw #0"));
  assert.deepEqual(chain.markets.map((m) => m.status), ["Voided", "Voided", "Voided"]);
  const file = readStatusFile();
  assert.equal(file.phase, status.phase);
  assert.equal(file.phase, "between");
  assert.equal(file.heartbeat, "2026-12-31T15:00:00.000Z");
  assert.equal(file.lastError, null);

  // a second tick is harmless: nothing left to void or withdraw
  chain.writes = [];
  await liveTick({});
  assert.deepEqual(chain.writes, []);
});

test("a failing step is reported, not thrown: the tick still writes a status with lastError", async () => {
  at("2026-12-26T12:00:00Z");
  chain.failReads = true;
  const { status, errors } = await liveTick({ dryRun: true, noOpen: true });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^read markets: .*rpc 503/);
  assert.match(status.lastError ?? "", /read markets/);
  assert.ok(!chain.writes.some((w) => !w.startsWith("refreshMark (dry)")));
});
