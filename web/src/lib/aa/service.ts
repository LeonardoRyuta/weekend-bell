// The app's smart-account service: finds or creates the account for an owner, runs its contract
// calls with sponsored fees, and turns Quick trades on and off. One instance per testnet client.

import { Keypair, rpc, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import type { AaConfig } from './config';
import { ChannelsClient, type KeyStore } from './channels';
import { MAX_SALT_INDEX, buildDeploy, contractWasmHash, deriveAddress, inspectAccount } from './account';
import { invokeFunc, smartInvoke, submitSponsored, type FeePayer, type SmartInvokeDeps, type SmartInvokeResult } from './invoke';
import type { SmartOwner } from './owners';
import { QuickTradesStore, addRuleArgs, planQuickTrades, ruleIdFrom, sessionCover, type QuickTradesRecord } from './session';

const INDEX_STORE = 'weekend-bell.smart-accounts.v1';
const ruleU32 = (n: number) => xdr.ScVal.scvU32(n);

export interface SmartAccountsEnv {
  cfg: AaConfig;
  rpcUrl: string;
  networkPassphrase: string;
  /** Any existing account; simulation source only. */
  simSource: string;
  store: KeyStore | null;
  fetchFn?: typeof fetch;
}

export class SmartAccounts {
  readonly cfg: AaConfig;
  readonly channels: ChannelsClient;
  readonly quick: QuickTradesStore;
  readonly server: rpc.Server;
  constructor(readonly env: SmartAccountsEnv) {
    this.cfg = env.cfg;
    this.server = new rpc.Server(env.rpcUrl, { allowHttp: env.rpcUrl.startsWith('http://') });
    this.channels = new ChannelsClient({ baseUrl: env.cfg.channelsUrl, store: env.store, fetchFn: env.fetchFn });
    this.quick = new QuickTradesStore(env.store);
  }

  private indexes(): Record<string, number> {
    try {
      return JSON.parse(this.env.store?.getItem(INDEX_STORE) ?? '{}') as Record<string, number>;
    } catch {
      return {};
    }
  }

  private setIndex(pubHex: string, i: number) {
    const all = this.indexes();
    all[pubHex] = i;
    this.env.store?.setItem(INDEX_STORE, JSON.stringify(all));
  }

  /**
   * The account address for an owner. Ed25519 owners: the first derived address that is either
   * free or verifiably ours (skipping squatted ones). Passkeys: the kit's address.
   */
  async addressFor(owner: SmartOwner): Promise<string> {
    if (owner.knownAddress) return owner.knownAddress;
    const pub = owner.publicKey!;
    const pubHex = Buffer.from(pub).toString('hex');
    const start = this.indexes()[pubHex] ?? 0;
    for (let i = start; i <= MAX_SALT_INDEX; i++) {
      const address = deriveAddress(pub, this.cfg, this.env.networkPassphrase, i);
      const st = await inspectAccount(this.server, this.env.rpcUrl, this.env.networkPassphrase, address, pub, this.cfg);
      if (st.kind !== 'squatted') {
        if (i !== start) this.setIndex(pubHex, i);
        return address;
      }
    }
    throw new Error('Could not find a free account address for this key. Try another sign-in method.');
  }

  async isDeployed(address: string): Promise<boolean> {
    return (await contractWasmHash(this.server, address)) !== null;
  }

  /**
   * Deploys the owner's account if needed (sponsored), then checks it is ours. Returns the
   * address and the deploy hash when one was sent.
   */
  async ensureDeployed(owner: SmartOwner, feePayer?: () => FeePayer | null): Promise<{ address: string; hash?: string; sponsored?: boolean }> {
    if (owner.knownAddress) return { address: owner.knownAddress };
    const pub = owner.publicKey!;
    const pubHex = Buffer.from(pub).toString('hex');
    for (let attempt = 0; attempt <= MAX_SALT_INDEX; attempt++) {
      const address = await this.addressFor(owner);
      if (await this.isDeployed(address)) return { address };
      const i = this.indexes()[pubHex] ?? 0;
      const latest = await this.server.getLatestLedger();
      const d = await buildDeploy(pub, this.cfg, this.env.networkPassphrase, latest.sequence, i);
      if (d.address !== address) throw new Error('Internal error: deploy address mismatch.');
      let sent: { hash: string; sponsored: boolean } | null = null;
      try {
        sent = await submitSponsored(this.deps(owner, feePayer), d.func, d.auth);
      } catch (e) {
        // Someone deployed at this address in the meantime: re-check below.
        if (!(await this.isDeployed(address))) throw e;
      }
      const st = await inspectAccount(this.server, this.env.rpcUrl, this.env.networkPassphrase, address, pub, this.cfg);
      if (st.kind === 'ours') return { address, hash: sent?.hash, sponsored: sent?.sponsored };
      // Front-run with other signers: move to the next salt and try again.
      this.setIndex(pubHex, i + 1);
    }
    throw new Error('Could not create your account. Try again in a minute.');
  }

  deps(owner: SmartOwner, feePayer?: (() => FeePayer | null) | null, session?: QuickTradesRecord | null): SmartInvokeDeps {
    return {
      server: this.server,
      networkPassphrase: this.env.networkPassphrase,
      simSource: this.env.simSource,
      channels: this.channels,
      owner,
      session: session ? sessionCover(session, this.cfg.ed25519Verifier) : null,
      feePayer: feePayer ?? null,
    };
  }

  /** A call made by `wallet`, signed by Quick trades when it covers the call, else by the owner. */
  invoke(owner: SmartOwner, wallet: string, contractId: string, method: string, args: xdr.ScVal[], opts: { wb?: string; feePayer?: () => FeePayer | null } = {}): Promise<SmartInvokeResult> {
    const rec = opts.wb ? this.quick.get(wallet, opts.wb) : null;
    return smartInvoke(this.deps(owner, opts.feePayer, rec), wallet, contractId, method, args);
  }

  /** Turns Quick trades on: two owner-signed rule additions. Returns the stored record. */
  async enableQuickTrades(owner: SmartOwner, wallet: string, wb: string, token: string, opts: { nowMs?: number; feePayer?: () => FeePayer | null } = {}): Promise<{ record: QuickTradesRecord; hashes: string[] }> {
    const existing = this.quick.get(wallet, wb, opts.nowMs);
    if (existing) return { record: existing, hashes: [] };
    // Clean up an expired session's rules first, so rule ids do not pile up.
    const stale = this.quick.getAny(wallet, wb);
    if (stale) await this.disableQuickTrades(owner, wallet, wb).catch(() => undefined);
    const latest = (await this.server.getLatestLedger()).sequence;
    const plan = planQuickTrades(opts.nowMs ?? Date.now(), latest);
    const session = Keypair.random();
    const deps = this.deps(owner, opts.feePayer);
    const add = async (target: string, name: string, limit: boolean) => {
      const args = addRuleArgs({
        target,
        name,
        validUntilLedger: plan.validUntilLedger,
        sessionPub: session.rawPublicKey(),
        ed25519Verifier: this.cfg.ed25519Verifier,
        spendingLimit: limit ? { policy: this.cfg.spendingLimitPolicy, cap: plan.cap, periodLedgers: plan.periodLedgers } : undefined,
      });
      const r = await smartInvoke(deps, wallet, wallet, 'add_context_rule', args, { admin: true });
      return { id: ruleIdFrom(r.returnValue), hash: r.hash };
    };
    const a = await add(wb, 'wb-quick', false);
    let b: { id: number; hash: string };
    try {
      b = await add(token, 'usdc-cap', true);
    } catch (e) {
      // Do not leave a half-enabled session behind.
      await smartInvoke(deps, wallet, wallet, 'remove_context_rule', [ruleU32(a.id)], { admin: true }).catch(() => undefined);
      throw e;
    }
    const record: QuickTradesRecord = {
      wallet,
      wb,
      token,
      secret: session.secret(),
      ruleA: a.id,
      ruleB: b.id,
      validUntilLedger: plan.validUntilLedger,
      untilMs: plan.untilMs,
      cap: plan.cap.toString(),
    };
    this.quick.put(record);
    return { record, hashes: [a.hash, b.hash] };
  }

  /** Turns Quick trades off: removes both rules (owner-signed) and forgets the session key. */
  async disableQuickTrades(owner: SmartOwner, wallet: string, wb: string, feePayer?: () => FeePayer | null): Promise<string[]> {
    const rec = this.quick.getAny(wallet, wb);
    if (!rec) return [];
    // Forget the key first: even if removal fails, this browser stops using it.
    this.quick.remove(wallet, wb);
    const deps = this.deps(owner, feePayer);
    const hashes: string[] = [];
    for (const id of [rec.ruleB, rec.ruleA]) {
      try {
        const r = await smartInvoke(deps, wallet, wallet, 'remove_context_rule', [ruleU32(id)], { admin: true });
        hashes.push(r.hash);
      } catch (e) {
        // Already gone (e.g. removed elsewhere) is fine.
        if (!/Error\(Contract, #\d+\)/.test(String((e as Error).message))) throw e;
      }
    }
    return hashes;
  }

  /** The host function for a call, for callers that need it (tests, scripts). */
  static func(contractId: string, method: string, args: xdr.ScVal[]): xdr.HostFunction {
    return invokeFunc(contractId, method, args);
  }
}
