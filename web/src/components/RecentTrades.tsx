import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { Trader, useBots } from './BotLabel';
import { bucketRanges, toUsdc, txUrl, usd } from '../lib/format';
import { localTime } from '../lib/rolling';
import type { MarketSnapshot, TradeEvent } from '../lib/types';

/** Which ranges a trade touched: "+0.5% to +1.5%", or "3 ranges". */
function rangesText(snap: MarketSnapshot, shares: bigint[]): string {
  const ranges = bucketRanges(snap.market);
  const hit = shares.map((s, i) => ({ s, i })).filter((x) => x.s > 0n);
  if (hit.length === 0) return '–';
  if (hit.length === 1) return ranges[hit[0].i]?.label ?? `range ${hit[0].i + 1}`;
  return `${hit.length} ranges`;
}

/** Newest buys and sells on this market, with our labelled bots tagged. Hidden in mock mode. */
export function RecentTrades({ snap }: { snap: MarketSnapshot }) {
  const { client, version, address } = useApp();
  const bots = useBots();
  const [trades, setTrades] = useState<TradeEvent[] | null>(null);
  const id = snap.market.id;

  useEffect(() => {
    if (!client.recentTrades) return;
    let alive = true;
    const load = () => void client.recentTrades!(id, 10).then((t) => alive && setTrades(t));
    load();
    const t = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [client, id, version]);

  if (!client.recentTrades) return null;
  return (
    <section className="panel trades" aria-labelledby="trades-h">
      <h2 id="trades-h">Recent trades</h2>
      {trades === null ? (
        <p className="muted small">Reading trades…</p>
      ) : trades.length === 0 ? (
        <p className="muted small">No trades found yet (the testnet RPC keeps about 7 days of events).</p>
      ) : (
        <ul className="trade-list">
          {trades.map((t) => (
            <li key={`${t.txHash}:${t.kind}:${t.user}`}>
              <span className="trade-when muted small">{t.at ? localTime(t.at) : ''}</span>
              <Trader address={t.user} bots={bots} me={address} />
              <span className={`trade-what small ${t.kind === 'buy' ? 'up' : 'down'}`}>
                {t.kind === 'buy' ? 'bought' : 'sold'} {rangesText(snap, t.shares)} for {usd(toUsdc(t.amount))}
              </span>
              <a className="small" href={txUrl(t.txHash)} target="_blank" rel="noreferrer">
                tx
              </a>
            </li>
          ))}
        </ul>
      )}
      {bots.size > 0 && <p className="muted small">Addresses tagged &ldquo;bot&rdquo; are our own labelled test bots, listed in this deployment&rsquo;s file.</p>}
    </section>
  );
}
