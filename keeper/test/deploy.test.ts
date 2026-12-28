// Operator helpers on a fake Horizon + friendbot + RPC: the tick's XLM top-up (friendbot + merge), test-USDC
// payments with trustlines, identities, the token SAC and the feed registry. No network, no keys.
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { Asset, Keypair, StrKey, Transaction } from "@stellar/stellar-sdk";
import { installFakeRpc, type FakeRpc } from "./fake-rpc.ts";
import { IDENTITIES, registerKeypair } from "../src/config.ts";
import { horizon, server } from "../src/soroban.ts";
import { WeekendBell } from "../src/wb.ts";
import { cmdFaucet, cmdTopup, ensureIdentities, ensureToken, sendUsdc, setFeeds, topUp, topUpXlm } from "../src/commands/deploy.ts";

const keys = Object.fromEntries([...IDENTITIES, "wb-guard"].map((n) => [n, Keypair.random()]));
for (const [n, kp] of Object.entries(keys)) registerKeypair(n, kp);
const G = (n: string) => keys[n].publicKey();
const usdc = new Asset("USDC", G("wb-admin"));

interface Acct { xlm: number; usdc?: number }
let ledger: Map<string, Acct>;
let submitted: string[];
let friendbotCalls: number;
let rpc: FakeRpc;

beforeEach(() => {
  mock.restoreAll();
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
  rpc = installFakeRpc();
  ledger = new Map(Object.values(keys).map((k) => [k.publicKey(), { xlm: 20_000 }]));
  submitted = [];
  friendbotCalls = 0;
  mock.method(globalThis, "fetch", async (url: string) => {
    const g = new URL(url).searchParams.get("addr")!;
    friendbotCalls++;
    if (ledger.has(g)) return new Response("op_already_exists createAccountAlreadyExist", { status: 400 });
    ledger.set(g, { xlm: 10_000 });
    return new Response("{}", { status: 200 });
  });
  mock.method(horizon, "loadAccount", async (g: string) => {
    const a = ledger.get(g);
    if (!a) throw Object.assign(new Error("Not Found"), { response: { status: 404 } });
    const balances: Record<string, string>[] = [{ asset_type: "native", balance: a.xlm.toFixed(7) }];
    if (a.usdc !== undefined) balances.push({ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: usdc.getIssuer()!, balance: a.usdc.toFixed(7) });
    let seq = 1n;
    return { accountId: () => g, sequenceNumber: () => seq.toString(), incrementSequenceNumber: () => { seq++; }, balances };
  });
  mock.method(horizon, "submitTransaction", async (tx: Transaction) => {
    for (const op of tx.operations as unknown as { type: string; destination?: string; amount?: string; source?: string }[]) {
      const src = op.source ?? tx.source;
      submitted.push(op.type);
      if (op.type === "accountMerge") { ledger.get(op.destination!)!.xlm += ledger.get(src)!.xlm; ledger.delete(src); }
      if (op.type === "changeTrust") ledger.get(src)!.usdc = 0;
      if (op.type === "payment") ledger.get(op.destination!)!.usdc! += Number(op.amount);
    }
    return { hash: `h${submitted.length}` };
  });
});
afterEach(() => { process.exitCode = 0; });

test("XLM top-up: nothing above the floor; below it, friendbot + merge until the target (at most 4 merges)", async () => {
  assert.equal(await topUpXlm("wb-alice"), 0); // 20,000 >= 3,000
  assert.equal(friendbotCalls, 0);
  ledger.get(G("wb-admin"))!.xlm = 1_000;
  assert.equal(await topUpXlm("wb-admin"), 3); // 1k -> 11k -> 21k -> 31k (target 30k)
  assert.equal(ledger.get(G("wb-admin"))!.xlm, 31_000);
  assert.deepEqual(submitted, ["accountMerge", "accountMerge", "accountMerge"]);
  ledger.get(G("wb-guard"))!.xlm = 0;
  assert.equal(await topUpXlm("wb-guard", 10_000, 1_000_000), 4);
  ledger.delete(G("wb-bob"));
  await assert.rejects(topUpXlm("wb-bob"), /wb-bob has no account/);
});

test("topup command: each identity on its own; a failure is reported and flagged, the rest still run", async () => {
  ledger.delete(G("wb-bob"));
  ledger.get(G("wb-carol"))!.xlm = 100;
  await cmdTopup(["wb-bob", "wb-carol", "--min", "500", "--target", "5000"]);
  assert.equal(process.exitCode, 1);
  assert.equal(ledger.get(G("wb-carol"))!.xlm, 10_100);
});

test("test-USDC payments: our own identities get a trustline first; an outside address must already have one", async () => {
  await sendUsdc(G("wb-alice"), 100, usdc);
  assert.deepEqual(submitted, ["changeTrust", "payment"]);
  assert.equal(ledger.get(G("wb-alice"))!.usdc, 100);
  const outsider = Keypair.random().publicKey();
  ledger.set(outsider, { xlm: 5 });
  await assert.rejects(sendUsdc(outsider, 5, usdc), /has no USDC trustline/);
  ledger.get(outsider)!.usdc = 1;
  await sendUsdc(outsider, 5, usdc);
  assert.equal(ledger.get(outsider)!.usdc, 6);
  // topUp only pays when the balance is under half the target
  submitted = [];
  await topUp("wb-alice", 150, usdc);
  assert.deepEqual(submitted, []);
  await topUp("wb-alice", 1_000, usdc);
  assert.equal(ledger.get(G("wb-alice"))!.usdc, 1_000);
  await assert.rejects(cmdFaucet([]), /usage: faucet/);
});

test("identities: existing ones are funded only when their account is missing", async () => {
  ledger.delete(G("wb-carol"));
  await ensureIdentities(["wb-alice", "wb-carol"]);
  assert.equal(friendbotCalls, 1);
  assert.ok(ledger.has(G("wb-carol")));
});

test("token SAC is deployed once; feeds are registered per symbol", async () => {
  rpc.handlers.invokeHostFunction = () => undefined;
  mock.method(server, "getContractData", async () => { throw new Error("not found"); });
  const { sac } = await ensureToken();
  assert.ok(StrKey.isValidContract(sac));
  assert.deepEqual(rpc.sent, ["invokeHostFunction"]);
  mock.method(server, "getContractData", async () => ({}));
  await ensureToken();
  assert.deepEqual(rpc.sent, ["invokeHostFunction"]);
  rpc.handlers.set_feed = () => undefined;
  await setFeeds(new WeekendBell(sac), { TSLA: 1435, QQQ: 1363 });
  assert.deepEqual(rpc.sent.slice(1), ["set_feed", "set_feed"]);
});
