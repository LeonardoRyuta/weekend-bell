import { describe, expect, it } from 'vitest';
import { deploymentSymbols, symbolInfo } from './symbols';

describe('symbol info', () => {
  it('names the practice symbols and their Hyperliquid coins', () => {
    expect(symbolInfo('TSLA')).toEqual({ name: 'Tesla', hlCoin: 'xyz:TSLA', note: 'Tesla perp' });
    expect(symbolInfo('US100').hlCoin).toBe('xyz:XYZ100');
    expect(symbolInfo('US500').name).toBe('S&P 500');
    expect(symbolInfo('QQQ')).toEqual({ name: 'QQQ' });
  });

  it('keeps the friendly name when the file only repeats the ticker', () => {
    const d = { symbols: [{ symbol: 'US100', name: 'US100', label: 'US100 perp (xyz:XYZ100), tracks the Nasdaq-100', hlCoin: 'xyz:XYZ100' }] };
    expect(symbolInfo('US100', d).name).toBe('Nasdaq 100');
  });

  it('lets the deployment file override the table', () => {
    const d = { symbols: [{ symbol: 'TSLA', feedId: 1, coin: 'xyz:TSLA2', name: 'Tesla Inc' }, { symbol: 'NVDA', source: { coin: 'xyz:NVDA' } }] };
    expect(symbolInfo('TSLA', d)).toEqual({ name: 'Tesla Inc', hlCoin: 'xyz:TSLA2', note: 'Tesla perp' });
    expect(symbolInfo('NVDA', d)).toEqual({ name: 'NVDA', hlCoin: 'xyz:NVDA', note: undefined });
    expect(deploymentSymbols(d)).toEqual(['TSLA', 'NVDA']);
    expect(deploymentSymbols(undefined)).toEqual([]);
  });
});
