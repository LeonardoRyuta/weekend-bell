// `extend-ttl`: keep every contract (and the USDC balances they hold) alive through judging.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { Deployments, PYTH_VERIFIER_TESTNET, ROOT, identityExists, keypair, readDeployments } from "../config.ts";
import { errMsg, invoke, server } from "../soroban.ts";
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

/** Persistent contract-data key Vec[Symbol(tag), Address] (the lender's DataKey::Pos(user)). */
export function taggedAddressKey(contractId: string, tag: string, holder: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(contractId).toScAddress(),
    key: xdr.ScVal.scvVec([nativeToScVal(tag, { type: "symbol" }), new Address(holder).toScVal()]),
    durability: xdr.ContractDataDurability.persistent,
  }));
}

/** Weekend Guard deployment (contracts/weekend-guard/deployment.testnet.json), if present. */
export interface GuardDeployment {
  guard: { contractId: string };
  assets: { code: string; token: string; feedId: number }[];
  lender?: { contractId: string; debt: string };
}
export function readGuardDeployment(): GuardDeployment | undefined {
  const f = process.env.GUARD_DEPLOYMENT ?? join(ROOT, "contracts", "weekend-guard", "deployment.testnet.json");
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) as GuardDeployment : undefined;
}

/**
 * Every guard the keeper runs: v1 (the demo lender's) and v2 (a Blend pool's oracle;
 * contracts/weekend-guard/deployment.v2.testnet.json, or GUARD2_DEPLOYMENT). Blend rejects prices older than
 * 24 h, so v2 also gets an in-session refresh every `weekdayRefreshMin` (WB_GUARD2_WEEKDAY_REFRESH_MIN,
 * default 60). v1 keeps WB_GUARD_WEEKDAY_REFRESH_MIN (off by default).
 */
export function readGuardDeployments(): { label: string; dep: GuardDeployment; weekdayRefreshMin: number }[] {
  const out: { label: string; dep: GuardDeployment; weekdayRefreshMin: number }[] = [];
  const v1 = readGuardDeployment();
  if (v1) out.push({ label: "guard", dep: v1, weekdayRefreshMin: Number(process.env.WB_GUARD_WEEKDAY_REFRESH_MIN ?? 0) });
  const f2 = process.env.GUARD2_DEPLOYMENT ?? join(ROOT, "contracts", "weekend-guard", "deployment.v2.testnet.json");
  if (process.env.WB_GUARD2 !== "false" && existsSync(f2)) {
    out.push({ label: "guard v2", dep: JSON.parse(readFileSync(f2, "utf8")) as GuardDeployment, weekdayRefreshMin: Number(process.env.WB_GUARD2_WEEKDAY_REFRESH_MIN ?? 60) });
  }
  return out;
}

/** Guard, demo lender and test-stock SACs (wbTSLA/wbQQQ/wbVOO), plus the lender's balances and the borrower's position. */
export async function extendGuardSide(payer: Keypair, minDays = 0) {
  const g = readGuardDeployment();
  if (!g) { console.log("no weekend-guard deployment file: skipping guard, lender and test stocks"); return; }
  await extendContracts(payer, [
    ["weekend_guard", g.guard.contractId],
    ["weekend_lender", g.lender?.contractId],
    ...g.assets.map((a): [string, string] => [`${a.code} SAC`, a.token]),
  ], minDays);
  // contract-held balances (G accounts hold trustlines, which never archive) and the lender's positions
  const keys: { label: string; key: xdr.LedgerKey }[] = [];
  if (g.lender) {
    for (const a of g.assets) keys.push({ label: `${a.code} balance of lender`, key: sacBalanceKey(a.token, g.lender.contractId) });
    keys.push({ label: "USDC balance of lender", key: sacBalanceKey(g.lender.debt, g.lender.contractId) });
    const borrower = process.env.WB_BORROWER ?? (identityExists("wb-borrower") ? keypair("wb-borrower").publicKey() : undefined);
    if (borrower) keys.push({ label: "lender position of wb-borrower", key: taggedAddressKey(g.lender.contractId, "Pos", borrower) });
  }
  const live = await liveUntil(keys.map((k) => k.key));
  const existing = keys.filter((_, i) => live[i] !== undefined);
  if (existing.length) {
    const h = await extendTtl(payer, existing.map((k) => k.key), "extend-ttl lender entries");
    console.log(`extended ${existing.map((k) => k.label).join(", ")}  tx ${h}`);
  }
  // the guard extends its own per-asset entries (pyth price, mark snapshot, history); permissionless
  if (process.env.WB_TTL_DRY) return;
  try {
    const r = await invoke(g.guard.contractId, "extend_ttl", [], payer);
    console.log(`weekend_guard.extend_ttl() (asset entries)  tx ${r.hash}`);
  } catch (e) { console.log(`weekend_guard.extend_ttl: ${errMsg(e)}`); }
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
  await extendGuardSide(payer);
}
