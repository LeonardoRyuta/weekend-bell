// Extend TTLs (instance, code, selected persistent entries) so nothing is archived during judging.
import { createHash } from "node:crypto";
import {
  Address, BASE_FEE, Contract, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, nativeToScVal, rpc, xdr,
} from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE } from "./config.ts";
import { server, signAssembled, txLog } from "./soroban.ts";

/** testnet state-archival maxEntryTTL is 3,110,400 ledgers (~180 days); extend to just under it. */
export const MAX_ENTRY_TTL = Number(process.env.WB_MAX_ENTRY_TTL ?? 3_110_400);

export function instanceKey(contractId: string): xdr.LedgerKey {
  return new Contract(contractId).getFootprint();
}

export function codeKey(wasmHash: Buffer): xdr.LedgerKey {
  return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }));
}

/** SAC balance entry of `holder` (persistent, key = Vec[Symbol("Balance"), Address]). */
export function sacBalanceKey(sac: string, holder: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(sac).toScAddress(),
    key: xdr.ScVal.scvVec([nativeToScVal("Balance", { type: "symbol" }), new Address(holder).toScVal()]),
    durability: xdr.ContractDataDurability.persistent,
  }));
}

/** wasm hash behind a contract, or undefined for a Stellar Asset Contract. */
export async function wasmHashOf(contractId: string): Promise<Buffer | undefined> {
  try {
    const wasm = await server.getContractWasmByContractId(contractId);
    return createHash("sha256").update(wasm).digest();
  } catch { return undefined; }
}

export async function liveUntil(keys: xdr.LedgerKey[]): Promise<(number | undefined)[]> {
  const r = await server.getLedgerEntries(...keys);
  const byKey = new Map(r.entries.map((e) => [e.key.toXDR("base64"), e.liveUntilLedgerSeq]));
  return keys.map((k) => byKey.get(k.toXDR("base64")));
}

/** One ExtendFootprintTTL tx over `keys`, to `extendTo` ledgers from now. Returns the tx hash. */
/** WB_TTL_DAYS caps every extension (rent is priced by network state; 180 days can be very expensive). */
export const TTL_TARGET = process.env.WB_TTL_DAYS ? Math.floor(Number(process.env.WB_TTL_DAYS) * 17_280) : MAX_ENTRY_TTL - 1;
/** WB_TTL_DRY=1: build and price the extension, print the fee, submit nothing. */
const TTL_DRY = !!process.env.WB_TTL_DRY;

export async function extendTtl(payer: Keypair, keys: xdr.LedgerKey[], label: string, extendTo = TTL_TARGET): Promise<string> {
  for (let to = extendTo; ; to = Math.floor(to / 2)) {
    try {
      const acct = await server.getAccount(payer.publicKey());
      const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
        .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
        .addOperation(Operation.extendFootprintTtl({ extendTo: to }))
        .setTimeout(120).build();
      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
      const fee = Number(sim.minResourceFee) / 1e7;
      if (TTL_DRY) { console.log(`  [dry] ${label}: extend ${keys.length} entr${keys.length === 1 ? "y" : "ies"} to ${(to / 17_280).toFixed(0)} d would cost ${fee.toFixed(2)} XLM`); return "(dry run)"; }
      console.log(`  ${label}: extend to ${(to / 17_280).toFixed(0)} d, resource fee ${fee.toFixed(2)} XLM`);
      const prepared = signAssembled(tx, sim, payer);
      const sent = await server.sendTransaction(prepared);
      if (sent.status === "ERROR") throw new Error(`send ERROR ${sent.errorResult?.toXDR("base64")}`);
      const res = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 });
      if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`tx ${sent.hash} ${res.status}`);
      txLog.push({ label, hash: sent.hash });
      return sent.hash;
    } catch (e) {
      if (to < 1_000_000) throw e;
      console.log(`  extendTo ${to} failed (${(e instanceof Error ? e.message : String(e)).slice(0, 120)}), retrying with ${Math.floor(to / 2)}`);
    }
  }
}
