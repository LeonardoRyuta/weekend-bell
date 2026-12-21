// Signing Soroban auth entries for an OpenZeppelin smart account (v0.8.0, "preimage-v1" digest).
//
// A smart-account signature is an AuthPayload { context_rule_ids: Vec<u32>, signers: Map<Signer, Bytes> }
// over auth_digest = sha256(AuthDigestPreimage { account, signature_payload, context_rule_ids }).
// One rule id per auth context, in the order the host visits them (root, then sub-invocations
// depth-first). Protocol 27 (CAP-71-02) added `sorobanCredentialsAddressV2`; testnet simulation
// returns it, so the credential variant is always kept as it came.

import { Address, StrKey, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { computeEntryAuthDigest, signerToScVal, type AuthDigestScheme } from 'smart-account-kit';

/** A smart-account signer that signs the 32-byte auth digest (ed25519 key, Privy, passkey…). */
export interface DigestSigner {
  /** The on-chain signer: External(verifier, publicKeyBytes). */
  readonly signer: { tag: 'External'; values: [string, Buffer] };
  signAuthDigest(digest: Uint8Array): Promise<Uint8Array>;
}

/** C… (contract) address, i.e. a smart account rather than a classic G… account. */
export function isContractAddress(a: string | null | undefined): a is string {
  return !!a && StrKey.isValidContract(a);
}

export type AddressCredsType = 'sorobanCredentialsAddress' | 'sorobanCredentialsAddressV2';

/** The address credentials of an entry (V1 or V2), or null for source-account credentials. */
export function addressCreds(entry: xdr.SorobanAuthorizationEntry): { type: AddressCredsType; creds: xdr.SorobanAddressCredentials } | null {
  const c = entry.credentials;
  if (c.type === 'sorobanCredentialsAddress') return { type: c.type, creds: c.address };
  if (c.type === 'sorobanCredentialsAddressV2') return { type: c.type, creds: c.addressV2 };
  return null;
}

/** Who must sign this entry (G… or C…), or null for source-account credentials. */
export function entryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const a = addressCreds(entry);
  return a ? Address.fromScAddress(a.creds.address).toString() : null;
}

/** One auth context per invocation node: root first, then children depth-first. */
export interface AuthContext {
  /** Contract called (C…), or null for a create-contract context. */
  contract: string | null;
  fn: string;
}

export function contextsOf(entry: xdr.SorobanAuthorizationEntry): AuthContext[] {
  const out: AuthContext[] = [];
  const walk = (inv: xdr.SorobanAuthorizedInvocation) => {
    const f = inv.function;
    if (f.type === 'sorobanAuthorizedFunctionTypeContractFn') {
      const c = f.contractFn;
      out.push({ contract: Address.fromScAddress(c.contractAddress).toString(), fn: c.functionName.toString() });
    } else {
      out.push({ contract: null, fn: 'create_contract' });
    }
    for (const child of inv.subInvocations) walk(child);
  };
  walk(entry.rootInvocation);
  return out;
}

/** AuthPayload ScVal. Struct fields are a symbol-keyed map in name order. */
export function authPayloadScVal(ruleIds: number[], sigs: Array<{ signer: DigestSigner['signer']; signature: Uint8Array }>): xdr.ScVal {
  const entries = sigs
    .map((s) => new xdr.ScMapEntry({ key: signerToScVal(s.signer as never), val: xdr.ScVal.scvBytes(Buffer.from(s.signature)) }))
    // Soroban maps must be sorted by key; compare the XDR encodings (equal-type keys sort the same way).
    .sort((a, b) => Buffer.compare(Buffer.from(a.key.toXdr()), Buffer.from(b.key.toXdr())));
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('context_rule_ids'), val: xdr.ScVal.scvVec(ruleIds.map((r) => xdr.ScVal.scvU32(r))) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('signers'), val: xdr.ScVal.scvMap(entries) }),
  ]);
}

/** Same entry with new address credentials, keeping the V1/V2 variant. */
export function withCredentials(entry: xdr.SorobanAuthorizationEntry, type: AddressCredsType, next: xdr.SorobanAddressCredentials): xdr.SorobanAuthorizationEntry {
  const credentials =
    type === 'sorobanCredentialsAddressV2' ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(next) : xdr.SorobanCredentials.sorobanCredentialsAddress(next);
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: entry.rootInvocation });
}

export interface SignWalletEntryOptions {
  networkPassphrase: string;
  /** Signature expiration ledger. */
  expiration: number;
  /** One rule id per auth context (see contextsOf). */
  ruleIds: number[];
  scheme?: AuthDigestScheme;
}

/**
 * Signs `entry` for `wallet` with ed25519-style digest signers. Entries for other addresses are
 * returned untouched. Unlike the kit's generic helper this also signs account admin calls
 * (add/remove_context_rule), which the owner key is allowed to do.
 */
export async function signWalletEntry(
  entry: xdr.SorobanAuthorizationEntry,
  wallet: string,
  signers: DigestSigner[],
  opts: SignWalletEntryOptions,
): Promise<xdr.SorobanAuthorizationEntry> {
  const ac = addressCreds(entry);
  if (!ac || Address.fromScAddress(ac.creds.address).toString() !== wallet) return entry;
  const n = contextsOf(entry).length;
  if (opts.ruleIds.length !== n) throw new Error(`Expected ${n} context rule ids for this authorization, got ${opts.ruleIds.length}.`);
  const { authDigest } = computeEntryAuthDigest(opts.networkPassphrase, entry.toXdr('base64'), opts.expiration, opts.ruleIds, opts.scheme ?? 'preimage-v1');
  const sigs = [];
  for (const s of signers) sigs.push({ signer: s.signer, signature: await s.signAuthDigest(authDigest) });
  const next = new xdr.SorobanAddressCredentials({
    address: ac.creds.address,
    nonce: ac.creds.nonce,
    signatureExpirationLedger: opts.expiration,
    signature: authPayloadScVal(opts.ruleIds, sigs),
  });
  return withCredentials(entry, ac.type, next);
}

/** Reads back the rule ids and signer count from a signed smart-account entry (for tests and checks). */
export function readAuthPayload(entry: xdr.SorobanAuthorizationEntry): { ruleIds: number[]; signers: number } | null {
  const ac = addressCreds(entry);
  if (!ac) return null;
  const sig = ac.creds.signature;
  if (sig.type !== 'scvMap') return null;
  const m = sig.map ?? [];
  const field = (name: string) => m.find((e) => e.key.type === 'scvSymbol' && e.key.sym.toString() === name)?.val;
  const ids = field('context_rule_ids');
  const signers = field('signers');
  return {
    ruleIds: ids?.type === 'scvVec' ? (ids.vec ?? []).map((v) => (v.type === 'scvU32' ? v.u32 : -1)) : [],
    signers: signers?.type === 'scvMap' ? (signers.map ?? []).length : 0,
  };
}
