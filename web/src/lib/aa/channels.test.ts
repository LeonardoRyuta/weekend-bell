import { describe, expect, it } from 'vitest';
import { CHANNELS_KEY_STORE, ChannelsClient, ChannelsError, classify } from './channels';

function memStore() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

type Reply = { status: number; body: unknown } | 'network-error';

/** A fetch fake that answers GET /gen and POST / from queues and records every call. */
function fakeFetch(opts: { gen?: Reply[]; post?: Reply[] }) {
  const calls: Array<{ url: string; method: string; auth?: string; body?: unknown }> = [];
  const gen = [...(opts.gen ?? [])];
  const post = [...(opts.post ?? [])];
  let keyN = 0;
  const fn = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, method, auth: headers.Authorization, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const next = url.endsWith('/gen') ? (gen.shift() ?? { status: 201, body: { apiKey: `key-${++keyN}` } }) : post.shift();
    if (!next) throw new Error('unexpected call');
    if (next === 'network-error') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const ok = (hash = 'abc') => ({ status: 200, body: { success: true, data: { transactionId: 't1', hash, status: 'confirmed' } } });
const fail = (status: number, code: string, error = 'x', details?: unknown) => ({ status, body: { success: false, data: { code, details }, error } });

describe('ChannelsClient', () => {
  it('mints a key once, caches it per browser and sends it as a Bearer token', async () => {
    const store = memStore();
    const f = fakeFetch({ post: [ok('h1'), ok('h2')] });
    const c = new ChannelsClient({ baseUrl: 'https://ch.example/testnet/', store, fetchFn: f.fn });
    expect((await c.submitSoroban('FUNC', ['A1'])).hash).toBe('h1');
    expect((await c.submitXdr('ENV')).hash).toBe('h2');
    expect(f.calls.map((x) => `${x.method} ${x.url}`)).toEqual([
      'GET https://ch.example/testnet/gen',
      'POST https://ch.example/testnet',
      'POST https://ch.example/testnet',
    ]);
    expect(f.calls[1].auth).toBe('Bearer key-1');
    expect(f.calls[1].body).toEqual({ params: { func: 'FUNC', auth: ['A1'] } });
    expect(f.calls[2].body).toEqual({ params: { xdr: 'ENV' } });
    expect(store.m.get(CHANNELS_KEY_STORE)).toBe('key-1');
  });

  it('reuses a cached key from an earlier visit', async () => {
    const store = memStore();
    store.setItem(CHANNELS_KEY_STORE, 'old-key');
    const f = fakeFetch({ post: [ok()] });
    await new ChannelsClient({ baseUrl: 'https://ch', store, fetchFn: f.fn }).submitXdr('E');
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].auth).toBe('Bearer old-key');
  });

  it('mints a fresh key once after UNAUTHORIZED / fee budget exhausted', async () => {
    const store = memStore();
    store.setItem(CHANNELS_KEY_STORE, 'stale');
    const f = fakeFetch({ post: [fail(401, 'UNAUTHORIZED'), ok('h')] });
    const r = await new ChannelsClient({ baseUrl: 'https://ch', store, fetchFn: f.fn }).submitXdr('E');
    expect(r.hash).toBe('h');
    expect(f.calls.map((x) => x.auth ?? 'gen')).toEqual(['Bearer stale', 'gen', 'Bearer key-1']);

    const f2 = fakeFetch({ post: [fail(400, 'FEE_LIMIT_EXCEEDED'), fail(400, 'FEE_LIMIT_EXCEEDED')] });
    const e = await new ChannelsClient({ baseUrl: 'https://ch', store: memStore(), fetchFn: f2.fn }).submitXdr('E').catch((x) => x);
    expect(e).toBeInstanceOf(ChannelsError);
    expect(e.failure).toBe('unavailable');
    // first key, one re-mint, then it gives up
    expect(f2.calls.filter((x) => x.url.endsWith('/gen'))).toHaveLength(2);
  });

  it('backs off once on a rate limit, then reports Channels as unavailable', async () => {
    const waits: number[] = [];
    const f = fakeFetch({ post: [fail(429, 'RATE_LIMITED'), fail(429, 'RATE_LIMITED')] });
    const c = new ChannelsClient({ baseUrl: 'https://ch', store: memStore(), fetchFn: f.fn, sleep: async (ms) => void waits.push(ms) });
    const e = await c.submitSoroban('F', []).catch((x) => x);
    expect(e.failure).toBe('unavailable');
    expect(waits).toEqual([2500]);
  });

  it('reports network errors and a failing /gen as unavailable (the app then pays its own fee)', async () => {
    const f = fakeFetch({ post: ['network-error'] });
    expect((await new ChannelsClient({ baseUrl: 'https://ch', fetchFn: f.fn }).submitXdr('E').catch((x) => x)).failure).toBe('unavailable');
    const g = fakeFetch({ gen: [{ status: 503, body: {} }] });
    expect((await new ChannelsClient({ baseUrl: 'https://ch', fetchFn: g.fn }).submitXdr('E').catch((x) => x)).failure).toBe('unavailable');
  });

  it('does not retry an auth failure itself; the caller re-simulates', async () => {
    const f = fakeFetch({
      post: [fail(400, 'SIMULATION_SIGNED_AUTH_VALIDATION_FAILED', 'Signed auth entry validation failed', { authMode: 'enforce', error: 'HostError: Error(Auth, InvalidAction)' })],
    });
    const e = await new ChannelsClient({ baseUrl: 'https://ch', fetchFn: f.fn }).submitSoroban('F', ['A']).catch((x) => x);
    expect(e).toBeInstanceOf(ChannelsError);
    expect(e.failure).toBe('auth');
    expect(e.code).toBe('SIMULATION_SIGNED_AUTH_VALIDATION_FAILED');
    expect(f.calls.filter((x) => x.method === 'POST')).toHaveLength(1);
  });
});

describe('classify', () => {
  it('sorts Channels answers into what the app does next', () => {
    expect(classify(400, { success: false, data: { code: 'POOL_CAPACITY' } }).failure).toBe('unavailable');
    expect(classify(502, null).failure).toBe('unavailable');
    expect(classify(400, { success: false, data: { code: 'ONCHAIN_FAILED', hash: 'h' } })).toMatchObject({ failure: 'onchain', hash: 'h' });
    expect(classify(400, { success: false, error: 'simulation failed: HostError: Error(Contract, #3)' }).failure).toBe('rejected');
    expect(classify(400, { success: false, data: { code: 'SIMULATION_FAILED', details: { error: 'Error(Auth, InvalidAction)' } } }).failure).toBe('auth');
    expect(classify(400, { success: false, data: { code: 'INVALID_PARAMS' } }).failure).toBe('rejected');
  });
});
