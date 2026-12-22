import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { DEPLOYMENT_FILES, loadDeployments } from './client';
import type { Deployments, WeekendBellClient } from './types';

export interface LiveClients {
  /** The live weekend deployment (main), whatever page mode the visitor is in; the mock client offline. */
  live: WeekendBellClient | null;
  /** Its previous contract (weekend 1 ran on v2), read-only, when deployments.json names one. */
  previous: WeekendBellClient | null;
  deployments: Deployments | null;
  /** True once loading finished (either way). */
  ready: boolean;
}

let cached: Promise<{ live: WeekendBellClient | null; previous: WeekendBellClient | null; deployments: Deployments | null }> | null = null;

/** Clients for the live (main) deployment and its predecessor, created once per page load. */
export function useLiveClient(): LiveClients {
  const { client } = useApp();
  const [v, setV] = useState<LiveClients>({ live: null, previous: null, deployments: null, ready: false });
  useEffect(() => {
    let alive = true;
    if (client.mode === 'mock') {
      setV({ live: client, previous: null, deployments: null, ready: true });
      return;
    }
    cached ??= (async () => {
      const d = await loadDeployments(DEPLOYMENT_FILES.main);
      if (!d) return { live: null, previous: null, deployments: null };
      const { StellarClient } = await import('./contract');
      const live = client.contractId === d.contractId ? client : new StellarClient(d);
      const prevId = d.previous?.contractId;
      const previous = prevId && prevId.startsWith('C') ? new StellarClient({ ...d, contractId: prevId, rolling: false }) : null;
      return { live, previous, deployments: d };
    })();
    void cached.then((r) => alive && setV({ ...r, ready: true }));
    return () => {
      alive = false;
    };
  }, [client]);
  return v;
}
