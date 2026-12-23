// TTL extension (what keeps the contracts alive through judging) and the deploy helpers, against the fake RPC.
// No network, no keys: random keypairs, made-up contract ids, a throwaway wasm in a temp dir.
import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { installFakeRpc, type FakeRpc } from "./fake-rpc.ts";
import { registerKeypair } from "../src/config.ts";
import { server } from "../src/soroban.ts";
import { codeKey, extendTtl, instanceKey, liveUntil, sacBalanceKey, wasmHashOf } from "../src/ttl.ts";
import { cmdExtendTtl, extendContracts, extendGuardSide, readGuardDeployments, taggedAddressKey } from "../src/commands/ttl.ts";
import { WeekendBell } from "../src/wb.ts";
import { allMarkets, checkedWasm, deployWasm, findWasm, nowS, openMarketIds, probs, toBase, tokenAsset, txUrl, usdc, waitForLedgerTime } from "../src/util.ts";

const C = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const payer = Keypair.random();
registerKeypair("wb-admin", payer);
process.env.WB_BORROWER = Keypair.random().publicKey(); // no Stellar CLI lookup for the lender's borrower
const tmp = mkdtempSync(join(tmpdir(), "wb-ttl-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

let rpc: FakeRpc;
let ttl: Map<string, number>; // ledger key (base64) -> live-until ledger
let extendedTo: number[];
beforeEach(() => {
  mock.restoreAll();
  mock.method(console, "log", () => {});
  rpc = installFakeRpc();
  ttl = new Map();
  extendedTo = [];
  rpc.handlers.extendFootprintTtl = () => undefined;
  rpc.handlers.extend_ttl = () => undefined;
  mock.method(server, "getContractWasmByContractId", async (id: string) => {
    if (id === C(1) || id === C(2)) return Buffer.from(`wasm-${id === C(1) ? 1 : 2}`);
    throw new Error("a Stellar Asset Contract has no wasm");
  });
  mock.method(server, "getLedgerEntries", async (...keys: xdr.LedgerKey[]) => ({
    latestLedger: 1000,
    entries: keys.filter((k) => ttl.has(k.toXDR("base64"))).map((k) => ({ key: k, liveUntilLedgerSeq: ttl.get(k.toXDR("base64")) })),
  }));
  // a sent extension moves every key it covers to the new TTL
  const send = server.sendTransaction.bind(server);
  mock.method(server, "sendTransaction", async (tx: Parameters<typeof server.sendTransaction>[0]) => {
    const r = await send(tx);
    const op = (tx as unknown as { operations: { type: string; extendTo?: number }[] }).operations[0];
    if (op.type === "extendFootprintTtl" && r.status === "PENDING") {
      extendedTo.push(op.extendTo!);
      for (const k of ttl.keys()) ttl.set(k, 1000 + op.extendTo!);
    }
    return r;
  });
});

test("ledger keys: instance, code, SAC balance and the lender's tagged position key are distinct persistent keys", () => {
  const keys = [instanceKey(C(1)), codeKey(Buffer.alloc(32, 3)), sacBalanceKey(C(4), C(1)), taggedAddressKey(C(5), "Pos", Keypair.random().publicKey())];
  assert.equal(new Set(keys.map((k) => k.toXDR("base64"))).size, 4);
});

test("wasm hash of a contract (none for a SAC) and live-until per key (undefined when archived or missing)", async () => {
  assert.deepEqual(await wasmHashOf(C(1)), createHash("sha256").update("wasm-1").digest());
  assert.equal(await wasmHashOf(C(9)), undefined);
  const [a, b] = [instanceKey(C(1)), instanceKey(C(2))];
  ttl.set(a.toXDR("base64"), 5000);
  assert.deepEqual(await liveUntil([a, b]), [5000, undefined]);
});

test("extendTtl submits one ExtendFootprintTTL; a failure halves the target and retries", async () => {
  const k = instanceKey(C(1));
  ttl.set(k.toXDR("base64"), 1100);
  const h = await extendTtl(payer, [k], "t", 2_000_000);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.deepEqual(extendedTo, [2_000_000]);
  assert.equal((await liveUntil([k]))[0], 2_001_000);
  rpc.sendStatus = ["ERROR"];
  await extendTtl(payer, [k], "t", 2_000_000);
  assert.deepEqual(extendedTo, [2_000_000, 1_000_000]);
  rpc.sendStatus = ["ERROR", "ERROR"];
  await assert.rejects(extendTtl(payer, [k], "t", 1_500_000), /send ERROR/); // 1.5 M, then 750 k: below 1 M it gives up
});

test("extendContracts: instance + code once per wasm; with minDays, entries that live long enough are skipped", async () => {
  for (const id of [C(1), C(2), C(3)]) ttl.set(instanceKey(id).toXDR("base64"), 1100);
  for (const w of ["wasm-1", "wasm-2"]) ttl.set(codeKey(createHash("sha256").update(w).digest()).toXDR("base64"), 1100);
  const hashes = await extendContracts(payer, [["one", C(1)], ["none", undefined], ["two", C(2)], ["sac", C(3)]]);
  assert.equal(hashes.length, 3);
  // every key now lives ~180 days: a 30-day minimum skips them all
  assert.deepEqual(await extendContracts(payer, [["one", C(1)], ["sac", C(3)]], 30), []);
});

test("extend-ttl command: official, sandbox, token, faucet, verifier, contract-held balances, then the guard side", async () => {
  ttl.set("unused", 0);
  await cmdExtendTtl();
  assert.ok(extendedTo.length >= 4);
  assert.ok(rpc.sent.includes("extend_ttl")); // the guard extends its own per-asset entries
  // the guard side alone, with a lender entry live: balances and the position key are extended too
  const g = readGuardDeployments()[0].dep;
  ttl.set(sacBalanceKey(g.assets[0].token, g.lender!.contractId).toXDR("base64"), 1100);
  extendedTo = [];
  await extendGuardSide(payer);
  assert.ok(extendedTo.length >= 2);
});

test("deploy helpers: checked prebuilt wasm, upload (already uploaded is fine) and deploy with a fresh salt", async () => {
  const wasm = Buffer.from("not really wasm");
  writeFileSync(join(tmp, "x.wasm"), wasm);
  writeFileSync(join(tmp, "x.wasm.sha256"), `${createHash("sha256").update(wasm).digest("hex")}  x.wasm\n`);
  const w = checkedWasm(tmp);
  assert.deepEqual(w.wasm, wasm);
  writeFileSync(join(tmp, "x.wasm.sha256"), "00".repeat(32));
  assert.throws(() => checkedWasm(tmp), /sha256 .* != recorded/);
  assert.throws(() => checkedWasm(join(tmp, "..", "wb-no-such-dir-" + Date.now())), /ENOENT/);
  assert.equal(findWasm("explicit.wasm"), "explicit.wasm");

  let uploads = 0;
  rpc.handlers.invokeHostFunction = () => { if (uploads++ === 0) throw new Error("HostError: wasm already exists"); return new Address(C(6)).toScVal(); };
  // upload and create are both invokeHostFunction: the first (upload) fails with "exists" and is skipped
  const d = await deployWasm(payer, w.wasm, w.hash, "x", []);
  assert.equal(d.contractId, C(6));
});

test("util: units, links, market lists and the ledger clock", async () => {
  assert.equal(usdc(12_345_678n), "1.2346");
  assert.equal(toBase("1.5"), 15_000_000n);
  assert.match(txUrl("ab"), /stellar\.expert\/explorer\/testnet\/tx\/ab$/);
  assert.ok(Math.abs(nowS() - Date.now() / 1000) < 2);
  assert.deepEqual(probs([5_000_000n, 5_000_000n]), [0.5, 0.5]);
  assert.equal(tokenAsset({ token: { contractId: C(1), code: "USDC", issuer: payer.publicKey() } }).getIssuer(), payer.publicKey());
  const statuses = ["Open", "Settled", "Open"];
  mock.method(WeekendBell.prototype, "marketCount", async () => 4);
  mock.method(WeekendBell.prototype, "getMarket", async (id: number) => {
    if (id === 3) throw new Error("archived");
    return { id, status: statuses[id] } as unknown as Awaited<ReturnType<WeekendBell["getMarket"]>>;
  });
  const wb = new WeekendBell(C(1));
  assert.deepEqual((await allMarkets(wb)).map((m) => m.id), [0, 1, 2]);
  assert.deepEqual((await allMarkets(wb, 2)).map((m) => m.id), [2]);
  assert.deepEqual(await openMarketIds(wb), [0, 2]);
  await waitForLedgerTime(1_797_999_999n); // the fake ledger is already past it
});
