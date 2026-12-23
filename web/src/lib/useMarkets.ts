import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useApp } from '../state';
import { Feed } from './feed';
import type { MarketSnapshot, WeekendBellClient } from './types';

/** Every view of a client's markets shares this feed: one poller, paused while the tab is hidden. */
const feeds = new WeakMap<WeekendBellClient, Feed<MarketSnapshot[]>>();
export function marketsFeed(client: WeekendBellClient): Feed<MarketSnapshot[]> {
  let f = feeds.get(client);
  if (!f) feeds.set(client, (f = new Feed(() => client.listMarkets(), { intervalMs: 15_000 })));
  return f;
}

/** Every market on this deployment, re-read every 15 s (while the tab is visible) and after each write. */
export function useMarkets() {
  const { client, version } = useApp();
  const feed = marketsFeed(client);
  const state = useSyncExternalStore(feed.subscribe, feed.getState, feed.getState);
  // After a write (version bump) every view wants fresh figures: one shared read.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void feed.refresh();
  }, [feed, version]);
  const retry = useCallback(() => void feed.refresh(), [feed]);
  return { markets: state.value, error: state.value === null ? state.error : null, retry };
}
