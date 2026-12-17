import { MockClient } from './mock';
import type { Deployments, WeekendBellClient } from './types';

export interface ClientChoice {
  client: WeekendBellClient;
  /** Why mock mode is on, if it is. */
  mockReason: string | null;
}

function isDeployments(x: unknown): x is Deployments {
  const d = x as Deployments;
  return !!d && typeof d.contractId === 'string' && d.contractId.startsWith('C') && typeof d.rpcUrl === 'string' && !!d.token?.contractId;
}

/** Testnet if public/deployments.json exists and ?mock=1 is not set; mock otherwise. */
export async function chooseClient(): Promise<ClientChoice> {
  const params = new URLSearchParams(window.location.search);
  if (params.get('mock') === '1') return { client: new MockClient(), mockReason: 'You opened the app with ?mock=1.' };
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}deployments.json`, { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
      const d: unknown = await res.json();
      if (isDeployments(d)) {
        const { StellarClient } = await import('./contract');
        return { client: new StellarClient(d), mockReason: null };
      }
    }
  } catch {
    /* fall through to mock */
  }
  return { client: new MockClient(), mockReason: 'No contract deployment was found (public/deployments.json is missing).' };
}
