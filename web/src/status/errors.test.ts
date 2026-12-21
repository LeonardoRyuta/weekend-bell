import { describe, expect, it } from 'vitest';
import { ContractError } from '../lib/types';
import { explainError } from './errors';

describe('explainError', () => {
  it('maps contract codes to sentences and says nothing was charged', () => {
    const e = explainError(new ContractError(3, 'The price moved past your slippage limit.'));
    expect(e.text).toMatch(/price moved/);
    expect(e.charged).toBe('Nothing was charged.');
    expect(e.retry).toBe(true);
    expect(explainError(new ContractError(2, 'x')).text).toBe('Trading has closed for this round.');
    expect(explainError(new ContractError(2, 'x')).retry).toBe(false);
  });

  it('reads codes out of raw RPC text', () => {
    expect(explainError(new Error('HostError: Error(Contract, #12)')).text).toMatch(/nothing to collect/);
  });

  it('wallet refusals, balance and network problems read plainly', () => {
    expect(explainError(new Error('User rejected the request')).text).toBe('You cancelled it in your wallet.');
    expect(explainError(new Error('Not enough test USDC in this wallet.')).text).toMatch(/Not enough test USDC/);
    expect(explainError(new TypeError('Failed to fetch')).retry).toBe(true);
    expect(explainError(new Error('The price moved while you were confirming. Confirm again.')).retry).toBe(true);
  });

  it('a timeout does not claim nothing was charged', () => {
    const e = explainError(new Error('Timed out waiting for abc. Check it on stellar.expert.'));
    expect(e.charged).toBeNull();
    expect(e.retry).toBe(false);
  });

  it('never shows jargon or raw codes in the sentence', () => {
    for (const x of [new ContractError(15, 'insolvent'), new Error('weird'), new Error('Error(Contract, #99)')]) {
      const e = explainError(x);
      expect(e.text).not.toMatch(/#\d|revert|LMSR|bps/);
      expect(e.raw.length).toBeGreaterThan(0);
    }
  });
});
