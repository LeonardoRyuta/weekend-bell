// Contract calls made by a smart account, with fees paid by OpenZeppelin Channels.
//
//   simulate (placeholder source, recording auth) -> sign the wallet's auth entries
//   (Quick-trades session key if it covers every context, else the owner on rule 0)
//   -> Channels { func, auth } -> poll RPC for the result.
//
// Signatures commit to the exact token amounts inside the call. If the pool moves between
// simulation and inclusion, the signed auth no longer matches and the call fails (enforce
// simulation at Channels, or on chain). Silent signers then re-simulate, re-sign and resubmit,
// up to 3 times. A passkey would prompt again, so for passkeys we stop and say so.
//
// If Channels is unreachable and the owner has a classic G-key with test XLM (or Friendbot can
// fund it), the same signed call is sent as a normal self-paid transaction from that key.

import { Account, Address, BASE_FEE, Operation, TransactionBuilder, rpc, xdr, type Transaction } from '@stellar/stellar-sdk';
import { ChannelsError, type ChannelsClient } from './channels';
import { contextsOf, entryAddress, type AuthContext } from './auth';
import type { SmartOwner } from './owners';

/** Something that can sign whole classic transactions and pay fees (fallback only). */
export interface FeePayer {
  address: string;
  sign(txXdr: string): Promise<string>;
  /** Make sure the account exists with test XLM (Friendbot). */
  ensureFunded(): Promise<void>;
}

/** A session-key signer that may cover some auth contexts (see session.ts). */
export interface SessionCover {
  /** Rule ids for these contexts if the session covers all of them, else null. */
  ruleIdsFor(contexts: AuthContext[], latestLedger: number): number[] | null;
  signEntry(entry: xdr.SorobanAuthorizationEntry, wallet: string, ruleIds: number[], expiration: number, networkPassphrase: string): Promise<xdr.SorobanAuthorizationEntry>;
}

export interface SmartInvokeDeps {
  server: rpc.Server;
  networkPassphrase: string;
  /** Any existing account, used only as the simulation source. */
  simSource: string;
  channels: ChannelsClient | null;
  owner: SmartOwner;
  session?: SessionCover | null;
  feePayer?: (() => FeePayer | null) | null;
  /** Called before each extra attempt (for a "retrying" hint). */
  onRetry?: (attempt: number) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Signature lifetime in ledgers (~5 s each). */
  signatureLedgers?: number;
}

export interface SmartInvokeResult {
  hash: string;
  returnValue?: xdr.ScVal;
  /** Fees paid by Channels (true) or by the fallback G-account (false). */
  sponsored: boolean;
  /** Which signer authorized: the Quick-trades session key or the owner. */
  signedBy: 'session' | 'owner';
  attempts: number;
}

export const MAX_AUTH_RETRIES = 3;

/** Thrown when the price moved after a prompting signer (passkey) signed. */
export class PriceMovedError extends Error {
  constructor() {
    super('The price moved while you were confirming. Confirm again.');
    this.name = 'PriceMovedError';
  }
}

/** Simulation failure, carrying the raw RPC text so callers can map contract errors. */
export class SimulationFailed extends Error {
  constructor(readonly raw: string) {
    super(raw);
    this.name = 'SimulationFailed';
  }
}

