// Quick trades: an optional session key that can trade without a prompt, within limits.
//
// Two extra context rules on the smart account, both signed by a fresh browser key and both
// expiring at the next Monday bell (09:30 ET):
//   rule A  CallContract(Weekend Bell)   signers [session]
//   rule B  CallContract(test USDC)      signers [session] + spending limit: 100 tUSDC over the whole window
// buy() needs [A, B] (it moves tUSDC out of the wallet); sell/claim/refund need only [A].
// Caveat (testnet, documented in the UI): rule B caps the amount, not the recipient, so a leaked
// session key could move up to the cap to anyone. Turning Quick trades off removes both rules.

import { Address, Keypair, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { signWalletEntry, type AuthContext } from './auth';
import { ed25519Signer } from './account';
import type { SessionCover } from './invoke';
import type { KeyStore } from './channels';
import { weekendWindow } from '../nytime';

export const SESSION_STORE = 'weekend-bell.quick-trades.v1';
/** 100 tUSDC (7 decimals). */
export const QUICK_TRADES_CAP = 100n * 10_000_000n;
export const LEDGER_SECONDS = 5;

export interface QuickTradesRecord {
  wallet: string;
  /** Weekend Bell contract the rules are scoped to. */
  wb: string;
  token: string;
  /** Session key secret (testnet; kept in this browser only). */
  secret: string;
  ruleA: number;
  ruleB: number;
  validUntilLedger: number;
  /** Wall-clock expiry (ms), for display. */
  untilMs: number;
  /** Cap in token base units, as a decimal string. */
  cap: string;
}

export interface QuickTradesPlan {
  validUntilLedger: number;
  untilMs: number;
  /** Spending-limit window: the whole session, so the cap is a total, not per day. */
  periodLedgers: number;
  cap: bigint;
}

/** Expiry at the next Monday 09:30 ET (or the current weekend's), as a ledger number. */
export function planQuickTrades(nowMs: number, latestLedger: number, cap = QUICK_TRADES_CAP): QuickTradesPlan {
  const untilMs = weekendWindow(new Date(nowMs)).mondayBell.getTime();
  const ledgers = Math.max(60, Math.ceil((untilMs - nowMs) / 1000 / LEDGER_SECONDS));
  return { validUntilLedger: latestLedger + ledgers, untilMs, periodLedgers: ledgers, cap };
}

const sym = (s: string) => xdr.ScVal.scvSymbol(s);

/** add_context_rule(context_type, name, valid_until, signers, policies) arguments. */
export function addRuleArgs(opts: {
  target: string;
  name: string;
  validUntilLedger: number;
  sessionPub: Uint8Array;
  ed25519Verifier: string;
  spendingLimit?: { policy: string; cap: bigint; periodLedgers: number };
}): xdr.ScVal[] {
  const [verifier, key] = ed25519Signer(opts.sessionPub, opts.ed25519Verifier).values;
  const signer = xdr.ScVal.scvVec([sym('External'), new Address(verifier).toScVal(), xdr.ScVal.scvBytes(key)]);
  const policies = opts.spendingLimit
    ? xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: new Address(opts.spendingLimit.policy).toScVal(),
          // SpendingLimitAccountParams { period_ledgers: u32, spending_limit: i128 } (fields in name order)
          val: xdr.ScVal.scvMap([
            new xdr.ScMapEntry({ key: sym('period_ledgers'), val: xdr.ScVal.scvU32(opts.spendingLimit.periodLedgers) }),
            new xdr.ScMapEntry({ key: sym('spending_limit'), val: nativeToScVal(opts.spendingLimit.cap, { type: 'i128' }) }),
          ]),
        }),
      ])
    : xdr.ScVal.scvMap([]);
  return [
    xdr.ScVal.scvVec([sym('CallContract'), new Address(opts.target).toScVal()]),
    xdr.ScVal.scvString(opts.name),
    xdr.ScVal.scvU32(opts.validUntilLedger),
    xdr.ScVal.scvVec([signer]),
    policies,
  ];
}

/** The rule id from add_context_rule's return value (a ContextRule struct). */
export function ruleIdFrom(ret: xdr.ScVal | undefined): number {
  if (!ret) throw new Error('add_context_rule returned nothing.');
  const v = scValToNative(ret) as { id?: number | bigint };
  if (v?.id === undefined) throw new Error('add_context_rule returned no rule id.');
  return Number(v.id);
}

/**
 * Which rule ids a session covers for these auth contexts, or null if any context is outside it
 * (then the owner signs). WB calls -> rule A; token.transfer -> rule B (spending limit).
 */
export function sessionRuleIds(rec: Pick<QuickTradesRecord, 'wb' | 'token' | 'ruleA' | 'ruleB' | 'validUntilLedger'>, contexts: AuthContext[], latestLedger: number): number[] | null {
  // Leave a margin so a signature never outlives the rule.
  if (latestLedger + 12 >= rec.validUntilLedger || contexts.length === 0) return null;
  const ids: number[] = [];
  for (const c of contexts) {
    if (c.contract === rec.wb) ids.push(rec.ruleA);
    else if (c.contract === rec.token && c.fn === 'transfer') ids.push(rec.ruleB);
    else return null;
  }
  return ids;
}

export class QuickTradesStore {
  constructor(private readonly store: KeyStore | null) {}

  private all(): Record<string, QuickTradesRecord> {
    try {
      return JSON.parse(this.store?.getItem(SESSION_STORE) ?? '{}') as Record<string, QuickTradesRecord>;
    } catch {
      return {};
    }
  }

  private static key(wallet: string, wb: string) {
    return `${wallet}:${wb}`;
  }

  get(wallet: string, wb: string, nowMs = Date.now()): QuickTradesRecord | null {
    const r = this.all()[QuickTradesStore.key(wallet, wb)];
    if (!r) return null;
    if (r.untilMs <= nowMs) return null;
    return r;
  }

  /** Includes expired records (to clean their rules up). */
  getAny(wallet: string, wb: string): QuickTradesRecord | null {
    return this.all()[QuickTradesStore.key(wallet, wb)] ?? null;
  }

  put(r: QuickTradesRecord): void {
    const all = this.all();
    all[QuickTradesStore.key(r.wallet, r.wb)] = r;
    this.store?.setItem(SESSION_STORE, JSON.stringify(all));
  }

  remove(wallet: string, wb: string): void {
    const all = this.all();
    delete all[QuickTradesStore.key(wallet, wb)];
    this.store?.setItem(SESSION_STORE, JSON.stringify(all));
  }
}

/** A SessionCover for invoke.ts backed by a stored record. */
export function sessionCover(rec: QuickTradesRecord, ed25519Verifier: string): SessionCover {
  const kp = Keypair.fromSecret(rec.secret);
  const signer = { signer: ed25519Signer(kp.rawPublicKey(), ed25519Verifier), signAuthDigest: async (d: Uint8Array) => kp.sign(Buffer.from(d)) };
  return {
    ruleIdsFor: (contexts, latestLedger) => sessionRuleIds(rec, contexts, latestLedger),
    signEntry: (entry, wallet, ruleIds, expiration, networkPassphrase) => signWalletEntry(entry, wallet, [signer], { ruleIds, expiration, networkPassphrase }),
  };
}
