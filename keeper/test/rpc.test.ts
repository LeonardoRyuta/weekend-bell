// The Soroban client (view, submit, retries, fee bump) and the typed WeekendBell / WeekendGuard wrappers, against a
// fake RPC (test/fake-rpc.ts). No network, no keys: random keypairs, made-up contract ids.
import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { FeeBumpTransaction, Keypair, StrKey, Transaction, scValToNative, xdr } from "@stellar/stellar-sdk";
import { contractError, installFakeRpc, type FakeRpc } from "./fake-rpc.ts";
import {
  ContractCallError, FEE_BUMP_ABOVE, accountExists, classicBalance, classicTx, contractExists, ensureTrustline, hasTrustline, horizon,
  invoke, latestLedgerCloseTime, server, simulateRaw, submitOp, sv, txLog, view, xlmBalance,
} from "../src/soroban.ts";
import { WeekendBell, bucketCount, bucketLabels, bucketOf, normMarket } from "../src/wb.ts";
import { WeekendGuard } from "../src/guard.ts";
import { resetPythKeyPreference } from "../src/pyth.ts";
import { Asset, Operation } from "@stellar/stellar-sdk";

const CID = StrKey.encodeContract(Buffer.alloc(32, 7));
const TOKEN = StrKey.encodeContract(Buffer.alloc(32, 8));
const TOKEN2 = StrKey.encodeContract(Buffer.alloc(32, 9));
const me = Keypair.random();
let rpc: FakeRpc;

beforeEach(() => {
  mock.restoreAll();
  mock.method(console, "log", () => {});
  rpc = installFakeRpc();
});

const rawMarket = (id: number, status = "Open") => ({
  id, symbol: "TSLA", feed_id: 1435, funder: me.publicKey(), ref_ts_us: 1_000_000n, ref_price: 40_000n, exponent: -2,
  open_ts_us: 2_000_000n, close_ts: 1n, b: 3_000_000_000n, fee_bps: 100, edges_bps: [-50, 0, 50], prior_bps: [2500, 2500, 2500, 2500],
  shares: [0n, 1n, 2n, 3n], collateral: 5n, fees: 1n, deposit: 9n, status: xdr.ScVal.scvVec([sv.sym(status)]), open_price: 0n,
  winning: 0, replay: false, created_at: 3n, last_trade_ts: 4n,
});

// ---------------------------------------------------------------- soroban.ts
test("view decodes the simulated return value; a contract error becomes a named ContractCallError", async () => {
  rpc.handlers.market_count = () => sv.u32(4);
  rpc.handlers.boom = () => { throw contractError(11); };
  rpc.handlers.weird = () => { throw new Error("HostError: something else\nline2"); };
  assert.equal(await view(CID, "market_count"), 4);
  await assert.rejects(view(CID, "boom"), (e: unknown) => e instanceof ContractCallError && e.code === 11 && /TooEarly/.test(e.message));
  await assert.rejects(view(CID, "weird"), (e: unknown) => e instanceof ContractCallError && e.code === undefined && /something else/.test(e.message));
  await assert.rejects(simulateRaw(CID, "missing", []), /non-existent/);
});

