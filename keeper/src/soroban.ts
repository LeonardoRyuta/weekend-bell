// Minimal Soroban contract client + classic (Horizon) helpers.
import {
  Account, Address, Asset, BASE_FEE, Contract, FeeBumpTransaction, Horizon, Keypair, Operation, Transaction,
  TransactionBuilder, authorizeEntry, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { FRIENDBOT_URL, HORIZON_URL, NETWORK_PASSPHRASE, RPC_URL } from "./config.ts";

export const server = new rpc.Server(RPC_URL);
export const horizon = new Horizon.Server(HORIZON_URL);

// ---------- ScVal builders ----------
export const sv = {
  addr: (a: string) => new Address(a).toScVal(),
  sym: (s: string) => nativeToScVal(s, { type: "symbol" }),
  u32: (n: number | bigint) => nativeToScVal(Number(n), { type: "u32" }),
  i32: (n: number) => nativeToScVal(n, { type: "i32" }),
  u64: (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" }),
  i128: (n: number | bigint) => nativeToScVal(BigInt(n), { type: "i128" }),
  bool: (b: boolean) => xdr.ScVal.scvBool(b),
  optU32: (n?: number) => (n === undefined ? xdr.ScVal.scvVoid() : nativeToScVal(n, { type: "u32" })),
  bytes: (b: Buffer | string) => xdr.ScVal.scvBytes(typeof b === "string" ? Buffer.from(b, "hex") : b),
  vecI32: (a: number[]) => xdr.ScVal.scvVec(a.map((x) => nativeToScVal(x, { type: "i32" }))),
  vecU32: (a: number[]) => xdr.ScVal.scvVec(a.map((x) => nativeToScVal(x, { type: "u32" }))),
  vecI128: (a: (number | bigint)[]) => xdr.ScVal.scvVec(a.map((x) => nativeToScVal(BigInt(x), { type: "i128" }))),
};

/** weekend_bell error codes; keeper/test/errors.test.ts checks them against contracts/weekend-bell/src/errors.rs. */
export const CONTRACT_ERRORS: Record<number, string> = {
  1: "NotFound", 2: "TradingClosed", 3: "Slippage", 4: "BadPayload", 5: "WrongTimestamp",
  6: "WrongFeed", 7: "WrongSession", 8: "WrongChannel", 9: "NotSettled", 10: "AlreadySettled",
  11: "TooEarly", 12: "NothingToClaim", 13: "BadParams", 14: "InsufficientPosition",
  15: "Insolvent", 16: "NotVoided", 17: "UnknownSymbol", 18: "TooFewPublishers",
  19: "StaleOpen", 20: "NotStale", 21: "StaleFallback", 22: "Unreachable",
};

/** Message of any thrown value. */
export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class ContractCallError extends Error {
  constructor(message: string, public code?: number, public raw?: string) { super(message); }
}

function explain(raw: string): ContractCallError {
  const m = raw.match(/Error\(Contract, #(\d+)\)/);
  if (m) {
    const code = Number(m[1]);
    return new ContractCallError(`contract error #${code} ${CONTRACT_ERRORS[code] ?? ""}`.trim(), code, raw);
  }
  return new ContractCallError(raw.split("\n").slice(0, 6).join("\n"), undefined, raw);
}

// ---------- retries (RPC rate limits, timeouts, flaky networks) ----------
/** Transient RPC / network failures worth retrying (never contract errors). */
export function isTransient(e: unknown): boolean {
  if (e instanceof ContractCallError && e.code !== undefined) return false;
  const m = errMsg(e);
  return /TRY_AGAIN_LATER|try again later|timed? ?out|timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|fetch failed|network error|status code (429|5\d\d)|\b(429|502|503|504)\b|Too Many Requests|Service Unavailable|Bad Gateway/i.test(m);
}

/** Runs `fn`, retrying transient failures with exponential backoff (1 s, 2 s, 4 s, ... capped at 20 s). */
export async function withRetry<T>(fn: () => Promise<T>, label: string, tries = Number(process.env.WB_RPC_TRIES ?? 5)): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= tries || !isTransient(e)) throw e;
      const wait = Math.min(1000 * 2 ** (i - 1), 20_000);
      console.log(`  (${label}: ${errMsg(e).split("\n")[0].slice(0, 120)}; retry ${i}/${tries - 1} in ${wait / 1000}s)`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

// ---------- read-only simulation ----------
const DUMMY = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"; // any valid account id works for sim

export async function simulateRaw(contractId: string, method: string, args: xdr.ScVal[], source = DUMMY) {
  const acct = new Account(source, "0");
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60).build();
  const sim = await withRetry(() => server.simulateTransaction(tx), `simulate ${method}`);
  if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  return sim;
}

export async function view<T = unknown>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const sim = await simulateRaw(contractId, method, args);
  const rv = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
  return (rv ? scValToNative(rv) : undefined) as T;
}

// ---------- signed transactions ----------
export interface TxResult<T = unknown> { hash: string; value: T; ledger?: number; feeCharged?: string }

/**
 * Submits one signed tx and waits for it. TRY_AGAIN_LATER and network errors resend the *same* signed tx
 * (same hash, so it can never apply twice); a poll that times out resends it once more and keeps polling.
 */
async function sendAndPoll(tx: Transaction | FeeBumpTransaction): Promise<rpc.Api.GetSuccessfulTransactionResponse & { hash: string }> {
  const send = async () => {
    const sent = await server.sendTransaction(tx);
    if (sent.status === "TRY_AGAIN_LATER") throw new ContractCallError("sendTransaction TRY_AGAIN_LATER");
    if (sent.status === "ERROR") throw new ContractCallError(`sendTransaction ERROR: ${sent.errorResult?.toXDR("base64") ?? ""}`);
    return sent; // PENDING, or DUPLICATE (already in the queue: just poll it)
  };
  const sent = await withRetry(send, "send", 6);
  let res = await withRetry(() => server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 }), "poll");
  if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    console.log(`  (tx ${sent.hash} not found after 60 s; resending the same signed tx)`);
    await withRetry(send, "resend", 3).catch((e: unknown) => console.log(`  (resend: ${errMsg(e).slice(0, 120)})`));
    res = await withRetry(() => server.pollTransaction(sent.hash, { attempts: 90, sleepStrategy: () => 1000 }), "poll");
  }
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    let detail = "";
    try {
      // best effort: failed results carry diagnostic events whose data holds the contract error
      const r = res as Partial<rpc.Api.GetFailedTransactionResponse>;
      const events: unknown[] = r.diagnosticEventsXdr ?? [];
      detail = events.map((e) => {
        const body = (e as { event?: { body?: { v0?: { data?: xdr.ScVal } } } }).event?.body?.v0?.data;
        return body ? JSON.stringify(scValToNative(body), (_k, v) => (typeof v === "bigint" ? v.toString() : v)) : "";
      }).join(" ");
    } catch { /* best effort */ }
    throw explain(`tx ${sent.hash} ${res.status} ${detail}`);
  }
  return Object.assign(res as rpc.Api.GetSuccessfulTransactionResponse, { hash: sent.hash });
}

