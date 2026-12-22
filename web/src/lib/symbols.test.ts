import { describe, expect, it } from 'vitest';
import { deploymentSymbols, symbolInfo } from './symbols';

describe('symbol info', () => {
  it('names the practice symbols and their Hyperliquid coins', () => {
    expect(symbolInfo('TSLA')).toEqual({ name: 'Tesla', hlCoin: 'xyz:TSLA', note: 'Tesla perp' });
    expect(symbolInfo('US100').hlCoin).toBe('xyz:XYZ100');
    expect(symbolInfo('US500').name).toBe('S&P 500');
    expect(symbolInfo('QQQ')).toEqual({ name: 'QQQ' });
  });

  it('lets the deployment file override the table', () => {
    const d = { symbols: [{ symbol: 'TSLA', feedId: 1, coin: 'xyz:TSLA2', name: 'Tesla (perp)' }, { symbol: 'NVDA', source: { coin: 'xyz:NVDA' } }] };
    expect(symbolInfo('TSLA', d)).toEqual({ name: 'Tesla (perp)', hlCoin: 'xyz:TSLA2', note: 'Tesla perp' });
    expect(symbolInfo('NVDA', d)).toEqual({ name: 'NVDA', hlCoin: 'xyz:NVDA', note: undefined });
    expect(deploymentSymbols(d)).toEqual(['TSLA', 'NVDA']);
    expect(deploymentSymbols(undefined)).toEqual([]);
  });
});
