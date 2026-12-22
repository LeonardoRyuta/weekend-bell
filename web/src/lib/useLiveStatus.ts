import { useEffect, useState } from 'react';
import { parseLiveStatus, type LiveStatus } from './liveStatus';

let cache: Promise<LiveStatus | null> | null = null;

/** Reads public/live-status.json once per page load (null when absent: the calendar takes over). */
export function loadLiveStatus(): Promise<LiveStatus | null> {
  cache ??= fetch(`${import.meta.env.BASE_URL}live-status.json`, { cache: 'no-store' })
    .then(async (r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? parseLiveStatus(await r.json()) : null))
    .catch(() => null);
  return cache;
}

/** undefined while loading, null when there is no status file. */
export function useLiveStatus(): LiveStatus | null | undefined {
  const [s, setS] = useState<LiveStatus | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void loadLiveStatus().then((v) => alive && setS(v));
    return () => {
      alive = false;
    };
  }, []);
  return s;
}
