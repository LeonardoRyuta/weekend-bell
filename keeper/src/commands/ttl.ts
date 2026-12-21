// `extend-ttl`: keep every contract (and the USDC balances they hold) alive through judging.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { Deployments, PYTH_VERIFIER_TESTNET, ROOT, keypair, readDeployments } from "../config.ts";
import { server } from "../soroban.ts";
import { codeKey, extendTtl, instanceKey, liveUntil, sacBalanceKey, wasmHashOf } from "../ttl.ts";

const days = (latest: number, l?: number) => (l ? `${((l - latest) * 5 / 86400).toFixed(1)}d` : "n/a");

/** Extend instance (+ code) TTLs of `targets`. With `minDays`, only entries that expire sooner are extended. */
export async function extendContracts(payer: Keypair, targets: [string, string | undefined][], minDays = 0) {
  const latest = (await server.getLatestLedger()).sequence;
  const seenCode = new Set<string>();
  const hashes: string[] = [];
  for (const [label, id] of targets) {
    if (!id) continue;
    const keys = [instanceKey(id)];
    const hash = await wasmHashOf(id);
    if (hash && !seenCode.has(hash.toString("hex"))) { keys.push(codeKey(hash)); seenCode.add(hash.toString("hex")); }
    const before = await liveUntil(keys);
    if (minDays && before.every((l) => l !== undefined && (l - latest) * 5 > minDays * 86400)) continue;
    const h = await extendTtl(payer, keys, `extend-ttl ${label}`);
    const after = await liveUntil(keys);
    console.log(`${label.padEnd(26)} ${id}  instance${hash ? "+code" : ""}: ${before.map((l) => days(latest, l)).join("/")} -> ${after.map((l) => days(latest, l)).join("/")}  tx ${h}`);
    hashes.push(h);
  }
  return hashes;
}

export async function cmdExtendTtl() {
  const payer = keypair("wb-admin");
  const official = readDeployments();
  const sandboxFile = join(ROOT, "deployments", "sandbox.json");
  const sandbox = existsSync(sandboxFile) ? JSON.parse(readFileSync(sandboxFile, "utf8")) as Deployments : undefined;
  await extendContracts(payer, [
    ["weekend_bell (official)", official.contractId],
    ["weekend_bell (sandbox)", sandbox?.contractId],
    ["USDC SAC", official.token.contractId],
    ["faucet", official.faucet],
    ["mock verifier (sandbox)", sandbox?.pythVerifier],
    ["Pyth Lazer verifier", PYTH_VERIFIER_TESTNET],
  ]);
  // token balances held by contracts (faucet float, market collateral): archived balances would break transfers
  const holders = [official.contractId, sandbox?.contractId, official.faucet].filter((x): x is string => !!x);
  const balKeys = holders.map((h) => sacBalanceKey(official.token.contractId, h));
  const live = await liveUntil(balKeys);
  const existing = balKeys.filter((_, i) => live[i] !== undefined);
  if (existing.length) {
    const h = await extendTtl(payer, existing, "extend-ttl USDC balances");
    console.log(`USDC balance entries of ${existing.length} contracts extended  tx ${h}`);
  }
}
