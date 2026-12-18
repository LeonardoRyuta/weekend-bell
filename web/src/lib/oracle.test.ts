import { describe, expect, it } from 'vitest';
import { OFFICIAL_PYTH_VERIFIER, oracleKind } from './oracle';
import type { Deployments, WeekendBellClient } from './types';

const dep = (over: Partial<Deployments>): Deployments => ({
  network: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  contractId: 'C1',
  token: { contractId: 'C2', code: 'USDC', issuer: 'G1' },
  pythVerifier: OFFICIAL_PYTH_VERIFIER,
  admin: 'G1',
  ...over,
});
const client = (mode: 'mock' | 'testnet', d?: Deployments) => ({ mode, deployments: d }) as unknown as WeekendBellClient;

describe('oracleKind', () => {
  it('official verifier is Pyth', () => expect(oracleKind(client('testnet', dep({})))).toBe('pyth'));
  it('oracle: synthetic is never Pyth, even with the official verifier', () =>
    expect(oracleKind(client('testnet', dep({ oracle: 'synthetic' })))).toBe('synthetic'));
  it('any other verifier is synthetic', () =>
    expect(oracleKind(client('testnet', dep({ pythVerifier: 'CDWSFTHGEW6F6YJOWUBQG7OY22MSVJS7XGZJ5HOOSD6BYIEAOT6B74QI' })))).toBe('synthetic'));
  it('mock client is mock', () => expect(oracleKind(client('mock'))).toBe('mock'));
});
