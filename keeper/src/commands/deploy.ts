// Operator setup: identities, test USDC, contract deploy, feed registry, faucet payments.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import {
  BOTS, DEPLOYMENTS_FILE, Deployments, FEEDS, HORIZON_URL, IDENTITIES, NETWORK, NETWORK_PASSPHRASE, PYTH_VERIFIER_TESTNET,
  RPC_URL, TOKEN_CODE, WEB_DEPLOYMENTS_FILE, address, generateIdentity, identityExists, identityForAddress, keypair,
  readDeploymentsPartial, writeDeployments,
} from "../config.ts";
import { accountExists, classicBalance, classicTx, contractExists, ensureTrustline, friendbot, submitOp, sv, xlmBalance } from "../soroban.ts";
import { WeekendBell } from "../wb.ts";
import { contract, deployWasm, findWasm, tokenAsset } from "../util.ts";

export async function ensureIdentities(names: readonly string[] = IDENTITIES) {
  for (const n of names) {
    if (!identityExists(n)) { console.log(`generating ${n}`); generateIdentity(n); }
    const g = address(n);
    if (!(await accountExists(g))) { console.log(`friendbot -> ${n} ${g}`); await friendbot(g); }
  }
}

export async function ensureToken() {
  const admin = keypair("wb-admin");
  const asset = new Asset(TOKEN_CODE, admin.publicKey());
  const sac = asset.contractId(NETWORK_PASSPHRASE);
  if (!(await contractExists(sac))) {
    console.log(`deploying SAC for ${TOKEN_CODE}:${admin.publicKey()}`);
    const r = await submitOp(Operation.createStellarAssetContract({ asset }), admin, "deploy USDC SAC");
    console.log(`  SAC ${sac} tx ${r.hash}`);
  } else console.log(`SAC exists ${sac}`);
  return { asset, sac };
}

/** Classic USDC payment from wb-admin (the issuer). Adds the trustline for our own CLI identities. */
export async function sendUsdc(to: string, amountTokens: number, asset = tokenAsset()) {
  const admin = keypair("wb-admin");
  const name = identityForAddress(to);
  if (name && name !== "wb-admin") {
    const t = await ensureTrustline(keypair(name), asset);
    if (t) console.log(`  trustline ${name} tx ${t}`);
  } else if (!(await classicBalance(to, asset).catch(() => undefined))) {
    throw new Error(`${to} has no ${TOKEN_CODE} trustline for issuer ${asset.getIssuer()}; add it in the wallet first`);
  }
  const h = await classicTx(admin, [Operation.payment({ destination: to, asset, amount: amountTokens.toFixed(7) })], "USDC payment");
  console.log(`  sent ${amountTokens} ${TOKEN_CODE} -> ${to} tx ${h}`);
  return h;
}

export async function topUp(name: string, targetTokens: number, asset: Asset) {
  const g = address(name);
  await ensureTrustline(keypair(name), asset);
  const bal = Number((await classicBalance(g, asset)) ?? 0);
  if (bal < targetTokens / 2) await sendUsdc(g, targetTokens - bal, asset);
  else console.log(`  ${name} has ${bal} ${TOKEN_CODE}`);
}

/** v2: admin registers symbol -> Pyth feed id for every supported symbol. */
export async function setFeeds(wb: WeekendBell, feeds: Record<string, number> = FEEDS, admin = keypair("wb-admin")) {
  for (const [sym, fid] of Object.entries(feeds)) {
    const r = await wb.setFeed(admin, sym, fid);
    console.log(`  set_feed ${sym} -> ${fid} tx ${r.hash}`);
  }
}

export async function cmdSetFeeds() { await setFeeds(contract()); }

