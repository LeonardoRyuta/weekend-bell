// Who signs transactions. The web app routes every signature through `appSigner`, which forwards to
// the wallet the user picked: a Stellar wallet extension (via Stellar Wallets Kit), a Privy
// social-login wallet (Google or email), a passkey, or an in-browser demo key. Node scripts use
// KeypairSigner.
//
// Privy, passkey and demo-key users trade from a smart account (a C-address, see lib/aa): their key
// is the account's owner and signs authorizations, not transactions, and OpenZeppelin Channels pays
// the fees. Extension wallets keep their classic G-account.
import { Keypair, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import type { SmartOwner } from './aa/owners';

export interface Signer {
  /** Returns the address that will sign (asks the wallet for access if needed). */
  connect(networkPassphrase: string): Promise<string>;
  /** Signs a transaction envelope (base64 XDR) and returns the signed envelope. */
  sign(txXdr: string, networkPassphrase: string, address: string): Promise<string>;
  /** The owner of a smart account (C-address) this signer acts for, if any. */
  smartOwner?(): SmartOwner | null;
  /** A classic G-account that can pay fees itself when the sponsor is unavailable. */
  feePayer?(): { address: string; signer: Signer } | null;
}

/** How a wallet signs, so the UI can say "approve in your wallet" or nothing at all. */
export type WalletKind = 'extension' | 'privy' | 'burner' | 'passkey';

/** A signer with a name and whether each signature needs the user's click. */
export interface NamedSigner extends Signer {
  readonly kind: WalletKind;
  /** Short name for messages, e.g. "Varial" or "your Google wallet". */
  readonly label: string;
  /** True when every signature pops up a prompt the user has to approve. */
  readonly prompts: boolean;
  /** Set when this signer trades from a smart account. */
  readonly owner?: SmartOwner;
}

/**
 * A smart account (C-address) owned by a Privy key, the demo key or a passkey. It signs
 * authorizations through `owner`; `classic` (the same key's G-account, when there is one) only
 * signs whole transactions as a fallback fee payer.
 */
export class SmartAccountSigner implements NamedSigner {
  readonly kind: WalletKind;
  readonly prompts: boolean;
  private address: string | null = null;
  constructor(
    readonly owner: SmartOwner,
    private readonly resolve: () => Promise<string>,
    readonly label: string,
    readonly classic: (NamedSigner & { classicAddress: string }) | null = null,
  ) {
    this.kind = owner.kind;
    this.prompts = owner.prompts;
  }

  async connect(): Promise<string> {
    if (!this.address) this.address = await this.resolve();
    return this.address;
  }

  async sign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
    if (this.classic && address === this.classic.classicAddress) return this.classic.sign(txXdr, networkPassphrase, address);
    throw new Error('A smart account signs authorizations, not whole transactions.');
  }

  smartOwner(): SmartOwner {
    return this.owner;
  }

  feePayer(): { address: string; signer: Signer } | null {
    return this.classic ? { address: this.classic.classicAddress, signer: this.classic } : null;
  }
}

/** For tests, scripts and the in-browser burner: signs with a local keypair, no prompt. */
export class KeypairSigner implements NamedSigner {
  readonly kind = 'burner' as const;
  readonly prompts = false;
  constructor(
    private readonly kp: Keypair,
    readonly label = 'the demo wallet',
  ) {}

  get classicAddress(): string {
    return this.kp.publicKey();
  }

  async connect(): Promise<string> {
    return this.kp.publicKey();
  }

  async sign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
    if (address !== this.kp.publicKey()) throw new Error(`KeypairSigner holds ${this.kp.publicKey()}, not ${address}`);
    const tx = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
    tx.sign(this.kp);
    return tx.toXDR();
  }
}

/** The shape of Privy's `signRawHash` for extended chains (`@privy-io/react-auth/extended-chains`). */
export type SignRawHashFn = (input: { address: string; chainType: 'stellar'; hash: `0x${string}` }) => Promise<{ signature: `0x${string}` }>;

