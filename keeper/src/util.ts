// Helpers shared by the keeper commands.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Asset, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import { CONTRACT_DIR, Deployments, ONE, ROOT, TOKEN_CODE, address, readDeployments, readDeploymentsPartial } from "./config.ts";
import { latestLedgerCloseTime, submitOp } from "./soroban.ts";
import { Market, WeekendBell } from "./wb.ts";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Base units (7 decimals) -> "12.3456". */
export const usdc = (base: bigint) => (Number(base) / Number(ONE)).toFixed(4);
/** Tokens -> base units. */
export const toBase = (tokens: number | string) => BigInt(Math.round(Number(tokens) * 1e7));
export const txUrl = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const nowS = () => Math.floor(Date.now() / 1000);

export function tokenAsset(d: Partial<Deployments> = readDeploymentsPartial()) {
  return new Asset(TOKEN_CODE, d.token?.issuer ?? address("wb-admin"));
}

/** The weekend_bell contract of the selected deployment. */
export function contract() { return new WeekendBell(readDeployments().contractId); }

/** Reads a committed prebuilt wasm and checks it against its recorded `.sha256`. */
export function checkedWasm(dir: string): { wasm: Buffer; hash: Buffer; path: string } {
  const f = readdirSync(dir).find((x) => x.endsWith(".wasm"));
  if (!f) throw new Error(`no prebuilt wasm in ${dir}`);
  const path = join(dir, f);
  const wasm = readFileSync(path);
  const want = readFileSync(`${path}.sha256`, "utf8").trim().split(/\s+/)[0];
  const hash = createHash("sha256").update(wasm).digest();
  if (hash.toString("hex") !== want) throw new Error(`${f}: sha256 ${hash.toString("hex")} != recorded ${want}`);
  return { wasm, hash, path };
}

/** A locally built weekend_bell wasm (operator deploys). */
export function findWasm(explicit?: string): string {
  if (explicit) return explicit;
  const dirs = [join(CONTRACT_DIR, ".."), CONTRACT_DIR, ROOT].map((d) => join(d, "target/wasm32v1-none/release"));
  const cands = [
    ...dirs.map((d) => join(d, "weekend_bell.optimized.wasm")),
    ...dirs.map((d) => join(d, "weekend_bell.wasm")),
  ].filter(existsSync);
  if (!cands.length) throw new Error("weekend_bell wasm not found; build it or pass --wasm <path>");
  return cands[0];
}

/** Upload (if needed) and deploy a wasm with constructor args. Returns the contract id. */
export async function deployWasm(admin: Keypair, wasm: Buffer, hash: Buffer, label: string, ctorArgs: xdr.ScVal[]) {
  await submitOp(Operation.uploadContractWasm({ wasm }), admin, `upload ${label}`).catch((e: unknown) => {
    if (String(e instanceof Error ? e.message : e).includes("exist")) return undefined; // already uploaded
    throw e;
  });
  const cr = await submitOp(Operation.createCustomContract({
    address: new Address(admin.publicKey()), wasmHash: hash, salt: randomBytes(32), constructorArgs: ctorArgs,
  }), admin, `deploy ${label}`);
  return { contractId: String(cr.value), hash: cr.hash };
}

export async function waitForLedgerTime(ts: bigint) {
  for (;;) {
    const t = await latestLedgerCloseTime();
    if (BigInt(t) >= ts) return;
    const left = Number(ts) - t;
    process.stdout.write(`  waiting ${left}s for ledger time >= ${ts}...\r`);
    await sleep(Math.min(Math.max(left, 1), 15) * 1000);
  }
}

/** Every market in id order (ids start at 0; `from` skips older ones). */
export async function allMarkets(wb: WeekendBell, from = 0): Promise<Market[]> {
  const n = await wb.marketCount();
  const out: Market[] = [];
  for (let i = Math.max(0, from); i < n; i++) {
    const m = await wb.getMarket(i).catch(() => undefined);
    if (m) out.push(m);
  }
  return out;
}

export async function openMarketIds(wb: WeekendBell) {
  return (await allMarkets(wb)).filter((m) => m.status === "Open").map((m) => m.id);
}

/** Probability vector (sums to 1) from the contract's odds (scaled by 1e7). */
export const probs = (odds: bigint[]) => odds.map((o) => Number(o) / 1e7);
