import { describe, expect, it } from 'vitest';
import { TESTNET_FALLBACK_RPC, fallbackRpcFor, isNetworkError } from './contract';
import { ContractError } from './types';

const T = 'Test SDF Network ; September 2015';

describe('fallbackRpcFor', () => {
  it('uses the public fallback on testnet', () => expect(fallbackRpcFor({ rpcUrl: 'https://soroban-testnet.stellar.org', networkPassphrase: T })).toBe(TESTNET_FALLBACK_RPC));
  it('prefers the deployment’s own', () => expect(fallbackRpcFor({ rpcUrl: 'a', networkPassphrase: T, rpcFallbackUrl: 'b' })).toBe('b'));
  it('has none off testnet or when already on it', () => {
    expect(fallbackRpcFor({ rpcUrl: 'http://localhost:8000', networkPassphrase: 'Standalone Network ; February 2017' })).toBeNull();
    expect(fallbackRpcFor({ rpcUrl: TESTNET_FALLBACK_RPC, networkPassphrase: T })).toBeNull();
  });
});

describe('isNetworkError', () => {
  it('is true for fetch failures and 5xx, false for contract errors', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkError(Object.assign(new Error('x'), { response: { status: 503 } }))).toBe(true);
    expect(isNetworkError(new ContractError(2, 'closed'))).toBe(false);
    expect(isNetworkError(new Error('simulation: HostError'))).toBe(false);
  });
});
