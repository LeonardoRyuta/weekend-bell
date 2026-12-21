import { describe, expect, it } from 'vitest';
import { botDirectory, botKind, botName, botTag, traderLabel } from './bots';

const NOISE = { address: 'GCFOO', label: 'Sandbox bot (bot-1)', strategy: 'noise trader: small random trades, max $8' };
const PERP = { address: 'GALICE', label: 'Weekend Bell bot (alice)', strategy: "Sunday-perp signal: trades toward the perp's move" };

describe('labelled bots', () => {
  it('collects bots from several deployment files, first label wins', () => {
    const d = botDirectory({ bots: [NOISE] }, { bots: [PERP, { ...NOISE, label: 'other' }] }, null, { bots: 'x' as never });
    expect([...d.keys()]).toEqual(['GCFOO', 'GALICE']);
    expect(d.get('GCFOO')?.label).toBe('Sandbox bot (bot-1)');
  });

  it('ignores malformed entries', () => {
    expect(botDirectory({ bots: [{ address: 'nope' }, {} as never] }).size).toBe(0);
  });

  it('names the strategy and the bot', () => {
    expect(botKind(NOISE)).toBe('noise trader');
    expect(botKind(PERP)).toBe('Sunday-perp signal');
    expect(botKind({ address: 'G1' })).toBe('test trader');
    expect(botName(PERP)).toBe('alice');
    expect(botName({ address: 'G1' })).toBeNull();
  });

  it('tags bot addresses and the connected wallet, leaves others alone', () => {
    const d = botDirectory({ bots: [NOISE] });
    expect(botTag(NOISE)).toBe('bot · noise trader (labelled test bot)');
    expect(traderLabel('GCFOO', d)).toBe('bot · noise trader (labelled test bot)');
    expect(traderLabel('GME', d, 'GME')).toBe('you');
    expect(traderLabel('GOTHER', d, 'GME')).toBeNull();
  });
});
