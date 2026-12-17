import { MockClient } from './mock';
import type { Deployments, WeekendBellClient } from './types';

export type DeploymentName = 'main' | 'demo';

export interface ClientChoice {
  client: WeekendBellClient;
  /** Why mock mode is on, if it is. */
  mockReason: string | null;
  /** Which deployments file the testnet client uses. */
  deployment: DeploymentName;
  /** True when public/deployments.demo.json (written by the keeper's `npm run demo`) exists. */
  demoAvailable: boolean;
}

function isDeployments(x: unknown): x is Deployments {
  const d = x as Deployments;
  return !!d && typeof d.contractId === 'string' && d.contractId.startsWith('C') && typeof d.rpcUrl === 'string' && !!d.token?.contractId;
}

async function loadDeployments(file: string): Promise<Deployments | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}${file}`, { cache: 'no-store' });
    // Dev servers answer unknown paths with index.html, so insist on JSON.
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
    const d: unknown = await res.json();
    return isDeployments(d) ? d : null;
  } catch {
    return null;
  }
}

/**
 * ?mock=1 forces mock mode. ?deployment=demo uses public/deployments.demo.json (a judge's own
 * `npm run demo` deployment). Otherwise public/deployments.json, falling back to mock if missing.
 */
export async function chooseClient(): Promise<ClientChoice> {
  const params = new URLSearchParams(window.location.search);
  const [main, demo] = await Promise.all([loadDeployments('deployments.json'), loadDeployments('deployments.demo.json')]);
  const demoAvailable = demo !== null;
  if (params.get('mock') === '1') {
    return { client: new MockClient(), mockReason: 'You opened the app with ?mock=1.', deployment: 'main', demoAvailable };
  }
  const wantDemo = params.get('deployment') === 'demo';
  const chosen = wantDemo ? demo : main;
  if (chosen) {
    const { StellarClient } = await import('./contract');
    return { client: new StellarClient(chosen), mockReason: null, deployment: wantDemo ? 'demo' : 'main', demoAvailable };
  }
  const mockReason = wantDemo
    ? 'You asked for the demo deployment, but public/deployments.demo.json is missing. Run `npm run demo` in keeper/ first.'
    : 'No contract deployment was found (public/deployments.json is missing).';
  return { client: new MockClient(), mockReason, deployment: 'main', demoAvailable };
}
