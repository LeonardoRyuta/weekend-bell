import { MockClient } from './mock';
import type { Deployments, WeekendBellClient } from './types';

export type DeploymentName = 'main' | 'demo' | 'sandbox';

export const DEPLOYMENT_FILES: Record<DeploymentName, string> = {
  main: 'deployments.json',
  demo: 'deployments.demo.json',
  sandbox: 'deployments.sandbox.json',
};

export interface ClientChoice {
  client: WeekendBellClient;
  /** Why mock mode is on, if it is. */
  mockReason: string | null;
  /** Which deployments file the testnet client uses. */
  deployment: DeploymentName;
  /** Deployment files present in public/ (main: live markets; sandbox: the keeper's practice markets; demo: the keeper's `npm run demo`). */
  available: DeploymentName[];
}

function isDeployments(x: unknown): x is Deployments {
  const d = x as Deployments;
  return !!d && typeof d.contractId === 'string' && d.contractId.startsWith('C') && typeof d.rpcUrl === 'string' && !!d.token?.contractId;
}

export async function loadDeployments(file: string): Promise<Deployments | null> {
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
export async function chooseClient(dev: boolean = import.meta.env.DEV): Promise<ClientChoice> {
  const params = new URLSearchParams(window.location.search);
  // The demo file only exists on a local dev server after `npm run demo`: the hosted site asks for
  // it only with ?deployment=demo, so ordinary visits log no 404.
  const probeDemo = dev || params.get('deployment') === 'demo';
  const names = (Object.keys(DEPLOYMENT_FILES) as DeploymentName[]).filter((n) => n !== 'demo' || probeDemo);
  const loaded = await Promise.all(names.map((n) => loadDeployments(DEPLOYMENT_FILES[n])));
  const files = Object.fromEntries(names.map((n, i) => [n, loaded[i]])) as Record<DeploymentName, Deployments | null>;
  const available = names.filter((n) => files[n] !== null);
  if (params.get('mock') === '1') {
    return { client: new MockClient(), mockReason: 'You opened the app with ?mock=1.', deployment: 'main', available };
  }
  const asked = params.get('deployment');
  const want: DeploymentName = asked === 'demo' || asked === 'sandbox' ? asked : 'main';
  const chosen = files[want];
  if (chosen) {
    const { StellarClient } = await import('./contract');
    return { client: new StellarClient(chosen), mockReason: null, deployment: want, available };
  }
  const mockReason =
    want === 'main'
      ? 'No contract deployment was found (public/deployments.json is missing).'
      : `You asked for the ${want} deployment, but public/${DEPLOYMENT_FILES[want]} is missing. Create it with the keeper first.`;
  return { client: new MockClient(), mockReason, deployment: 'main', available };
}
