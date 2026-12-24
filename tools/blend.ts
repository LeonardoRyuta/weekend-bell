// Blend v2 on testnet from Blend's own published Wasm, plus the ScVal helpers and Wasm checks the tools share.
// Used by `npm run demo:attack:blend` (tools/attack-blend.ts) and `npm run pool:create` (tools/pool-create.ts).
//
// The pool, pool factory, backstop and emitter are deployed from the Wasm hashes Blend uploaded to testnet
// (blend-capital/blend-utils testnet.contracts.json; the method of contracts/weekend-guard/scripts/blend-pool.sh),
// with our own test BLND, test USDC, comet LP and backstop. Testnet only, test tokens only.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Address, Keypair, Operation, StrKey, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE } from "../keeper/src/config.ts";
import { ContractCallError, errMsg, invoke, simulateRaw, submitOp, sv, txLog, view } from "../keeper/src/soroban.ts";

// Blend v2 code on testnet (blend-capital/blend-utils testnet.contracts.json), as in scripts/blend-pool.sh.
export const BLEND = {
  pool: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e",
  poolFactory: "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9",
  backstop: "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2",
  emitter: "438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89",
  cometFactory: "CDX2TKELFKHP2MWISDCXWWZ73CL7F57GHYRJAWJWNOTLNJNNM7XLT4JY",
};
/** Blend PoolError codes the tools can hit (pool/src/errors.rs). */
export const BLEND_ERRORS: Record<number, string> = {
  1205: "InvalidHf", 1206: "InvalidPoolStatus", 1207: "InvalidUtilRate", 1210: "InvalidPrice", 1220: "ExceededSupplyCap",
};
/** Weekend Guard error codes (contracts/weekend-guard/src/errors.rs). */
export const GUARD_ERRORS: Record<number, string> = {
  1: "UnknownAsset", 2: "BadPayload", 3: "WrongFeed", 4: "WrongSession", 5: "TooFewPublishers", 6: "NoPrice", 7: "NotNewer",
  8: "FutureTimestamp", 9: "NotWeekend", 10: "NoReference", 11: "TooSoon", 12: "MarkUnavailable", 13: "BadConfig", 14: "MarkBeforeWindow",
  15: "Unaffordable", 16: "NoMarketCost",
};
/** Request types of Blend's `submit`. */
export const SUPPLY = 0, SUPPLY_COLLATERAL = 2, BORROW = 4;

export const link = (kind: "contract" | "tx" | "account", id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
export const big = (v: unknown) => BigInt(v as bigint);
/** A Soroban struct: a map with its keys sorted. */
export const struct = (fields: Record<string, xdr.ScVal>) => xdr.ScVal.scvMap(Object.keys(fields).sort()
  .map((k) => new xdr.ScMapEntry({ key: sv.sym(k), val: fields[k] })));
/** A Soroban enum variant: `Vec[Symbol(name), ...values]`. */
export const variant = (name: string, ...v: xdr.ScVal[]) => xdr.ScVal.scvVec([sv.sym(name), ...v]);
export const str = (s: string) => nativeToScVal(s, { type: "string" });
/** The contract error code of a failed call (0 if none). */
export const codeOf = (e: unknown) => (e instanceof ContractCallError && e.code !== undefined ? e.code : Number(errMsg(e).match(/#(\d+)/)?.[1] ?? 0));
/** Labels the newest logged transaction and returns its hash. */
export const label = (l: string) => { txLog[txLog.length - 1].label = l; return txLog[txLog.length - 1].hash; };

/** A committed Wasm and its hash, checked against the `.sha256` file next to it. */
export function wasmAt(path: string) {
  const wasm = readFileSync(path);
  const want = readFileSync(`${path}.sha256`, "utf8").trim().split(/\s+/)[0];
  const h = createHash("sha256").update(wasm).digest();
  if (h.toString("hex") !== want) throw new Error(`${path}: sha256 mismatch`);
  return { wasm, hash: h };
}

/** The address `deployer` gets for a contract deployed with `salt` (to wire the backstop before it exists). */
export function contractAddress(deployer: string, salt: Buffer) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(Buffer.from(NETWORK_PASSPHRASE)),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({
      address: new Address(deployer).toScAddress(), salt,
    })),
  }));
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

/** A Blend reserve config: 7-decimal factors, 50% target utilisation, the rate curve of the demo pools. */
export const reserveConfig = (index: number, cFactor: number, lFactor: number, supplyCap: bigint) => struct({
  index: sv.u32(index), decimals: sv.u32(7), c_factor: sv.u32(cFactor), l_factor: sv.u32(lFactor), util: sv.u32(5_000_000),
  max_util: sv.u32(9_500_000), r_base: sv.u32(10_000), r_one: sv.u32(500_000), r_two: sv.u32(2_000_000),
  r_three: sv.u32(10_000_000), reactivity: sv.u32(100), supply_cap: sv.i128(supplyCap), enabled: sv.bool(true),
});

