// Passkey sign-in (Face ID, Touch ID, Windows Hello, a phone or a security key) through
// smart-account-kit. The passkey is the owner signer of an OZ smart account; the kit derives the
// address from the credential ID with its shared deployer, so the same passkey finds the same
// account on any device it syncs to. Loaded lazily: only people who pick "passkey" download it.
//
// The kit's relayer client expects the SDF relayer-proxy body; we point it at OpenZeppelin
// Channels by replacing its two send methods with our per-browser Channels client.
//
// The rpId is the page's host (leonardoryuta.github.io on Pages, localhost in dev), so a passkey
// made on one of them does not work on the other.

import type { SmartAccountConfig, SmartAccountKit } from 'smart-account-kit';
import type { xdr } from '@stellar/stellar-sdk';
import { ChannelsError, type ChannelsClient } from './channels';
import type { AaConfig } from './config';
import type { SignEntryOptions, SmartOwner } from './owners';

export interface PasskeyEnv {
  cfg: AaConfig;
  rpcUrl: string;
  networkPassphrase: string;
  channels: ChannelsClient;
  /** Tests and scripts only: e.g. a software authenticator (`webAuthn`) and in-memory `storage`. */
  kitOverrides?: Partial<SmartAccountConfig>;
}

let kitPromise: Promise<SmartAccountKit> | null = null;

/** Tests only: drop the cached kit. */
export function resetPasskeyKit(): void {
  kitPromise = null;
}

export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function' && window.isSecureContext;
}

export function loadPasskeyKit(env: PasskeyEnv): Promise<SmartAccountKit> {
  if (!kitPromise) {
    kitPromise = (async () => {
      const { SmartAccountKit, LocalStorageAdapter } = await import('smart-account-kit');
      const kit = new SmartAccountKit({
        rpcUrl: env.rpcUrl,
        networkPassphrase: env.networkPassphrase,
        accountWasmHash: env.cfg.accountWasmHash,
        webauthnVerifierAddress: env.cfg.webauthnVerifier,
        ed25519VerifierAddress: env.cfg.ed25519Verifier,
        storage: new LocalStorageAdapter('weekend-bell.passkeys.v1'),
        rpName: 'Weekend Bell',
        // Placeholder so the kit builds a relayer client; its send methods are replaced below.
        relayerUrl: env.cfg.channelsUrl,
        ...(env.kitOverrides ?? {}),
      });
      const relayer = kit.relayer as unknown as {
        send: (func: string, auth: string[]) => Promise<unknown>;
        sendXdr: (tx: unknown) => Promise<unknown>;
      };
      const wrap = async (p: Promise<{ hash: string; status?: string; transactionId?: string }>) => {
        try {
          const r = await p;
          return { success: true, hash: r.hash, status: r.status, transactionId: r.transactionId };
        } catch (e) {
          const ce = e instanceof ChannelsError ? e : null;
          return { success: false, error: ce?.detail ?? (e as Error).message, errorCode: ce?.code };
        }
      };
      relayer.send = (func, auth) => wrap(env.channels.submitSoroban(func, auth));
      relayer.sendXdr = (tx) => wrap(env.channels.submitXdr(typeof tx === 'string' ? tx : (tx as { toXDR: () => string }).toXDR()));
      return kit;
    })().catch((e) => {
      kitPromise = null;
      throw e;
    });
  }
  return kitPromise;
}

/** A passkey-owned account, ready to sign. */
export class PasskeyOwner implements SmartOwner {
  readonly kind = 'passkey' as const;
  readonly prompts = true;
  readonly label = 'your passkey';
  constructor(
    private readonly kit: SmartAccountKit,
    readonly knownAddress: string,
    readonly credentialId: string,
  ) {}

  signEntry(entry: xdr.SorobanAuthorizationEntry, opts: SignEntryOptions): Promise<xdr.SorobanAuthorizationEntry> {
    // The kit's public signAuthEntry refuses account admin calls; its internal signer accepts them
    // when given the matching host function (that is what its own signAdmin does).
    const k = this.kit as unknown as {
      signAuthEntryInternal: (e: xdr.SorobanAuthorizationEntry, o: Record<string, unknown>) => Promise<xdr.SorobanAuthorizationEntry>;
    };
    return k.signAuthEntryInternal(entry, {
      credentialId: this.credentialId,
      contextRuleIds: opts.ruleIds,
      expiration: opts.expiration,
      ...(opts.hostFunction ? { walletMutationHostFunction: opts.hostFunction } : {}),
    });
  }
}

function friendly(e: unknown): Error {
  const m = e instanceof Error ? e.message : String(e);
  if (/NotAllowedError|not allowed|cancel|abort/i.test(m)) return new Error('Passkey sign-in was cancelled.');
  if (/InvalidStateError|already registered/i.test(m)) return new Error('This device already has a Weekend Bell passkey. Choose "I already have a passkey".');
  return e instanceof Error ? e : new Error(m);
}

/** Creates a passkey and deploys its account (fees by Channels). One biometric prompt. */
export async function createPasskeyAccount(env: PasskeyEnv): Promise<PasskeyOwner> {
  const kit = await loadPasskeyKit(env);
  try {
    const res = await kit.createWallet('Weekend Bell', `Weekend Bell trader ${new Date().toISOString().slice(0, 10)}`, {
      nickname: 'Weekend Bell',
      autoSubmit: true,
      authenticatorSelection: { residentKey: 'required' },
    });
    if (res.submitResult && !res.submitResult.success) throw res.submitResult.error;
    return new PasskeyOwner(kit, res.contractId, res.credentialId);
  } catch (e) {
    throw friendly(e);
  }
}

/** Signs in with an existing passkey (prompts). Returns null if the user has none here. */
export async function signInWithPasskey(env: PasskeyEnv): Promise<PasskeyOwner> {
  const kit = await loadPasskeyKit(env);
  try {
    const res = await kit.connectWallet({ fresh: true });
    if (!res) throw new Error('No Weekend Bell account was found for that passkey.');
    return new PasskeyOwner(kit, res.contractId, res.credentialId);
  } catch (e) {
    throw friendly(e);
  }
}

/** Silent restore of the last passkey session in this browser (no prompt). */
export async function restorePasskey(env: PasskeyEnv): Promise<PasskeyOwner | null> {
  const kit = await loadPasskeyKit(env);
  const res = await kit.connectWallet().catch(() => null);
  return res ? new PasskeyOwner(kit, res.contractId, res.credentialId) : null;
}

/** Does this browser remember a passkey account? (Chooses "sign in" over "create".) */
export async function hasLocalPasskey(env: PasskeyEnv): Promise<boolean> {
  const kit = await loadPasskeyKit(env);
  const all = await kit.credentials.getAll().catch(() => []);
  return all.length > 0;
}

export async function forgetPasskeySession(env: PasskeyEnv): Promise<void> {
  if (!kitPromise) return;
  const kit = await loadPasskeyKit(env);
  await kit.disconnect().catch(() => undefined);
}
