// Invented numbers for mock mode only (?mock=1), so the page layout can be seen without a
// keeper. Instruments match the mock client's synthetic DEMO-* symbols. Not real data.
export const SAMPLE_SCOREBOARD = {
  version: 1,
  generatedAt: '2026-12-28T15:00:00.000Z',
  network: 'mock',
  markets: [
    { marketId: 0, symbol: 'DEMO-A', weekend: '2026-12-24', oracle: 'synthetic', crowdErrorBps: -18, fridayErrorBps: -142, bucketCount: 11, winningBucket: 6, winningRange: '+0.5% to +1.5%', winnerFinalOdds: 0.34, winnerPriorOdds: 0.17, brier: 0.71, priorBrier: 0.86, trades: 23, traders: 9, settleTx: null },
    { marketId: 1, symbol: 'DEMO-B', weekend: '2026-12-24', oracle: 'synthetic', crowdErrorBps: 41, fridayErrorBps: 27, bucketCount: 11, winningBucket: 5, winningRange: '−0.5% to +0.5%', winnerFinalOdds: 0.22, winnerPriorOdds: 0.26, brier: 0.88, priorBrier: 0.84, trades: 7, traders: 4, settleTx: null },
    { marketId: 2, symbol: 'DEMO-C', weekend: '2026-12-18', oracle: 'synthetic', crowdErrorBps: 64, fridayErrorBps: 311, bucketCount: 11, winningBucket: 9, winningRange: '+2.5% to +4.0%', winnerFinalOdds: 0.19, winnerPriorOdds: 0.06, brier: 0.83, priorBrier: 0.97, trades: 15, traders: 6, settleTx: null },
  ],
};
