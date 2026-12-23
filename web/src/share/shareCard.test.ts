import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadCard, drawCard, shareLink, shareText, type ShareInput } from './shareCard';

const won: ShareInput = { name: 'Tesla', when: '02:30', pick: 'Higher than $390.90', result: 'won', amount: 18.91, start: 390.9, ended: 391.4, practice: true };
const lost: ShareInput = { ...won, result: 'lost', amount: 10, ended: 390, practice: false, when: 'Mon 28 Dec' };

describe('shareText', () => {
  it('says what was called, the result and the move, as test money', () => {
    expect(shareText(won)).toBe('I called Tesla at 02:30: Higher than $390.90. Won $18.91. Ended $391.40 (up from $390.90). Practice on Weekend Bell, Stellar testnet, test money.');
    expect(shareText(lost)).toBe('Tesla at Mon 28 Dec went the other way: Higher than $390.90, lost $10.00. Ended $390.00 (down from $390.90). Weekend market on Weekend Bell, Stellar testnet, test money.');
  });
  it('leaves out an unknown amount', () => {
    expect(shareText({ ...won, amount: null })).toContain('Won.');
    expect(shareText({ ...lost, amount: null })).toContain('Higher than $390.90. Ended');
  });
});

describe('shareLink', () => {
  it('links the round on this deployment', () => {
    expect(shareLink(7, { origin: 'https://x.test', pathname: '/weekend-bell/', search: '?deployment=sandbox' })).toBe('https://x.test/weekend-bell/?deployment=sandbox#/market/7');
  });
});

/** A canvas that records the text drawn on it. */
function fakeDom(blob: Blob | null) {
  const texts: string[] = [];
  const ctx = new Proxy(
    { texts },
    {
      get(t, k) {
        if (k === 'fillText') return (s: string) => texts.push(s);
        if (k === 'createRadialGradient') return () => ({ addColorStop: () => undefined });
        if (k in t) return (t as Record<string | symbol, unknown>)[k];
        return () => undefined;
      },
      set: () => true,
    },
  );
  const clicked: string[] = [];
  const doc = {
    fonts: { ready: Promise.resolve() },
    createElement: (tag: string) =>
      tag === 'canvas'
        ? { width: 0, height: 0, getContext: () => ctx, toBlob: (cb: (b: Blob | null) => void) => cb(blob) }
        : { href: '', download: '', click() { clicked.push(this.download); }, remove: () => undefined },
    body: { appendChild: () => undefined },
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Path2D', class {});
  return { texts, clicked };
}
afterEach(() => vi.unstubAllGlobals());

describe('drawCard', () => {
  it('draws the brand, the pick, the result and the move', async () => {
    const { texts } = fakeDom(new Blob(['png']));
    const b = await drawCard(won);
    expect(b).toBeInstanceOf(Blob);
    expect(texts).toEqual(expect.arrayContaining(['Weekend Bell', 'Tesla at 02:30', 'Higher than $390.90', 'Won $18.91']));
    expect(texts.some((t) => t.includes('Practice round'))).toBe(true);
  });
  it('a loss reads Lost, a weekend market says so', async () => {
    const { texts } = fakeDom(new Blob(['png']));
    await drawCard(lost);
    expect(texts).toContain('Lost $10.00');
    expect(texts.some((t) => t.includes('▼'))).toBe(true);
    expect(texts.some((t) => t.startsWith('Weekend market'))).toBe(true);
  });
  it('fails when the canvas makes no image', async () => {
    fakeDom(null);
    await expect(drawCard(won)).rejects.toThrow('No image');
  });
  it('downloads the card under the given name', async () => {
    const { clicked } = fakeDom(new Blob(['png']));
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });
    await downloadCard(won, 'tesla.png');
    expect(clicked).toEqual(['tesla.png']);
  });
});