export interface BlendStack { comet: string; emitter: string; factory: string; backstop: string }

/**
 * Comet BLND:USDC LP (2M BLND : 100 USDC, 80/20), emitter, pool factory and backstop, all owned by `admin`
 * (the issuer of the test BLND and USDC, so it can fund the LP).
 */
export async function deployBlendStack(admin: Keypair, blnd: string, usdcSac: string): Promise<BlendStack> {
  const A = admin.publicKey();
  const comet = String((await invoke(BLEND.cometFactory, "new_c_pool", [
    sv.bytes(randomBytes(32)), sv.addr(A), xdr.ScVal.scvVec([sv.addr(blnd), sv.addr(usdcSac)]), sv.vecI128([8_000_000n, 2_000_000n]),
    sv.vecI128([20_000_000_000_000n, 1_000_000_000n]), sv.i128(30_000n),
  ], admin)).value);
  label("comet new_c_pool (2M BLND : 100 USDC)");
  const bsalt = randomBytes(32);
  const backstop = contractAddress(A, bsalt);
  const byHash = async (hex: string, what: string, args: xdr.ScVal[], salt = randomBytes(32)) => String((await submitOp(Operation.createCustomContract({
    address: new Address(A), wasmHash: Buffer.from(hex, "hex"), salt, constructorArgs: args,
  }), admin, `deploy Blend ${what}`)).value);
  const emitter = await byHash(BLEND.emitter, "emitter", []);
  await invoke(emitter, "initialize", [sv.addr(blnd), sv.addr(backstop), sv.addr(comet)], admin);
  label("emitter initialize");
  const factory = await byHash(BLEND.poolFactory, "pool factory", [struct({
    backstop: sv.addr(backstop), blnd_id: sv.addr(blnd), pool_hash: xdr.ScVal.scvBytes(Buffer.from(BLEND.pool, "hex")),
  })]);
  const bs = await byHash(BLEND.backstop, "backstop", [
    sv.addr(comet), sv.addr(emitter), sv.addr(blnd), sv.addr(usdcSac), sv.addr(factory), xdr.ScVal.scvVec([]),
  ], bsalt);
  if (bs !== backstop) throw new Error(`backstop address ${bs} != precomputed ${backstop}`);
  return { comet, emitter, factory, backstop };
}

/** Deploys a pool from `factory` with `oracle` (10% backstop take rate, 4 positions, no minimum collateral). */
export async function deployPool(admin: Keypair, factory: string, name: string, oracle: string) {
  const pool = String((await invoke(factory, "deploy", [
    sv.addr(admin.publicKey()), str(name), sv.bytes(randomBytes(32)), sv.addr(oracle), sv.u32(1_000_000), sv.u32(4), sv.i128(0n),
  ], admin)).value);
  label(`factory deploy pool "${name}"`);
  return pool;
}

/** Queues and sets one reserve (the pools are new, so there is no queue delay). */
export async function setReserve(admin: Keypair, pool: string, token: string, config: xdr.ScVal, name?: string) {
  await invoke(pool, "queue_set_reserve", [sv.addr(token), config], admin);
  if (name) label(`queue_set_reserve ${name}`);
  await invoke(pool, "set_reserve", [sv.addr(token)], admin);
  if (name) label(`set_reserve ${name}`);
}

/** Deposits `lp` comet shares for `pool` into the backstop and activates the pool (status 0). */
export async function activatePool(admin: Keypair, pool: string, backstop: string, lp: bigint, name: string) {
  await invoke(backstop, "deposit", [sv.addr(admin.publicKey()), sv.addr(pool), sv.i128(lp)], admin);
  label(`backstop deposit for "${name}"`);
  await invoke(pool, "set_status", [sv.u32(0)], admin);
  label(`pool "${name}" set_status 0 (active)`);
}

/** The admin's comet LP balance. */
export const lpBalance = async (comet: string, who: string) => big(await view(comet, "balance", sv.addr(who)));

type Request = [token: string, amount: bigint, type: number];
const submitArgs = (who: string, reqs: Request[]) => [sv.addr(who), sv.addr(who), sv.addr(who),
  xdr.ScVal.scvVec(reqs.map(([a, amount, t]) => struct({ address: sv.addr(a), amount: sv.i128(amount), request_type: sv.u32(t) })))];

/** Blend `submit` from, spender and to `who`. */
export const submitRequests = (who: Keypair, pool: string, reqs: Request[]) => invoke(pool, "submit", submitArgs(who.publicKey(), reqs), who);

/** The same, simulated only: "accepted (simulation)" or Blend's refusal. */
export async function simulateRequests(who: string, pool: string, reqs: Request[]) {
  try {
    await simulateRaw(pool, "submit", submitArgs(who, reqs), who);
    return "accepted (simulation)";
  } catch (e) { const c = codeOf(e); return `refused by Blend: Error(Contract, #${c}) ${BLEND_ERRORS[c] ?? ""}`.trim(); }
}
