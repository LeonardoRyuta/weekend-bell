// A fake Soroban RPC for tests: server.simulateTransaction / sendTransaction / pollTransaction / getAccount are
// replaced with in-memory handlers keyed by contract method name. No network, no keys (random keypairs only).
import { mock } from "node:test";
import { Account, Address, FeeBumpTransaction, SorobanDataBuilder, Transaction, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { server } from "../src/soroban.ts";

/** What a fake contract call returns: a native value (converted with nativeToScVal), an ScVal, or a thrown error. */
export type Handler = (args: xdr.ScVal[], contractId: string) => unknown;

export interface FakeRpc {
  /** method name -> handler; a missing method fails the simulation like an unknown contract function */
  handlers: Record<string, Handler>;
  /** every simulated call, "method" in order */
  simulated: string[];
  /** every submitted call, "method" in order */
  sent: string[];
  /** resource fee the simulation reports (stroops) */
  resourceFee: bigint;
  /** queued sendTransaction statuses (default PENDING) */
  sendStatus: string[];
  /** queued pollTransaction statuses (default SUCCESS) */
  pollStatus: string[];
}

const toScVal = (v: unknown): xdr.ScVal => (v instanceof xdr.ScVal ? (v as xdr.ScVal) : nativeToScVal(v));

/** Method name, args and contract of a tx with one invokeContract operation (SDK 17 XDR objects). */
export function callOf(tx: Transaction | FeeBumpTransaction): { method: string; args: xdr.ScVal[]; contractId: string } {
  const inner = tx instanceof FeeBumpTransaction ? tx.innerTransaction : tx;
  const op = inner.operations[0] as unknown as { type: string; func?: { invokeContract?: InvokeArgs } };
  const ic = op.func?.invokeContract;
  if (!ic) return { method: op.type, args: [], contractId: "" };
  return { method: String(ic.functionName), args: ic.args, contractId: Address.fromScAddress(ic.contractAddress).toString() };
}
interface InvokeArgs { functionName: unknown; args: xdr.ScVal[]; contractAddress: Parameters<typeof Address.fromScAddress>[0] }

export function installFakeRpc(): FakeRpc {
  const f: FakeRpc = { handlers: {}, simulated: [], sent: [], resourceFee: 1000n, sendStatus: [], pollStatus: [] };
  const results = new Map<string, unknown>();
  let n = 0;
  mock.method(server, "getAccount", async (g: string) => new Account(g, "100"));
  mock.method(server, "getLatestLedger", async () => ({ id: "x", sequence: 1000, protocolVersion: 23, closeTime: "1798000000" }));
  mock.method(server, "simulateTransaction", async (tx: Transaction) => {
    const { method, args, contractId } = callOf(tx);
    f.simulated.push(method);
    const h = f.handlers[method];
    const base = { id: String(++n), latestLedger: 1000, events: [], _parsed: true };
    if (!h) return { ...base, error: `HostError: Error(WasmVm, MissingValue) function ${method} non-existent` };
    let retval: xdr.ScVal;
    try { retval = toScVal(h(args, contractId)); } catch (e) { return { ...base, error: e instanceof Error ? e.message : String(e) }; }
    return {
      ...base, transactionData: new SorobanDataBuilder(), minResourceFee: f.resourceFee.toString(),
      result: { auth: [], retval }, cost: { cpuInsns: "0", memBytes: "0" },
    } as unknown as rpc.Api.SimulateTransactionSuccessResponse;
  });
  mock.method(server, "sendTransaction", async (tx: Transaction | FeeBumpTransaction) => {
    const status = f.sendStatus.shift() ?? "PENDING";
    const hash = Buffer.from(tx.hash()).toString("hex");
    if (status === "PENDING" || status === "DUPLICATE") {
      const { method, args, contractId } = callOf(tx);
      if (!results.has(hash)) { f.sent.push(method); results.set(hash, f.handlers[method]?.(args, contractId)); }
    }
    return { status, hash, latestLedger: 1000, latestLedgerCloseTime: 0 };
  });
  mock.method(server, "pollTransaction", async (hash: string) => {
    const status = f.pollStatus.shift() ?? "SUCCESS";
    if (status !== "SUCCESS") return { status, txHash: hash, latestLedger: 1000 };
    const v = results.get(hash);
    return { status, txHash: hash, ledger: 1001, returnValue: v === undefined ? undefined : toScVal(v) };
  });
  return f;
}

/** A contract error as the RPC reports it in a failed simulation. */
export const contractError = (code: number) => new Error(`HostError: Error(Contract, #${code})\nEvent log: ...`);
