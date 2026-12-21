// "Quick demo wallet": a throwaway testnet keypair kept in this browser's localStorage.
// TEST ONLY: the secret key sits in plain text in the browser. Never send real funds to it.
import { Keypair } from '@stellar/stellar-sdk';
import { KeypairSigner } from '../lib/signer';

export const BURNER_KEY = 'weekend-bell.burner.v1';

/** The minimal Storage subset we use, so tests can pass a Map-backed fake. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Returns the stored burner keypair, or null if there is none (or it is corrupt). */
export function loadBurner(store: KeyValueStore): Keypair | null {
  const secret = store.getItem(BURNER_KEY);
  if (!secret) return null;
  try {
    return Keypair.fromSecret(secret);
  } catch {
    store.removeItem(BURNER_KEY);
    return null;
  }
}

/** Returns the stored burner, creating and saving a fresh random one if needed. */
export function loadOrCreateBurner(store: KeyValueStore): Keypair {
  const existing = loadBurner(store);
  if (existing) return existing;
  const kp = Keypair.random();
  store.setItem(BURNER_KEY, kp.secret());
  return kp;
}

export function forgetBurner(store: KeyValueStore): void {
  store.removeItem(BURNER_KEY);
}

export function burnerSigner(store: KeyValueStore): KeypairSigner {
  return new KeypairSigner(loadOrCreateBurner(store), 'the demo wallet');
}
