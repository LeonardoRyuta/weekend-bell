import type { WeekendBellClient } from './types';

/** Pyth Lazer verifier on Stellar testnet (the official deployment). */
export const OFFICIAL_PYTH_VERIFIER = 'CAYFT5JE3UQTKT4Q6ZOZK4FXVYVT6RE3MFC7STA4UB6WAEGBT65MRU52';

export const SYNTHETIC_ORACLE_LABEL = 'SYNTHETIC ORACLE: not Pyth data';

/**
 * Where this client's settlement prices come from:
 * - 'pyth': a testnet deployment verified by the official Pyth verifier;
 * - 'synthetic': a testnet deployment marked oracle: "synthetic", or using any other verifier
 *   (keeper demo/sandbox deployments with a mock verifier). Never presented as Pyth data;
 * - 'mock': the in-browser mock client with synthetic markets.
 */
export type OracleKind = 'pyth' | 'synthetic' | 'mock';

export function oracleKind(client: WeekendBellClient): OracleKind {
  if (client.mode === 'mock') return 'mock';
  const d = client.deployments;
  if (!d) return 'pyth';
  if (d.oracle === 'synthetic' || d.pythVerifier !== OFFICIAL_PYTH_VERIFIER) return 'synthetic';
  return 'pyth';
}
