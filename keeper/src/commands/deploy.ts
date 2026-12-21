// Operator setup: identities, test USDC, contract deploy, feed registry, faucet payments.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Asset, Operation } from "@stellar/stellar-sdk";
import {
  BOTS, DEPLOYMENTS_FILE, Deployments, FEEDS, HORIZON_URL, IDENTITIES, NETWORK, NETWORK_PASSPHRASE, PYTH_VERIFIER_TESTNET,
  RPC_URL, TOKEN_CODE, WEB_DEPLOYMENTS_FILE, address, generateIdentity, identityExists, identityForAddress, keypair,
  readDeploymentsPartial, writeDeployments,
} from "../config.ts";
import { accountExists, classicBalance, classicTx, contractExists, ensureTrustline, friendbot, submitOp, sv } from "../soroban.ts";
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