/**
 * A transaction's own fee is a uint32 (max ~429.5 XLM). Testnet rent is priced by total network state and
 * spiked on 22 Dec 2026 (create_market ~350 XLM and climbing), so when the resource fee gets close to that cap
 * the tx is wrapped in a fee bump (int64 fee, same signer pays): the inner tx declares the real resource fee
 * but a 100-stroop fee of its own, and the outer fee covers resource fee + inclusion. Verified on testnet
 * (tx 9a6e29e969f695410c5a2f10519fdf9232f03e65070838dae381472d923e036f).
 */
export const FEE_BUMP_ABOVE = BigInt(process.env.WB_FEE_BUMP_ABOVE ?? 3_500_000_000);

export function signAssembled(tx: Transaction, sim: rpc.Api.SimulateTransactionSuccessResponse, signer: Keypair): Transaction | FeeBumpTransaction {
  const resourceFee = BigInt(sim.minResourceFee ?? 0);
  if (resourceFee + BigInt(tx.fee) < FEE_BUMP_ABOVE) {
    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(signer);
    return prepared;
  }
  // assemble with a zero resource fee (so the uint32 fee fits), then put the real resource fee back
  const zeroSim = { ...sim, minResourceFee: "0", transactionData: sim.transactionData.setResourceFee(0) };
  const assembled = rpc.assembleTransaction(tx, zeroSim as rpc.Api.SimulateTransactionSuccessResponse).build();
  const env = assembled.toEnvelope() as unknown as { v1: { tx: { fee: number; ext: { sorobanData: { resourceFee: unknown } } } } };
  const cur = env.v1.tx.ext.sorobanData.resourceFee;
  env.v1.tx.ext.sorobanData.resourceFee = typeof cur === "bigint" ? resourceFee : typeof cur === "number" ? Number(resourceFee) : resourceFee.toString();
  env.v1.tx.fee = 100;
  const inner = new Transaction(env as unknown as ConstructorParameters<typeof Transaction>[0], NETWORK_PASSPHRASE);
  inner.sign(signer);
  const fb = TransactionBuilder.buildFeeBumpTransaction(signer, "10000", inner, NETWORK_PASSPHRASE);
  fb.sign(signer);
  console.log(`  (resource fee ${(Number(resourceFee) / 1e7).toFixed(2)} XLM is near the uint32 fee cap: sending as a fee bump, outer fee ${(Number(fb.fee) / 1e7).toFixed(2)} XLM)`);
  return fb;
}

