// Who owns a smart account and signs for it: an ed25519 key (Privy's embedded wallet or the quick
// demo key) or a passkey (see passkey.ts). Owners sign Soroban auth entries, never whole transactions.

import { Keypair, StrKey, type xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { signWalletEntry, type DigestSigner } from './auth';
import { ed25519Signer } from './account';

export type OwnerKind = 'privy' | 'burner' | 'passkey';

export interface SignEntryOptions {
  wallet: string;
  ruleIds: number[];
  expiration: number;
  networkPassphrase: string;
  /** Set for account admin calls (add/remove_context_rule); passkey signing needs it. */
  hostFunction?: xdr.HostFunction;
}

export interface SmartOwner {
  readonly kind: OwnerKind;
  /** "your Google account (me@x.com)", "the demo key", "your passkey". */
  readonly label: string;
  /** True when every owner signature shows a prompt (passkeys: Face ID / fingerprint). */
  readonly prompts: boolean;
  /** 32-byte ed25519 public key, for ed25519 owners (address derivation). */
  readonly publicKey?: Uint8Array;
  /** Passkey owners know their account address up front. */
  readonly knownAddress?: string;
  signEntry(entry: xdr.SorobanAuthorizationEntry, opts: SignEntryOptions): Promise<xdr.SorobanAuthorizationEntry>;
}

/** An ed25519 owner from a raw "sign these 32 bytes" function. */
export class Ed25519Owner implements SmartOwner {
  readonly prompts = false;
  constructor(
    readonly kind: Exclude<OwnerKind, 'passkey'>,
    readonly label: string,
    readonly publicKey: Uint8Array,
    private readonly verifier: string,
    private readonly signDigest: (digest: Uint8Array) => Promise<Uint8Array>,
  ) {}

  digestSigner(): DigestSigner {
    return { signer: ed25519Signer(this.publicKey, this.verifier), signAuthDigest: this.signDigest };
  }

  signEntry(entry: xdr.SorobanAuthorizationEntry, opts: SignEntryOptions): Promise<xdr.SorobanAuthorizationEntry> {
    return signWalletEntry(entry, opts.wallet, [this.digestSigner()], opts);
  }
}

/** The quick demo key (or any local Keypair): signs silently in the browser. */
export function keypairOwner(kp: Keypair, verifier: string, label = 'the demo key'): Ed25519Owner {
  return new Ed25519Owner('burner', label, kp.rawPublicKey(), verifier, async (d) => kp.sign(Buffer.from(d)));
}

export type RawHashSigner = (input: { address: string; chainType: 'stellar'; hash: `0x${string}` }) => Promise<{ signature: `0x${string}` }>;

/**
 * Privy's embedded Stellar wallet as the owner: `signRawHash` signs the 32-byte auth digest with
 * the same ed25519 key that backs its G-address. We verify every signature before using it.
 */
export function privyOwner(gAddress: string, signRawHash: RawHashSigner, verifier: string, label: string): Ed25519Owner {
  const pub = StrKey.decodeEd25519PublicKey(gAddress);
  const kp = Keypair.fromPublicKey(gAddress);
  return new Ed25519Owner('privy', label, pub, verifier, async (digest) => {
    const d = Buffer.from(digest);
    const { signature } = await signRawHash({ address: gAddress, chainType: 'stellar', hash: `0x${d.toString('hex')}` });
    const sig = Buffer.from(signature.replace(/^0x/, ''), 'hex');
    if (sig.length !== 64 || !kp.verify(d, sig)) throw new Error('Your sign-in wallet returned a signature that does not match.');
    return sig;
  });
}
