// Builds the app's signers for each sign-in method. With account abstraction on (testnet), Privy,
// passkey and demo-key users get a smart account (C-address) whose fees are sponsored; extension
// wallets, and everyone when it is off, keep the classic G-account flow.

import { KeypairSigner, PrivySigner, SmartAccountSigner, type NamedSigner } from '../lib/signer';
import type { WeekendBellClient } from '../lib/types';
import type { SmartAccounts } from '../lib/aa/service';
import { keypairOwner, privyOwner } from '../lib/aa/owners';
import { smartAccountsOf } from '../onboarding/deps';
import { loadOrCreateBurner, type KeyValueStore } from './burner';
import { privyStore } from './privyStore';
import type { PasskeyEnv } from '../lib/aa/passkey';

export { smartAccountsOf };

export function passkeyEnv(client: WeekendBellClient): PasskeyEnv | null {
  const aa = smartAccountsOf(client);
  const d = client.deployments;
  if (!aa || !d) return null;
  return { cfg: aa.cfg, rpcUrl: d.rpcUrl, networkPassphrase: d.networkPassphrase, channels: aa.channels };
}

function smart(aa: SmartAccounts, owner: Parameters<SmartAccounts['addressFor']>[0], label: string, classic: (NamedSigner & { classicAddress: string }) | null) {
  return new SmartAccountSigner(owner, () => aa.addressFor(owner), label, classic);
}

/** Quick demo: the browser's demo key owns a smart account (or is a classic G-account if AA is off). */
export function demoWallet(client: WeekendBellClient, store: KeyValueStore): NamedSigner {
  const kp = loadOrCreateBurner(store);
  const classic = new KeypairSigner(kp, 'the demo wallet');
  const aa = smartAccountsOf(client);
  if (!aa) return classic;
  return smart(aa, keypairOwner(kp, aa.cfg.ed25519Verifier, 'the demo key'), 'the demo wallet', classic);
}

/** Google/email via Privy: the embedded Stellar key owns a smart account. */
export function privyWallet(client: WeekendBellClient, signer: PrivySigner, who: string): NamedSigner {
  const aa = smartAccountsOf(client);
  if (!aa) return signer;
  const owner = privyOwner(signer.address, (input) => privyStore.api!.signRawHash(input), aa.cfg.ed25519Verifier, `your Google or email sign-in (${who})`);
  return smart(aa, owner, `your account (${who})`, signer);
}

/** Passkey: create a new one, sign in with an existing one, or silently restore the last session. */
export async function passkeyWallet(client: WeekendBellClient, mode: 'create' | 'signin' | 'restore'): Promise<NamedSigner | null> {
  const env = passkeyEnv(client);
  if (!env) throw new Error('Passkeys need the testnet deployment with smart accounts on.');
  const pk = await import('../lib/aa/passkey');
  const owner = mode === 'create' ? await pk.createPasskeyAccount(env) : mode === 'signin' ? await pk.signInWithPasskey(env) : await pk.restorePasskey(env);
  if (!owner) return null;
  return new SmartAccountSigner(owner, async () => owner.knownAddress, 'your passkey', null);
}

/** "Sign in" when this browser remembers a passkey account, else "create". */
export async function passkeyModeFor(client: WeekendBellClient): Promise<'create' | 'signin'> {
  const env = passkeyEnv(client);
  if (!env) return 'create';
  const pk = await import('../lib/aa/passkey');
  return (await pk.hasLocalPasskey(env).catch(() => false)) ? 'signin' : 'create';
}

export async function passkeySignOut(client: WeekendBellClient): Promise<void> {
  const env = passkeyEnv(client);
  if (!env) return;
  const pk = await import('../lib/aa/passkey');
  await pk.forgetPasskeySession(env);
}
