// Minimal Soroban contract client + classic (Horizon) helpers.
import {
  Account, Address, Asset, BASE_FEE, Contract, Horizon, Keypair, Operation, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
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
  bytes: (b: Buffer | string) => xdr.ScVal.scvBytes(typeof b === "string" ? Buffer.from(b, "hex") : b),
  vecI32: (a: number[]) => xdr.ScVal.scvVec(a.map((x) => nativeToScVal(x, { type: "i32" }))),
  vecU32: (a: number[]) => xdr.ScVal.scvVec(a.map((x) => nativeToScVal(x, { type: "u32" }))),
  vecI128: (a: (number | bigint)[]) => xdr.ScVal.scvVec(a.map((x) => nativeToScVal(BigInt(x), { type: "i128" }))),
};

export const CONTRACT_ERRORS: Record<number, string> = {
  1: "NotFound", 2: "TradingClosed", 3: "Slippage", 4: "BadPayload", 5: "WrongTimestamp",
  6: "WrongFeed", 7: "WrongSession", 8: "WrongChannel", 9: "NotSettled", 10: "AlreadySettled",
  11: "TooEarly", 12: "NothingToClaim", 13: "BadParams", 14: "InsufficientPosition",
  15: "Insolvent", 16: "NotVoided",
};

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

// ---------- read-only simulation ----------
const DUMMY = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"; // any valid account id works for sim

export async function simulateRaw(contractId: string, method: string, args: xdr.ScVal[], source = DUMMY) {
  const acct = new Account(source, "0");
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  return sim;
}

export async function view<T = any>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const sim = await simulateRaw(contractId, method, args);
  const rv = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
  return (rv ? scValToNative(rv) : undefined) as T;
}

// ---------- signed transactions ----------
export interface TxResult<T = any> { hash: string; value: T; ledger?: number; feeCharged?: string }

async function sendAndPoll(tx: any): Promise<rpc.Api.GetSuccessfulTransactionResponse & { hash: string }> {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "DUPLICATE" || sent.status === "TRY_AGAIN_LATER") {
    throw new ContractCallError(`sendTransaction ${sent.status}: ${sent.errorResult?.toXDR("base64") ?? ""}`);
  }
  const res = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 });
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    let detail = "";
    try {
      const r: any = res;
      detail = r.resultXdr?.result?.()?.switch?.()?.name ?? "";
      const events = r.diagnosticEventsXdr ?? [];
      detail += " " + events.map((e: any) => JSON.stringify(scValToNative(e.event().body().v0().data()))).join(" ");
    } catch { /* best effort */ }
    throw explain(`tx ${sent.hash} ${res.status} ${detail}`);
  }
  return Object.assign(res as rpc.Api.GetSuccessfulTransactionResponse, { hash: sent.hash });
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
export async function submitOp(op: xdr.Operation, signer: Keypair, label = "soroban op"): Promise<TxResult> {
  const acct = await rpcAccount(signer.publicKey());
  const tx = new TransactionBuilder(acct, { fee: (Number(BASE_FEE) * 100).toString(), networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(op).setTimeout(120).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(signer);
  const res = await sendAndPoll(prepared);
  txLog.push({ label, hash: res.hash });
  return {
    hash: res.hash,
    value: res.returnValue ? scValToNative(res.returnValue) : undefined,
    ledger: res.ledger,
  };
}

export function invoke(contractId: string, method: string, args: xdr.ScVal[], signer: Keypair) {
  return submitOp(new Contract(contractId).call(method, ...args), signer, method);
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
  } catch (e: any) {
    const codes = e?.response?.data?.extras?.result_codes;
    throw new Error(`classic tx failed: ${JSON.stringify(codes ?? e?.message)}`);
  }
}

export async function hasTrustline(g: string, asset: Asset) {
  const a = await horizon.loadAccount(g);
  return a.balances.some((b: any) => b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer());
}

export async function classicBalance(g: string, asset: Asset): Promise<string | undefined> {
  const a = await horizon.loadAccount(g);
  return (a.balances as any[]).find((b) => b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer())?.balance;
}

export async function ensureTrustline(kp: Keypair, asset: Asset) {
  if (await hasTrustline(kp.publicKey(), asset)) return undefined;
  return classicTx(kp, [Operation.changeTrust({ asset })], "changeTrust");
}

export async function latestLedgerCloseTime(): Promise<number> {
  const l: any = await server.getLatestLedger();
  return Number(l.closeTime ?? Math.floor(Date.now() / 1000));
}

export async function contractExists(contractId: string) {
  try {
    await server.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent);
    return true;
  } catch { return false; }
}
