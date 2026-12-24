// Public testnet data → TxFacts for proofs.ts. Used by `npm run judge` (Node) and #/verify (browser).
// Read-only: Horizon for each transaction, Soroban RPC for simulations and ledger entries. Never Pyth.
//
// Horizon serves a transaction's envelope and result, but no longer its meta (return value, events),
// and Soroban RPC keeps transactions for 7 days only. So the return values and events were captured once
// from RPC into deployments/proofs-evidence.json, and each check recomputes
// sha256(InvokeHostFunctionSuccessPreImage { returnValue, events }) from that file and compares it with
// the success hash inside the transaction's result on Horizon. A match means the snapshot is exactly what
// the transaction returned and emitted.
import { Account, Address, BASE_FEE, Contract, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import type { ChainEvent, Proof, StateRead, TxFacts, ViewArg } from './proofs';

export const HORIZON = 'https://horizon-testnet.stellar.org';
export const RPC = 'https://soroban-testnet.stellar.org';
const PASSPHRASE = 'Test SDF Network ; September 2015';
/** Any funded-looking account works as a simulation source; nothing is signed. */
const DUMMY = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

export interface EvidenceTx {
  returnValue: string;
  events: string[];
}
export interface Evidence {
  note?: string;
  capturedAt?: string;
  txs: Record<string, EvidenceTx>;
}

export interface HorizonTx {
  hash: string;
  successful: boolean;
  created_at: string;
  envelope_xdr: string;
  result_xdr: string;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return hex(new Uint8Array(d));
}

/** Native value with bytes as hex strings (bigints kept), so checks can compare plain values. */
export function plain(v: unknown): unknown {
  if (v instanceof Uint8Array) return hex(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

const native = (v: xdr.ScVal) => plain(scValToNative(v));
const addr = (a: xdr.ScAddress) => Address.fromScAddress(a).toString();

/** The InvokeHostFunction success hash in a Horizon result_xdr (fee bump or not), or undefined. */
export function successHash(resultXdr: string): string | undefined {
  const res = xdr.TransactionResult.fromXDR(resultXdr, 'base64');
  let r: xdr.TransactionResultResult | xdr.InnerTransactionResultResult = res.result;
  if (r.type === 'txFeeBumpInnerSuccess') r = r.innerResultPair.result.result;
  if (r.type !== 'txSuccess') return undefined;
  const op = r.results[0];
  if (op?.type !== 'opInner' || op.tr.type !== 'invokeHostFunction') return undefined;
  const ih = op.tr.invokeHostFunctionResult;
  return ih.type === 'invokeHostFunctionSuccess' ? hex(ih.success.value) : undefined;
}

/** The contract call and the footprint's contract ids, from a Horizon envelope_xdr. */
export function envelopeFacts(envelopeXdr: string): Pick<TxFacts, 'call' | 'footprint'> {
  let env = xdr.TransactionEnvelope.fromXDR(envelopeXdr, 'base64');
  if (env.type === 'envelopeTypeTxFeeBump') env = xdr.TransactionEnvelope.envelopeTypeTx(env.feeBump.tx.innerTx.v1);
  if (env.type !== 'envelopeTypeTx') return { footprint: [] };
  const tx = env.v1.tx;
  let call: TxFacts['call'];
  const body = tx.operations[0]?.body;
  if (body?.type === 'invokeHostFunction' && body.invokeHostFunctionOp.hostFunction.type === 'hostFunctionTypeInvokeContract') {
    const ic = body.invokeHostFunctionOp.hostFunction.invokeContract;
    call = { contract: addr(ic.contractAddress), fn: String(ic.functionName), args: ic.args.map(native) };
  }
  const footprint: string[] = [];
  if (tx.ext.type === 'sorobanData') {
    const fp = tx.ext.sorobanData.resources.footprint;
    for (const k of [...fp.readOnly, ...fp.readWrite]) {
      if (k.type === 'contractData') {
        const id = addr(k.contractData.contract);
        if (!footprint.includes(id)) footprint.push(id);
      }
    }
  }
  return { call, footprint };
}

/** sha256 of the success preimage built from a snapshot entry. */
export async function evidenceHash(ev: EvidenceTx): Promise<string> {
  const pre = new xdr.InvokeHostFunctionSuccessPreImage({
    returnValue: xdr.ScVal.fromXDR(ev.returnValue, 'base64'),
    events: ev.events.map((e) => xdr.ContractEvent.fromXDR(e, 'base64')),
  });
  return sha256Hex(new Uint8Array(pre.toXDR()));
}

export function decodeEvent(e: xdr.ContractEvent): ChainEvent {
  const id = e.contractId ? StrKey.encodeContract(e.contractId.value as Parameters<typeof StrKey.encodeContract>[0]) : '';
  const body = e.body.v0;
  return { contract: id, topics: body.topics.map(native), data: native(body.data) };
}

/** TxFacts from a Horizon record (or undefined = not found) and its snapshot entry. */
export async function txFacts(hash: string, h: HorizonTx | undefined, ev: EvidenceTx | undefined): Promise<TxFacts> {
  if (!h) return { hash, found: false, successful: false, evidence: 'missing', events: [], footprint: [] };
  const facts: TxFacts = { hash, found: true, successful: h.successful, createdAt: h.created_at, evidence: 'missing', events: [], footprint: [] };
  try {
    Object.assign(facts, envelopeFacts(h.envelope_xdr));
    if (ev) {
      const onChain = successHash(h.result_xdr);
      facts.evidence = onChain !== undefined && onChain === (await evidenceHash(ev)) ? 'match' : 'mismatch';
      if (facts.evidence === 'match') {
        facts.returnValue = native(xdr.ScVal.fromXDR(ev.returnValue, 'base64'));
        facts.events = ev.events.map((e) => decodeEvent(xdr.ContractEvent.fromXDR(e, 'base64')));
      }
    }
  } catch (e) {
    facts.error = e instanceof Error ? e.message : String(e);
    facts.evidence = 'mismatch';
  }
  return facts;
}

type Fetch = typeof fetch;

export async function horizonTx(hash: string, opts: { horizon?: string; fetch?: Fetch } = {}): Promise<HorizonTx | undefined> {
  const f = opts.fetch ?? fetch;
  for (let attempt = 0; ; attempt++) {
    const r = await f(`${opts.horizon ?? HORIZON}/transactions/${hash}`);
    if (r.status === 404) return undefined;
    if (r.ok) return (await r.json()) as HorizonTx;
    if (attempt >= 3) throw new Error(`Horizon ${r.status}`);
    await new Promise((s) => setTimeout(s, 800 * (attempt + 1)));
  }
}

/** Facts for every hash, a few at a time. A network error becomes a not-found fact with the error. */
export async function loadFacts(hashes: string[], evidence: Evidence, opts: { horizon?: string; fetch?: Fetch; concurrency?: number } = {}): Promise<Map<string, TxFacts>> {
  const out = new Map<string, TxFacts>();
  const queue = [...hashes];
  const worker = async () => {
    for (let h = queue.shift(); h; h = queue.shift()) {
      try {
        out.set(h, await txFacts(h, await horizonTx(h, opts), evidence.txs[h]));
      } catch (e) {
        out.set(h, { hash: h, found: false, successful: false, evidence: 'missing', events: [], footprint: [], error: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 6 }, worker));
  return out;
}

const scArg = (a: ViewArg) => ('u32' in a ? nativeToScVal(a.u32, { type: 'u32' }) : nativeToScVal(a.address, { type: 'address' }));

/** A live read: a view call's result, or a contract's wasm hash (hex). */
export async function readState(read: StateRead, rpcUrl = RPC): Promise<unknown> {
  const server = new rpc.Server(rpcUrl);
  if (read.kind === 'wasm') {
    const r = await server.getLedgerEntries(new Contract(read.contract).getFootprint());
    const data = r.entries[0]?.val;
    if (!data || data.type !== 'contractData') throw new Error('contract instance not found');
    const v = data.contractData.val;
    if (v.type !== 'scvContractInstance') throw new Error('not a contract instance');
    const exe = v.instance.executable;
    if (exe.type !== 'contractExecutableWasm') throw new Error('not a wasm contract');
    return hex(exe.wasmHash.value);
  }
  const tx = new TransactionBuilder(new Account(DUMMY, '0'), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(read.contract).call(read.method, ...(read.args ?? []).map(scArg)))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error.split('\n')[0]);
  return sim.result?.retval ? native(sim.result.retval) : undefined;
}

/** All of a claim's live reads, in order; the first error stops them. */
export async function proofState(proof: Proof, rpcUrl = RPC): Promise<{ values: unknown[]; error?: string }> {
  const values: unknown[] = [];
  for (const r of proof.state ?? []) {
    try {
      values.push(await readState(r, rpcUrl));
    } catch (e) {
      return { values, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { values };
}

/**
 * Capture return values and events from Soroban RPC (while it still has the transactions) and keep only
 * entries whose hash matches the result. Used by `npm run judge -- --snapshot`; read-only.
 */
export async function captureEvidence(hashes: string[], rpcUrl = RPC): Promise<{ txs: Record<string, EvidenceTx>; missing: string[] }> {
  const server = new rpc.Server(rpcUrl);
  const txs: Record<string, EvidenceTx> = {};
  const missing: string[] = [];
  for (const h of hashes) {
    const r = await server.getTransaction(h);
    if (r.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      missing.push(h);
      continue;
    }
    const events = (r.events?.contractEventsXdr ?? []).flat();
    const ev: EvidenceTx = {
      returnValue: (r.returnValue ?? xdr.ScVal.scvVoid()).toXDR('base64'),
      events: events.map((e) => e.toXDR('base64')),
    };
    const want = successHash(r.resultXdr.toXDR('base64'));
    if (want !== (await evidenceHash(ev))) missing.push(h);
    else txs[h] = ev;
  }
  return { txs, missing };
}