/** Every submitted tx (label + hash), for summaries. */
export const txLog: { label: string; hash: string }[] = [];

async function rpcAccount(g: string) {
  for (let i = 0; ; i++) {
    try { return await server.getAccount(g); }
    catch (e) { if (i >= 10) throw e; await new Promise((r) => setTimeout(r, 2000)); } // RPC can lag friendbot
  }
}

/** Build, simulate, assemble, sign and submit any single Soroban operation. */
type OpOrBuilder = xdr.Operation | ((auth?: xdr.SorobanAuthorizationEntry[]) => xdr.Operation);

export async function submitOp<T = unknown>(opb: OpOrBuilder, signer: Keypair, label = "soroban op", cosigners: Keypair[] = []): Promise<TxResult<T>> {
  const mk = typeof opb === "function" ? opb : () => opb;
  const build = async (o: xdr.Operation) => new TransactionBuilder(await rpcAccount(signer.publicKey()), {
    fee: (Number(BASE_FEE) * 100).toString(), networkPassphrase: NETWORK_PASSPHRASE,
  }).addOperation(o).setTimeout(120).build();
  let tx = await build(mk());
  let sim = await withRetry(() => server.simulateTransaction(tx), `simulate ${label}`);
  if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  // other parties' require_auth (e.g. admin co-signing create_market): sign their auth entries, re-simulate
  const others = cosigners.filter((k) => k.publicKey() !== signer.publicKey());
  if (others.length) {
    if (typeof opb !== "function") throw new Error("cosigners need an op builder");
    const auth = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.auth ?? [];
    const until = (await withRetry(() => server.getLatestLedger(), "latest ledger")).sequence + 120;
    const signed = await Promise.all(auth.map(async (e: xdr.SorobanAuthorizationEntry) => {
      const c = e.credentials;
      if (c.type === "sorobanCredentialsSourceAccount") return e;
      const ac = c.type === "sorobanCredentialsAddress" ? c.address
        : c.type === "sorobanCredentialsAddressV2" ? c.addressV2 : c.addressWithDelegates.addressCredentials;
      const who = Address.fromScAddress(ac.address).toString();
      const kp = others.find((k) => k.publicKey() === who);
      if (!kp) throw new Error(`auth needed from ${who}, which is not a known signer`);
      return authorizeEntry(e, kp, until, NETWORK_PASSPHRASE);
    }));
    tx = await build(opb(signed));
    sim = await withRetry(() => server.simulateTransaction(tx), `simulate ${label}`);
    if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  }
  const res = await sendAndPoll(signAssembled(tx, sim as rpc.Api.SimulateTransactionSuccessResponse, signer));
  txLog.push({ label, hash: res.hash });
  return {
    hash: res.hash,
    value: (res.returnValue ? scValToNative(res.returnValue) : undefined) as T,
    ledger: res.ledger,
  };
}

