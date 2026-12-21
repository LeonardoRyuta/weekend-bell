import { describe, expect, it } from 'vitest';
import { brierScore, parseScoreboard, summarise } from './schema';

// Synthetic entries only.
const good = {
  contractId: 'CSYNTH',
  marketId: 1,
  symbol: 'SYNTH_A',
  weekend: '2026-12-18',
  oracle: 'synthetic',
  crowdErrorBps: -20,
  fridayErrorBps: 80,
  bucketCount: 11,
  winningBucket: 6,
  winnerFinalOdds: 0.4,
  winnerPriorOdds: 0.2,
  brier: 0.5,
  priorBrier: 0.8,
  trades: 3,
  settleTx: 'ab'.repeat(32),
};

describe('scoreboard parsing', () => {
  it('reads a valid file and keeps optional fields', () => {
    const r = parseScoreboard({ version: 1, generatedAt: '2026-12-28T15:00:00Z', network: 'testnet', markets: [good] });
    expect(r.error).toBeNull();
    expect(r.skipped).toBe(0);
    expect(r.file!.markets[0]).toMatchObject({ symbol: 'SYNTH_A', winnerPriorOdds: 0.2, settleTx: 'ab'.repeat(32) });
  });

  it('skips bad entries instead of failing the page', () => {
    const r = parseScoreboard({
      version: 1,
      markets: [good, { ...good, winningBucket: 11 }, { ...good, brier: 3 }, { ...good, oracle: 'other' }, null, { ...good, symbol: '' }],
    });
    expect(r.file!.markets).toHaveLength(1);
    expect(r.skipped).toBe(5);
  });

  it('handles empty and wrong-version files gracefully', () => {
    expect(parseScoreboard({ version: 1, markets: [] }).file!.markets).toEqual([]);
    expect(parseScoreboard({ version: 1 }).file!.markets).toEqual([]);
    expect(parseScoreboard({ version: 2, markets: [good] }).error).toMatch(/version 2/);
    expect(parseScoreboard('nope').error).toBeTruthy();
    expect(parseScoreboard(null).file).toBeNull();
  });

  it('treats a missing settle tx as null', () => {
    const r = parseScoreboard({ version: 1, markets: [{ ...good, settleTx: undefined }] });
    expect(r.file!.markets[0].settleTx).toBeNull();
  });

  it('sorts newest weekend first', () => {
    const r = parseScoreboard({ version: 1, markets: [good, { ...good, weekend: '2026-12-24', symbol: 'SYNTH_B' }] });
    expect(r.file!.markets.map((m) => m.weekend)).toEqual(['2026-12-24', '2026-12-18']);
  });
});

describe('scoreboard summary', () => {
  it('counts weekends where the crowd beat Friday and averages errors', () => {
    const s = summarise([good, { ...good, crowdErrorBps: 50, fridayErrorBps: -10, brier: 1, priorBrier: 0.6 }] as never)!;
    expect(s.count).toBe(2);
    expect(s.crowdCloser).toBe(1);
    expect(s.crowdMae).toBe(35);
    expect(s.fridayMae).toBe(45);
    expect(s.meanBrier).toBe(0.75);
    expect(s.meanPriorBrier).toBeCloseTo(0.7);
    expect(summarise([])).toBeNull();
  });

  it('Brier score: 0 when certain and right, 2 when certain and wrong', () => {
    expect(brierScore([0, 1, 0], 1)).toBe(0);
    expect(brierScore([1, 0, 0], 1)).toBe(2);
    expect(brierScore([0.5, 0.5], 0)).toBe(0.5);
  });
});
