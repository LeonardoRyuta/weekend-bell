import { describe, expect, it } from 'vitest';
import { feeTrouble, alreadyBought, clearPick, heldOn, isInAppBrowser, loadPick, savePick } from './quickPick';

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('quick pick memory', () => {
  it('round-trips a pick and rejects junk', () => {
    const s = mem();
    expect(loadPick(s)).toBeNull();
    savePick({ contractId: 'C1', marketId: 4, side: 'higher', amount: 10 }, s);
    expect(loadPick(s)).toEqual({ contractId: 'C1', marketId: 4, side: 'higher', amount: 10 });
    s.setItem('weekend-bell.pick.v1', '{"contractId":"C1","marketId":4,"side":"sideways","amount":10}');
    expect(loadPick(s)).toBeNull();
    s.setItem('weekend-bell.pick.v1', 'not json');
    expect(loadPick(s)).toBeNull();
    savePick({ contractId: 'C1', marketId: 4, side: 'lower', amount: 5 }, s);
    clearPick(s);
    expect(loadPick(s)).toBeNull();
  });

  it('a retry after a buy that went through does not buy again', () => {
    const saved = { contractId: 'C', marketId: 1, side: 'higher' as const, amount: 10, sentWith: { user: 'U', before: '50', at: 0 } };
    expect(heldOn([0n, 20n, 40n], [1, 2])).toBe(60n);
    expect(alreadyBought(saved, 'U', 60n)).toBe(true);
    expect(alreadyBought(saved, 'U', 50n)).toBe(false);
    expect(alreadyBought(saved, 'V', 60n)).toBe(false);
    expect(alreadyBought({ ...saved, sentWith: undefined }, 'U', 60n)).toBe(false);
  });

  it('spots in-app browsers', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 300.0')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Version/4.0 Chrome/120 Mobile')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')).toBe(false);
    expect(isInAppBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36')).toBe(false);
  });
});

describe('fee trouble', () => {
  it('spots sponsor and fee failures, not trade failures', () => {
    const ch = Object.assign(new Error('The fee sponsor (OpenZeppelin Channels) is busy or unreachable right now.'), { name: 'ChannelsError', failure: 'unavailable' });
    expect(feeTrouble(ch)).toBe(true);
    expect(feeTrouble(new Error('transaction failed: txInsufficientFee'))).toBe(true);
    expect(feeTrouble(new Error('Error(Contract, #3)'))).toBe(false);
    expect(feeTrouble(new Error('You cancelled it'))).toBe(false);
  });
});
