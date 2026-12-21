import { describe, expect, it } from 'vitest';
import { BURNER_KEY, burnerSigner, forgetBurner, loadBurner, loadOrCreateBurner, type KeyValueStore } from './burner';

function memStore(): KeyValueStore & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

describe('quick demo wallet', () => {
  it('creates one key and reuses it', async () => {
    const s = memStore();
    expect(loadBurner(s)).toBeNull();
    const a = loadOrCreateBurner(s);
    const b = loadOrCreateBurner(s);
    expect(a.publicKey()).toBe(b.publicKey());
    expect(await burnerSigner(s).connect()).toBe(a.publicKey());
    forgetBurner(s);
    expect(loadBurner(s)).toBeNull();
  });

  it('drops a corrupt stored key', () => {
    const s = memStore();
    s.setItem(BURNER_KEY, 'not-a-secret');
    expect(loadBurner(s)).toBeNull();
    expect(s.m.has(BURNER_KEY)).toBe(false);
  });
});
