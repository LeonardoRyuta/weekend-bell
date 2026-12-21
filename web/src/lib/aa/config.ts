// Account abstraction settings (Stellar testnet only).
//
// Smart accounts are OpenZeppelin `stellar-accounts` v0.8.0 contracts (C-addresses). Fees are paid by
// OpenZeppelin Channels: each browser mints its own free testnet API key at runtime, so no secret
// ships in the bundle. Everything here is public testnet infrastructure; see
// research/uiux-account-abstraction.md for where each value comes from.

import type { Deployments } from '../types';

export interface AaConfig {
  /** OZ smart-account WASM (stellar-accounts v0.8.0, "preimage-v1" auth digest). */
  accountWasmHash: string;
  /** Verifier contracts for External signers. */
  ed25519Verifier: string;
  webauthnVerifier: string;
  /** OZ spending-limit policy v0.8.0 (used by Quick trades). */
  spendingLimitPolicy: string;
  /**
   * Seed of the shared, public, sign-only deployer used by smart-account-kit. It only signs the
   * create-contract auth entry (so addresses are deterministic); Channels pays the fee.
   */
  deployerSeed: string;
  /** OpenZeppelin Channels base URL (POST here, GET {url}/gen mints a testnet key). */
  channelsUrl: string;
}

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

export const TESTNET_AA: AaConfig = {
  accountWasmHash: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
  ed25519Verifier: 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4',
  webauthnVerifier: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F',
  spendingLimitPolicy: 'CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5',
  deployerSeed: 'openzeppelin-smart-account-kit',
  channelsUrl: 'https://channels.openzeppelin.com/testnet',
};

/** localStorage switch: set to "off" to use classic G-accounts everywhere (debugging, or if Channels is down for good). */
export const AA_SWITCH_KEY = 'weekend-bell.aa.v1';

/**
 * Smart-account settings for a deployment, or null when account abstraction is off.
 * Only Stellar testnet is supported. A deployment file may override fields with an `aa` object;
 * `?aa=0` in the URL or localStorage `weekend-bell.aa.v1 = "off"` turns it off.
 */
export function aaConfigFor(d: Deployments | undefined | null, opts: { search?: string; store?: Pick<Storage, 'getItem'> | null } = {}): AaConfig | null {
  if (!d || d.networkPassphrase !== TESTNET_PASSPHRASE) return null;
  const search = opts.search ?? (typeof window !== 'undefined' ? window.location.search : '');
  if (new URLSearchParams(search).get('aa') === '0') return null;
  const store = opts.store ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (store?.getItem(AA_SWITCH_KEY) === 'off') return null;
  const override = (d as Deployments & { aa?: Partial<AaConfig> | false }).aa;
  if (override === false) return null;
  return { ...TESTNET_AA, ...(override ?? {}) };
}
