import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseClient, DEPLOYMENT_FILES, loadDeployments } from './client';

// Public testnet ids from public/deployments.json; nothing is called.
const GOOD = {
  network: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  contractId: 'CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D',
  token: { contractId: 'CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS', code: 'USDC', issuer: 'G' },
  pythVerifier: 'C',
  admin: 'G',
};

/** fetch that serves `files` as JSON (anything else as a dev server's index.html). */
function serve(files: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const name = Object.keys(files).find((f) => url.endsWith(`/${f}`));
      if (!name) return new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } });
      if (files[name] === 'boom') throw new Error('offline');
      return new Response(JSON.stringify(files[name]), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
}
const at = (search: string) => vi.stubGlobal('window', { location: { search } });
afterEach(() => vi.unstubAllGlobals());

describe('loadDeployments', () => {
  it('reads a valid deployments file', async () => {
    serve({ 'deployments.json': GOOD });
    expect((await loadDeployments('deployments.json'))?.contractId).toBe(GOOD.contractId);
  });
  it('null for HTML, a bad shape or a network error', async () => {
    serve({ 'bad.json': { contractId: 'Gnope', rpcUrl: 'x', token: {} }, 'down.json': 'boom' });
    expect(await loadDeployments('missing.json')).toBeNull();
    expect(await loadDeployments('bad.json')).toBeNull();
    expect(await loadDeployments('down.json')).toBeNull();
  });
});

describe('chooseClient', () => {
  it('?mock=1 forces the offline demo and still lists what is deployed', async () => {
    serve({ [DEPLOYMENT_FILES.main]: GOOD });
    at('?mock=1');
    const c = await chooseClient();
    expect(c.client.mode).toBe('mock');
    expect(c.mockReason).toMatch(/mock=1/);
    expect(c.available).toEqual(['main']);
  });
  it('asks for the demo file only on a dev server or with ?deployment=demo (no 404 on the hosted site)', async () => {
    serve({ [DEPLOYMENT_FILES.main]: GOOD });
    at('?mock=1');
    await chooseClient(false);
    const urls = () => vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(urls().some((u) => u.endsWith(DEPLOYMENT_FILES.demo))).toBe(false);
    at('?mock=1&deployment=demo');
    await chooseClient(false);
    expect(urls().some((u) => u.endsWith(DEPLOYMENT_FILES.demo))).toBe(true);
  });
  it('falls back to the demo with a reason when the main file is missing', async () => {
    serve({});
    at('');
    const c = await chooseClient();
    expect(c.client.mode).toBe('mock');
    expect(c.mockReason).toMatch(/deployments\.json is missing/);
  });
  it('names the missing file when another deployment was asked for', async () => {
    serve({ [DEPLOYMENT_FILES.main]: GOOD });
    at('?deployment=sandbox');
    const c = await chooseClient();
    expect(c.mockReason).toMatch(/sandbox deployment/);
  });
  it('uses the testnet client for a deployment that exists', async () => {
    serve({ [DEPLOYMENT_FILES.sandbox]: GOOD });
    at('?deployment=sandbox');
    const c = await chooseClient();
    expect(c.client.mode).toBe('testnet');
    expect(c.client.contractId).toBe(GOOD.contractId);
    expect(c.deployment).toBe('sandbox');
    // The Stellar SDK is a large first import.
  }, 60_000);
});