export function isRetriable(e: unknown): boolean {
  if (e instanceof ChannelsError) return e.failure === 'auth' || (e.failure === 'onchain' && !/Error\(Contract, #\d+\)/.test(e.detail ?? ''));
  if (e instanceof OnchainFailed) return true;
  return false;
}

export class OnchainFailed extends Error {
  constructor(readonly hash: string) {
    super(`The transaction failed on the ledger: ${hash}`);
    this.name = 'OnchainFailed';
  }
}

/** Runs `attempt` until it succeeds or fails with a non-retriable error; at most 1 + retries tries. */
export async function withAuthRetry<T>(attempt: (n: number) => Promise<T>, opts: { retries?: number; canRetry?: (e: unknown) => boolean; onRetry?: (n: number) => void } = {}): Promise<T> {
  const retries = opts.retries ?? MAX_AUTH_RETRIES;
  const canRetry = opts.canRetry ?? isRetriable;
  for (let n = 1; ; n++) {
    try {
      return await attempt(n);
    } catch (e) {
      if (n > retries || !canRetry(e)) throw e;
      opts.onRetry?.(n + 1);
    }
  }
}

async function simulate(deps: SmartInvokeDeps, op: xdr.Operation): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const tx = new TransactionBuilder(new Account(deps.simSource, '0'), { fee: BASE_FEE, networkPassphrase: deps.networkPassphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const sim = await deps.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new SimulationFailed(sim.error);
  return sim as rpc.Api.SimulateTransactionSuccessResponse;
}

/** Waits for a hash Channels (or RPC) accepted, returning the result value. */
export async function pollResult(server: rpc.Server, hash: string, sleep: (ms: number) => Promise<void>, tries = 40): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  for (let i = 0; i < tries; i++) {
    const got = await server.getTransaction(hash).catch(() => null);
    if (got?.status === rpc.Api.GetTransactionStatus.SUCCESS) return got;
    if (got?.status === rpc.Api.GetTransactionStatus.FAILED) throw new OnchainFailed(hash);
    await sleep(i === 0 ? 300 : 1000);
  }
  throw new Error(`Timed out waiting for ${hash}. Check it on stellar.expert.`);
}

/** Signs every auth entry that belongs to `wallet`. */
export async function signForWallet(
  deps: SmartInvokeDeps,
  wallet: string,
  entries: xdr.SorobanAuthorizationEntry[],
  latestLedger: number,
  hostFunction?: xdr.HostFunction,
): Promise<{ auth: xdr.SorobanAuthorizationEntry[]; signedBy: 'session' | 'owner' }> {
  const expiration = latestLedger + (deps.signatureLedgers ?? 60);
  let signedBy: 'session' | 'owner' = 'owner';
  const out: xdr.SorobanAuthorizationEntry[] = [];
  for (const e of entries) {
    const who = entryAddress(e);
    if (who !== wallet) {
      // Not ours (e.g. source-account credentials). Channels refuses unsigned address entries.
      if (who !== null) throw new Error(`This call also needs a signature from ${who}.`);
      out.push(e);
      continue;
    }
    const ctx = contextsOf(e);
    const sessionIds = !hostFunction && deps.session ? deps.session.ruleIdsFor(ctx, latestLedger) : null;
    if (sessionIds) {
      out.push(await deps.session!.signEntry(e, wallet, sessionIds, expiration, deps.networkPassphrase));
      signedBy = 'session';
    } else {
      out.push(
        await deps.owner.signEntry(e, { wallet, ruleIds: ctx.map(() => 0), expiration, networkPassphrase: deps.networkPassphrase, hostFunction }),
      );
    }
  }
  return { auth: out, signedBy };
}

/** Sends `{func, auth}` via Channels, or self-paid from the fallback G-key if Channels is unavailable. */
export async function submitSponsored(
  deps: SmartInvokeDeps,
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
): Promise<{ hash: string; result: rpc.Api.GetSuccessfulTransactionResponse; sponsored: boolean }> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let unavailable: ChannelsError | null = null;
  if (deps.channels) {
    try {
      const { hash } = await deps.channels.submitSoroban(
        func.toXdr('base64'),
        auth.map((a) => a.toXdr('base64')),
      );
      return { hash, result: await pollResult(deps.server, hash, sleep), sponsored: true };
    } catch (e) {
      if (!(e instanceof ChannelsError) || e.failure !== 'unavailable') throw e;
      unavailable = e;
    }
  }
  const payer = deps.feePayer?.() ?? null;
  if (!payer) throw unavailable ?? new Error('No fee sponsor is available for this account.');
  await payer.ensureFunded();
  const source = await deps.server.getAccount(payer.address);
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: deps.networkPassphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(120)
    .build();
  let prepared: Transaction;
  try {
    prepared = await deps.server.prepareTransaction(tx);
  } catch (e) {
    throw new SimulationFailed(e instanceof Error ? e.message : String(e));
  }
  const signed = TransactionBuilder.fromXDR(await payer.sign(prepared.toXDR()), deps.networkPassphrase) as Transaction;
  const sent = await deps.server.sendTransaction(signed);
  if (sent.status === 'ERROR') throw new Error('The network refused the transaction.');
  return { hash: sent.hash, result: await pollResult(deps.server, sent.hash, sleep), sponsored: false };
}

export function invokeFunc(contractId: string, method: string, args: xdr.ScVal[]): xdr.HostFunction {
  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({ contractAddress: new Address(contractId).toScAddress(), functionName: method, args }),
  );
}

/** contract.method(args) as smart account `wallet`. */
export async function smartInvoke(deps: SmartInvokeDeps, wallet: string, contractId: string, method: string, args: xdr.ScVal[], opts: { admin?: boolean } = {}): Promise<SmartInvokeResult> {
  const func = invokeFunc(contractId, method, args);
  const op = Operation.invokeHostFunction({ func, auth: [] });
  let signedBy: 'session' | 'owner' = 'owner';
  let attempts = 0;
  const run = async () => {
    attempts++;
    const sim = await simulate(deps, op);
    const signed = await signForWallet(deps, wallet, sim.result?.auth ?? [], sim.latestLedger, opts.admin ? func : undefined);
    signedBy = signed.signedBy;
    return submitSponsored(deps, func, signed.auth);
  };
  const out = await withAuthRetry(run, {
    // A passkey would prompt again on every retry: only silent signers retry by themselves.
    canRetry: (e) => isRetriable(e) && (signedBy === 'session' || !deps.owner.prompts),
    onRetry: deps.onRetry,
  }).catch((e) => {
    if (isRetriable(e) && signedBy === 'owner' && deps.owner.prompts) throw new PriceMovedError();
    throw e;
  });
  return { hash: out.hash, returnValue: out.result.returnValue, sponsored: out.sponsored, signedBy, attempts };
}