/**
 * Signs with a Privy embedded Stellar wallet. Privy signs a raw 32-byte hash with the wallet's
 * ed25519 key, so we hash the transaction ourselves (sha256 of the network-bound signature base),
 * check the signature against the address, and attach it as a DecoratedSignature.
 */
export class PrivySigner implements NamedSigner {
  readonly kind = 'privy' as const;
  readonly prompts = false;
  constructor(
    readonly address: string,
    private readonly signRawHash: SignRawHashFn,
    readonly label = 'your Privy wallet',
  ) {}

  get classicAddress(): string {
    return this.address;
  }

  async connect(): Promise<string> {
    return this.address;
  }

  async sign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
    if (address !== this.address) throw new Error(`This Privy wallet is ${this.address}, not ${address}`);
    const tx = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
    const hash = Buffer.from(tx.hash());
    const { signature } = await this.signRawHash({ address, chainType: 'stellar', hash: `0x${hash.toString('hex')}` });
    tx.addDecoratedSignature(decorate(address, hash, signature));
    return tx.toXDR();
  }
}

/** Turns a raw ed25519 signature (0x hex) over `hash` into a verified DecoratedSignature for `address`. */
export function decorate(address: string, hash: Buffer, signatureHex: string): xdr.DecoratedSignature {
  const sig = Buffer.from(signatureHex.replace(/^0x/, ''), 'hex');
  if (sig.length !== 64) throw new Error(`Expected a 64-byte ed25519 signature, got ${sig.length} bytes.`);
  const kp = Keypair.fromPublicKey(address);
  if (!kp.verify(hash, sig)) throw new Error('The wallet returned a signature that does not match this transaction.');
  return new xdr.DecoratedSignature({ hint: kp.signatureHint(), signature: sig });
}

/** Stellar Wallets Kit: Varial (formerly Freighter), xBull, Lobstr, Albedo, Rabet, Hana. Loaded lazily. */
export class WalletsKitSigner implements NamedSigner {
  readonly kind = 'extension' as const;
  readonly prompts = true;
  label = 'your wallet';

  async connect(networkPassphrase: string): Promise<string> {
    const { openWalletPicker } = await import('../wallet/kit');
    const { address, walletName } = await openWalletPicker(networkPassphrase);
    this.label = walletName;
    return address;
  }

  async sign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
    const { kitSign } = await import('../wallet/kit');
    return kitSign(txXdr, networkPassphrase, address);
  }
}

/** Forwards to whichever wallet is active. The app's single signer. */
export class AppSigner implements Signer {
  private inner: NamedSigner | null = null;

  use(s: NamedSigner | null): void {
    this.inner = s;
  }

  get current(): NamedSigner | null {
    return this.inner;
  }

  connect(networkPassphrase: string): Promise<string> {
    if (!this.inner) return Promise.reject(new Error('Choose a wallet first.'));
    return this.inner.connect(networkPassphrase);
  }

  sign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
    if (!this.inner) return Promise.reject(new Error('No wallet is connected.'));
    return this.inner.sign(txXdr, networkPassphrase, address);
  }

  smartOwner(): SmartOwner | null {
    return this.inner?.owner ?? null;
  }

  feePayer(): { address: string; signer: Signer } | null {
    return this.inner instanceof SmartAccountSigner ? this.inner.feePayer() : null;
  }
}

export const appSigner = new AppSigner();

/**
 * Kept for compatibility: StellarClient's default signer is `new FreighterSigner()`. It now routes
 * to `appSigner`, i.e. the wallet the user picked (Varial and other extensions, Privy, or burner).
 * @deprecated use `appSigner`.
 */
export class FreighterSigner implements Signer {
  connect(networkPassphrase: string): Promise<string> {
    return appSigner.connect(networkPassphrase);
  }
  sign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
    return appSigner.sign(txXdr, networkPassphrase, address);
  }
  smartOwner(): SmartOwner | null {
    return appSigner.smartOwner();
  }
  feePayer(): { address: string; signer: Signer } | null {
    return appSigner.feePayer();
  }
}