test("invoke signs, submits and returns the value; TRY_AGAIN_LATER resends the same signed tx", async () => {
  rpc.handlers.settle = () => sv.u32(3);
  rpc.sendStatus = ["TRY_AGAIN_LATER"];
  const r = await invoke<number>(CID, "settle", [sv.u32(1)], me);
  assert.equal(r.value, 3);
  assert.match(r.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(rpc.sent, ["settle"]);
  assert.ok(txLog.some((t) => t.hash === r.hash && t.label === "settle"));
});

test("a sendTransaction ERROR is not retried; a failed tx surfaces the contract error", async () => {
  rpc.handlers.buy = () => 1;
  rpc.sendStatus = ["ERROR"];
  await assert.rejects(invoke(CID, "buy", [], me), /sendTransaction ERROR/);
  rpc.pollStatus = ["FAILED"];
  await assert.rejects(invoke(CID, "buy", [], me), (e: unknown) => e instanceof ContractCallError && /FAILED/.test(e.message));
});

test("a tx not found after polling is resent once and then succeeds", async () => {
  rpc.handlers.claim = () => 12n;
  rpc.pollStatus = ["NOT_FOUND", "SUCCESS"];
  const r = await invoke<bigint>(CID, "claim", [], me);
  assert.equal(r.value, 12n);
});

test("near the uint32 fee cap the tx goes out as a fee bump paid by the same signer", async () => {
  rpc.handlers.create_market = () => 0;
  rpc.resourceFee = FEE_BUMP_ABOVE;
  let seen: Transaction | FeeBumpTransaction | undefined;
  const send = server.sendTransaction.bind(server);
  mock.method(server, "sendTransaction", async (tx: Transaction | FeeBumpTransaction) => { seen = tx; return send(tx); });
  await invoke(CID, "create_market", [], me);
  assert.ok(seen instanceof FeeBumpTransaction);
  assert.equal(seen.feeSource, me.publicKey());
  assert.equal(Number(seen.innerTransaction.fee), 100);
});

test("cosigners sign their auth entries; an op without a builder can't take cosigners", async () => {
  rpc.handlers.create_market = () => sv.u32(7);
  const admin = Keypair.random();
  assert.equal((await invoke<number>(CID, "create_market", [], me, [admin])).value, 7);
  assert.equal(rpc.simulated.filter((m) => m === "create_market").length, 2); // re-simulated with the signed auth
  const op = Operation.invokeContractFunction({ contract: CID, function: "create_market", args: [] });
  await assert.rejects(submitOp(op, me, "x", [admin]), /cosigners need an op builder/);
});

test("ledger time, contract existence and Horizon account helpers", async () => {
  assert.equal(await latestLedgerCloseTime(), 1_798_000_000);
  mock.method(server, "getContractData", async () => ({}));
  assert.equal(await contractExists(CID), true);
  mock.method(server, "getContractData", async () => { throw new Error("not found"); });
  assert.equal(await contractExists(CID), false);

  const usdc = new Asset("USDC", Keypair.random().publicKey());
  const balances = [{ asset_type: "native", balance: "12.5" }, { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: usdc.getIssuer(), balance: "3.0" }];
  mock.method(horizon, "loadAccount", async (g: string) => {
    if (g !== me.publicKey()) throw Object.assign(new Error("Not Found"), { response: { status: 404 } });
    return { accountId: () => g, sequenceNumber: () => "1", incrementSequenceNumber() {}, balances };
  });
  assert.equal(await accountExists(me.publicKey()), true);
  assert.equal(await accountExists(Keypair.random().publicKey()), false);
  assert.equal(await xlmBalance(me.publicKey()), 12.5);
  assert.equal(await xlmBalance(Keypair.random().publicKey()), undefined);
  assert.equal(await hasTrustline(me.publicKey(), usdc), true);
  assert.equal(await classicBalance(me.publicKey(), usdc), "3.0");
  assert.equal(await ensureTrustline(me, usdc), undefined); // already trusted: nothing submitted
});

test("xlmBalance: a Horizon 500 is Horizon's error, not a missing account", async (t) => {
  t.mock.method(horizon, "loadAccount", async () => { throw Object.assign(new Error("Internal Server Error"), { response: { status: 500 } }); });
  await assert.rejects(xlmBalance(Keypair.random().publicKey()), /Horizon error 500/);
});

test("classicTx submits through Horizon and reports result codes on failure", async () => {
  mock.method(horizon, "loadAccount", async (g: string) => ({ accountId: () => g, sequenceNumber: () => "1", incrementSequenceNumber() {}, balances: [] }));
  mock.method(horizon, "submitTransaction", async () => ({ hash: "h1" }));
  const usdc = new Asset("USDC", Keypair.random().publicKey());
  assert.equal(await ensureTrustline(me, usdc), "h1");
  mock.method(horizon, "submitTransaction", async () => { throw Object.assign(new Error("400"), { response: { data: { extras: { result_codes: { transaction: "tx_bad_seq" } } } } }); });
  await assert.rejects(classicTx(me, [Operation.changeTrust({ asset: usdc })]), /tx_bad_seq/);
});

// ---------------------------------------------------------------- wb.ts
test("WeekendBell views decode markets, odds, quotes, positions and SEP-40 prices", async () => {
  const wb = new WeekendBell(CID);
  rpc.handlers.get_market = (a) => rawMarket(Number(scValToNative(a[0])));
  rpc.handlers.market_count = () => 2;
  rpc.handlers.odds = () => [5_000_000n, 5_000_000n];
  rpc.handlers.quote_buy = () => 11n;
  rpc.handlers.quote_sell = () => 9n;
  rpc.handlers.position = () => [0n, 2n];
  rpc.handlers.implied_open = () => 40_100n;
  rpc.handlers.lastprice = () => ({ price: 5n, timestamp: 6n });
  rpc.handlers.prices = () => [{ price: 5n, timestamp: 6n }, { price: 4n, timestamp: 5n }];
  const m = await wb.getMarket(1);
  assert.equal(m.id, 1);
  assert.equal(m.status, "Open");
  assert.deepEqual(m.shares, [0n, 1n, 2n, 3n]);
  assert.equal(bucketCount(m), 4);
  assert.equal(await wb.marketCount(), 2);
  assert.deepEqual(await wb.odds(1), [5_000_000n, 5_000_000n]);
  assert.equal(await wb.quoteBuy(1, [1n]), 11n);
  assert.equal(await wb.quoteSell(1, [1n]), 9n);
  assert.deepEqual(await wb.position(1, me.publicKey()), [0n, 2n]);
  assert.equal(await wb.impliedOpen(1), 40_100n);
  assert.deepEqual(await wb.lastprice("TSLA"), { price: 5n, timestamp: 6n });
  assert.equal((await wb.prices("TSLA", 2)).length, 2);
  rpc.handlers.lastprice = () => undefined;
  rpc.handlers.prices = () => undefined;
  assert.equal(await wb.lastprice("TSLA"), undefined);
  assert.deepEqual(await wb.prices("TSLA"), []);
});

test("WeekendBell writes: each method calls its contract function; withdrawable is 0 when the simulation fails", async () => {
  const wb = new WeekendBell(CID);
  for (const f of ["create_market", "set_feed", "set_verifier", "buy", "sell", "settle", "settle_late", "claim", "refund", "void_market", "withdraw_funder"]) rpc.handlers[f] = () => 1;
  const p = {
    funder: me, symbol: "TSLA", feedId: 1435, refPayloadHex: "00", refTsUs: 1n, openTsUs: 2n, closeTs: 1n, b: 10n, feeBps: 100,
    prior: [5000, 5000], edges: [0], admin: me, replay: false,
  };
  await wb.createMarket(p);
  await wb.setFeed(me, "TSLA", 1435);
  await wb.setVerifier(me, CID);
  await wb.buy(me, 0, [1n, 0n], 5n);
  await wb.sell(me, 0, [1n, 0n], 0n);
  await wb.settle(me, 0, "00");
  await wb.settleLate(me, 0, "00", "01");
  await wb.claim(me, 0);
  await wb.refund(me, 0);
  await wb.voidMarket(me, 0);
  await wb.withdrawFunder(me, 0);
  assert.deepEqual(rpc.sent, ["create_market", "set_feed", "set_verifier", "buy", "sell", "settle", "settle_late", "claim", "refund", "void_market", "withdraw_funder"]);
  assert.deepEqual(await wb.simulateCreate(p), { minResourceFee: "1000" });
  assert.equal(await wb.withdrawable(me.publicKey(), 0), 1n);
  rpc.handlers.withdraw_funder = () => { throw contractError(12); };
  assert.equal(await wb.withdrawable(me.publicKey(), 0), 0n);
});

test("normMarket accepts older status encodings; bucket labels and the bucket rule", () => {
  const base = { ...rawMarket(0), status: undefined } as Record<string, unknown>;
  assert.equal(normMarket({ ...base, status: { Settled: [] } }).status, "Settled");
  assert.equal(normMarket({ ...base, status: "Voided" }).status, "Voided");
  assert.equal(normMarket({ ...base, created_at: undefined, last_trade_ts: undefined, edges_bps: null }).created_at, 0n);
  assert.deepEqual(bucketLabels([-50, 0, 50]), ["<-0.5%", "-0.5%..0.0%", "0.0%..+0.5%", ">=+0.5%"]);
  assert.equal(bucketOf(10_000n, 9_999n, [-50, 0, 50]), 1); // -1 bp floors into [-50, 0)
  assert.equal(bucketOf(10_000n, 10_000n, [-50, 0, 50]), 2);
  assert.equal(bucketOf(10_000n, 11_000n, [-50, 0, 50]), 3);
  assert.equal(bucketOf(10_000n, 9_000n, [-50, 0, 50]), 0);
});

// ---------------------------------------------------------------- guard.ts
const dep = { guard: { contractId: CID }, assets: [{ code: "wbTSLA", token: TOKEN, feedId: 1435 }, { code: "wbQQQ", token: TOKEN2, feedId: 1363 }] };

test("WeekendGuard views: stored prices, snapshots, the weekend window and verdicts", async () => {
  const g = new WeekendGuard(dep);
  assert.equal(g.id, CID);
  const stored: Record<string, bigint> = { [TOKEN]: 1_798_000_100n, [TOKEN2]: 1_798_000_000n };
  rpc.handlers.pyth_price = (a) => ({ price: 1n, timestamp: stored[scValToNative(a[0]) as string], ts_us: 0n, publishers: 9 });
  rpc.handlers.mark_snapshot = () => undefined;
  rpc.handlers.weekend_window = () => 1_798_000_000n;
  rpc.handlers.quote = () => [xdr.ScVal.scvVec([sv.sym("Weekend")]), { price: 7n, timestamp: 8n }];
  assert.equal(Number((await g.pythPrice(TOKEN))?.publishers), 9);
  assert.equal(await g.markSnapshot(TOKEN), undefined);
  assert.equal(await g.weekendWindow(), 1_798_000_000n);
  assert.deepEqual(await g.quote(TOKEN), { verdict: "Weekend", price: 7n, timestamp: 8n });
  assert.equal(await g.oldestPythTs(), 1_798_000_000n);
  rpc.handlers.weekend_window = () => undefined;
  assert.equal(await g.weekendWindow(), undefined);
  rpc.handlers.pyth_price = () => undefined;
  assert.equal(await g.oldestPythTs(), undefined); // a token without a price: refresh now
});

test("WeekendGuard refresh: one Pyth message for every feed (simulated or submitted); refresh_mark per token", async () => {
  const old = process.env.PYTH_API_KEY;
  process.env.PYTH_API_KEY = "test-key-not-real";
  resetPythKeyPreference();
  const bodies: { priceFeedIds: number[] }[] = [];
  mock.method(globalThis, "fetch", async (_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ leEcdsa: { data: "abcd" } }), { status: 200 });
  });
  try {
    const g = new WeekendGuard(dep);
    rpc.handlers.refresh = () => 2;
    rpc.handlers.refresh_mark = () => ({ price: 3n, timestamp: 4n });
    assert.deepEqual(await g.refreshPyth(me, true), { stored: -1, hash: "(simulated)" });
    assert.deepEqual(rpc.sent, []);
    const r = await g.refreshPyth(me);
    assert.equal(r.stored, 2);
    assert.deepEqual(bodies[0].priceFeedIds, [1435, 1363]);
    assert.deepEqual(await g.refreshMark(me, TOKEN, true), { hash: "(simulated)" });
    assert.equal((await g.refreshMark(me, TOKEN)).price, 3n);
    assert.deepEqual(rpc.sent, ["refresh", "refresh_mark"]);
    mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({}), { status: 200 }));
    await assert.rejects(g.refreshPyth(me), /no leEcdsa payload/);
  } finally {
    if (old === undefined) delete process.env.PYTH_API_KEY; else process.env.PYTH_API_KEY = old;
    resetPythKeyPreference();
  }
});