export async function cmdDeploy(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    wasm: { type: "string" }, "token-only": { type: "boolean" }, "keep-contract": { type: "boolean" },
    "funder-usdc": { type: "string", default: "100000" }, "bot-usdc": { type: "string", default: "10000" },
  } });
  await ensureIdentities();
  const { asset, sac } = await ensureToken();
  await topUp("wb-funder", Number(values["funder-usdc"]), asset);
  for (const b of BOTS) await topUp(b, Number(values["bot-usdc"]), asset);
  const prev = readDeploymentsPartial();
  const admin = keypair("wb-admin");
  const base: Partial<Deployments> = {
    ...prev, network: NETWORK, rpcUrl: RPC_URL, horizonUrl: HORIZON_URL, networkPassphrase: NETWORK_PASSPHRASE,
    token: { contractId: sac, code: TOKEN_CODE, issuer: admin.publicKey(), decimals: 7 },
    pythVerifier: PYTH_VERIFIER_TESTNET, admin: admin.publicKey(), funder: address("wb-funder"),
  };
  if (values["token-only"] || (values["keep-contract"] && prev.contractId)) {
    writeDeployments(base);
    console.log("token ready; contract not (re)deployed");
    return;
  }
  const wasmPath = findWasm(values.wasm);
  const wasm = readFileSync(wasmPath);
  const wasmHash = createHash("sha256").update(wasm).digest();
  console.log(`wasm ${wasmPath} (${wasm.length} bytes) hash ${wasmHash.toString("hex")}`);
  const { contractId, hash } = await deployWasm(admin, wasm, wasmHash, "weekend_bell",
    [sv.addr(admin.publicKey()), sv.addr(sac), sv.addr(PYTH_VERIFIER_TESTNET)]);
  console.log(`  contract ${contractId} tx ${hash}`);
  await setFeeds(new WeekendBell(contractId));
  writeDeployments({ ...base, contractId, wasmHash: wasmHash.toString("hex"), deployedAt: new Date().toISOString(), deployTx: hash });
  console.log(`wrote ${DEPLOYMENTS_FILE}${WEB_DEPLOYMENTS_FILE ? ` and ${WEB_DEPLOYMENTS_FILE}` : ""}`);
}

export async function cmdFaucet(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { amount: { type: "string", default: "1000" } } });
  if (!positionals[0]) throw new Error("usage: faucet <G...|identity> [--amount 1000]");
  const to = positionals[0].startsWith("G") ? positionals[0] : address(positionals[0]);
  await sendUsdc(to, Number(values.amount));
}

// ------------------------------------------------------------------ XLM top-up (testnet fees)
/**
 * Testnet Soroban rent is priced by total network state; when that is over target, fees climb fast
 * (22 Dec 2026: create_market ~350 XLM, a trade ~25 XLM). Friendbot only funds new accounts, so a top-up
 * creates a throwaway account with friendbot (10,000 XLM) and merges it into the target. Testnet only.
 */
/** XLM floors and refill targets per identity, sized to the 22 Dec 2026 fees (see docs/RUNBOOK.md, fee budget). */
export const XLM_POLICY: Record<string, { min: number; target: number }> = {
  "wb-admin": { min: 15_000, target: 30_000 },
  "wb-funder": { min: 15_000, target: 30_000 },
  "wb-sbx-admin": { min: 15_000, target: 30_000 },
  "wb-guard": { min: 10_000, target: 25_000 },
  "wb-alice": { min: 3_000, target: 10_000 },
  "wb-bob": { min: 3_000, target: 10_000 },
  "wb-carol": { min: 3_000, target: 10_000 },
};
export const LIVE_IDENTITIES = ["wb-admin", "wb-funder", "wb-guard", "wb-alice", "wb-bob", "wb-carol"];

export async function topUpXlm(name: string, minXlm = XLM_POLICY[name]?.min ?? 3000, targetXlm = XLM_POLICY[name]?.target ?? 10_000, maxMerges = 4): Promise<number> {
  const kp = keypair(name);
  let bal = await xlmBalance(kp.publicKey());
  if (bal === undefined) throw new Error(`${name} has no account`);
  let merges = 0;
  if (bal >= minXlm) return 0;
  while (bal < targetXlm && merges < maxMerges) {
    const tmp = Keypair.random();
    await friendbot(tmp.publicKey());
    const h = await classicTx(tmp, [Operation.accountMerge({ destination: kp.publicKey() })], `topup ${name}`);
    merges++;
    bal = (await xlmBalance(kp.publicKey())) ?? bal;
    console.log(`  topped up ${name} via friendbot + merge: now ${bal.toFixed(0)} XLM  tx ${h}`);
  }
  return merges;
}

/** topup [identity...] [--min 3000] [--target 8000]: default the live identities. */
export async function cmdTopup(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    min: { type: "string" }, target: { type: "string" },
  } });
  const names = positionals.length ? positionals : LIVE_IDENTITIES;
  for (const n of names) {
    try {
      const min = values.min ? Number(values.min) : XLM_POLICY[n]?.min ?? 3000;
      const target = values.target ? Number(values.target) : XLM_POLICY[n]?.target ?? 10_000;
      const before = await xlmBalance(address(n));
      const k = await topUpXlm(n, min, target);
      if (!k) console.log(`${n}: ${before?.toFixed(0)} XLM (>= ${min}, no top-up)`);
    } catch (e) { console.error(`${n}: top-up FAILED ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 1; }
  }
}
