// "Recent trades" strip on Home: the latest buys and sells on this deployment's newest rounds, read
// from the contract's events. Our house bots (wb-alice, bob, carol: labelled
// test accounts we run) are tagged "House bot".

import { useEffect, useMemo, useState } from 'react';
import { useApp, useNow } from '../state';
import { useMarkets } from '../lib/useMarkets';
import { useBots } from '../components/BotLabel';
import { legsOf, legsSpan } from '../bets/position';
import { displayName } from '../copy';
import { shortAddr, toUsdc, txUrl, usd } from '../lib/format';
import type { MarketSnapshot, TradeEvent } from '../lib/types';
import { Avatar } from '../components/ui/Avatar';

interface Item {
  t: TradeEvent;
  snap: MarketSnapshot;
}

const MARKETS = 6;
const SHOWN = 12;

/** "12s ago", "4m ago", "2h ago". */
export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function TradeTicker() {
  const { client, version, address } = useApp();
  const { markets } = useMarkets();
  const bots = useBots();
  const now = useNow(5000);
  const [items, setItems] = useState<Item[] | null>(null);
  const newest = useMemo(() => (markets ? [...markets].sort((a, b) => b.market.id - a.market.id).slice(0, MARKETS) : []), [markets]);
  const key = newest.map((s) => `${s.market.id}:${s.market.shares.join('.')}`).join(',');

  useEffect(() => {
    if (!client.recentTrades || !newest.length) return;
    let alive = true;
    void Promise.all(newest.map((snap) => client.recentTrades!(snap.market.id, 6).then((ts) => ts.map((t) => ({ t, snap })), () => [] as Item[]))).then((lists) => {
      if (alive) setItems(lists.flat().sort((a, b) => b.t.at - a.t.at).slice(0, SHOWN));
    });
    return () => {
      alive = false;
    };
    // Re-read when a market's shares move (a trade) or after our own writes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key, version]);

  if (!items || items.length === 0) return null;
  return (
    <section className="ticker" aria-label="Recent trades">
      <span className="ticker-label">
        <span className="live-dot" aria-hidden="true" />
        Recent trades
      </span>
      <ul className="ticker-list">
        {items.map(({ t, snap }) => {
          const legs = legsOf(snap.market, t.shares);
          const side = legsSpan(legs) || 'a range';
          const bot = bots.get(t.user);
          const tone = legs.length === 1 && legs[0].kind === 'higher' ? 'up' : legs.length === 1 && legs[0].kind === 'lower' ? 'down' : '';
          return (
            <li key={`${t.txHash}:${t.kind}:${t.user}:${snap.market.id}`} className="ticker-item">
              <Avatar symbol={snap.market.symbol} size="sm" />
              <span className="mono muted">{address === t.user ? 'You' : shortAddr(t.user)}</span>
              {bot && <span className="pill pill-muted ticker-bot" title="A labelled test account run by the Weekend Bell team, not a user">House bot</span>}
              <span>
                {t.kind === 'buy' ? 'bought' : 'sold'} <a href={txUrl(t.txHash)} target="_blank" rel="noreferrer" className="num">{usd(toUsdc(t.amount))}</a>{' '}
                <span className={`ticker-side ${tone}`}>{side}</span> on {displayName(snap.market.symbol)}
              </span>
              <span className="muted small">{t.at ? ago(now - t.at) : ''}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