export function invoke<T = unknown>(contractId: string, method: string, args: xdr.ScVal[], signer: Keypair, cosigners: Keypair[] = []) {
  return submitOp<T>((auth) => Operation.invokeContractFunction({ contract: contractId, function: method, args, auth }), signer, method, cosigners);
}

// ---------- classic ----------
export async function accountExists(g: string) {
  try { await horizon.loadAccount(g); return true; } catch { return false; }
}

export async function friendbot(g: string) {
  for (let i = 0; ; i++) {
    const r = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(g)}`).catch(() => undefined);
    if (r?.ok) return;
    const body = r ? await r.text() : "network error";
    if (body.includes("createAccountAlreadyExist")) return;
    if (i >= 4) throw new Error(`friendbot failed for ${g}: ${r?.status} ${body.slice(0, 200)}`);
    await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
  }
}

export async function classicTx(signer: Keypair, ops: xdr.Operation[], label = "classic") {
  const acct = await horizon.loadAccount(signer.publicKey());
  const b = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE }).setTimeout(120);
  ops.forEach((o) => b.addOperation(o));
  const tx = b.build();
  tx.sign(signer);
  try {
    const r = await horizon.submitTransaction(tx);
    txLog.push({ label, hash: r.hash });
    return r.hash;
  } catch (e) {
    const codes = (e as { response?: { data?: { extras?: { result_codes?: unknown } } } })?.response?.data?.extras?.result_codes;
    throw new Error(`classic tx failed: ${JSON.stringify(codes ?? errMsg(e))}`, { cause: e });
  }
}

export async function hasTrustline(g: string, asset: Asset) {
  const a = await horizon.loadAccount(g);
  return a.balances.some((b) => "asset_code" in b && b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer());
}

export async function classicBalance(g: string, asset: Asset): Promise<string | undefined> {
  const a = await horizon.loadAccount(g);
  return a.balances.find((b) => "asset_code" in b && b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer())?.balance;
}

/** Native XLM balance (lumens) or undefined if the account does not exist. */
export async function xlmBalance(g: string): Promise<number | undefined> {
  try {
    const a = await horizon.loadAccount(g);
    const n = a.balances.find((b) => b.asset_type === "native");
    return n ? Number(n.balance) : 0;
  } catch (e) {
    // only a 404 means "no account"; anything else (a Horizon 500, a timeout) is Horizon's error, not ours
    const status = (e as { response?: { status?: number } }).response?.status;
    if (status === 404 || (e as Error)?.name === "NotFoundError") return undefined;
    throw new Error(`Horizon error${status ? ` ${status}` : ""} reading ${g.slice(0, 6)}…: ${(e as Error)?.message ?? e}`, { cause: e });
  }
}

export async function ensureTrustline(kp: Keypair, asset: Asset) {
  if (await hasTrustline(kp.publicKey(), asset)) return undefined;
  return classicTx(kp, [Operation.changeTrust({ asset })], "changeTrust");
}

export async function latestLedgerCloseTime(): Promise<number> {
  const l = await server.getLatestLedger();
  return Number(l.closeTime ?? Math.floor(Date.now() / 1000));
}

export async function contractExists(contractId: string) {
  try {
    await server.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent);
    return true;
  } catch { return false; }
}
