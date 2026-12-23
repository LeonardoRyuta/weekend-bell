// "Weekend price feed": what lending apps on Stellar read right now, per stock, from Weekend Guard
// (the SEP-40 oracle a Blend v2 pool on testnet uses), with the weekend forecast once one trades.

import { useEffect, useState } from 'react';
import { useLiveClient } from '../lib/useLiveClient';
import { GUARD_V2 } from '../marks/onchain';
import { guardUsd, guardWords } from '../lib/guard';
import { contractUrl, usd } from '../lib/format';
import { markAge } from '../lib/markAge';
import { marketSession } from '../lib/nytime';
import { displayName } from '../copy';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';
import type { GuardQuote } from '../lib/contract';
import type { WeekendBellClient } from '../lib/types';

export interface FeedRow {
  symbol: string;
  quote: GuardQuote | null;
  /** Weekend Bell v3 lastprice: the forecast while a weekend market trades (dollars), else null. */
  forecast: number | null;
}

type GuardReader = WeekendBellClient & { guardQuote(guard: string, token: string): Promise<GuardQuote> };
export const canGuard = (c: WeekendBellClient | null): c is GuardReader => typeof (c as GuardReader | null)?.guardQuote === 'function';

/** Guard quote and forecast per Weekend Guard asset, re-read every 30 s. */
export function useFeed(live: WeekendBellClient | null): FeedRow[] | null {
  const [rows, setRows] = useState<FeedRow[] | null>(null);
  useEffect(() => {
    if (!canGuard(live)) return;
    let alive = true;
    const load = async () => {
      const out = await Promise.all(
        GUARD_V2.assets.map(async (a) => {
          const [quote, view] = await Promise.all([live.guardQuote(GUARD_V2.id, a.token).catch(() => null), live.oracle(a.symbol).catch(() => null)]);
          const forecast = view && view.price !== null ? Number(view.price) / 10 ** view.decimals : null;
          return { symbol: a.symbol, quote, forecast };
        }),
      );
      if (alive) setRows(out);
    };
    void load();
    const t = setInterval(() => document.visibilityState !== 'hidden' && void load(), 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [live]);
  return rows;
}

export function FeedPanel() {
  const { live } = useLiveClient();
  const rows = useFeed(live);
  if (live && !canGuard(live)) return null; // offline demo
  const now = Date.now();
  return (
    <section className="card feed" aria-labelledby="feed-h">
      <header className="feed-head">
        <div>
          <h2 id="feed-h" className="section-title">
            Weekend price feed
          </h2>
          <p className="muted small">What lending apps on Stellar read now</p>
        </div>
        <a className="btn-text small" href="#/developers">
          For developers ›
        </a>
      </header>
      <PythCredit what="Weekday and Friday prices" real />
      <ul className="feed-rows">
        {(rows ?? GUARD_V2.assets.map((a) => ({ symbol: a.symbol, quote: undefined, forecast: null }))).map((r) => {
          const w = r.quote ? guardWords(r.quote.verdict, { session: marketSession(new Date(now)) }) : null;
          const age = r.quote?.timestamp ? markAge(Number(r.quote.timestamp) * 1000, now) : null;
          return (
            <li key={r.symbol} className="feed-row">
              <Avatar symbol={r.symbol} size="sm" />
              <span className="feed-name">
                <strong>{displayName(r.symbol)}</strong>
                {r.quote === undefined ? (
                  <span className="skeleton" style={{ width: 160, height: 12 }} />
                ) : (
                  <span className={`feed-state feed-${w?.tone ?? 'refused'}`}>
                    <span className="feed-dot" aria-hidden="true" />
                    {w?.state ?? 'Couldn’t read the guard'}
                  </span>
                )}
              </span>
              <span className="feed-price num">
                {r.quote === undefined ? (
                  <span className="skeleton" style={{ width: 64, height: 16 }} />
                ) : r.quote?.price != null ? (
                  usd(guardUsd(r.quote.price))
                ) : (
                  '–'
                )}
                {age && <span className="muted small">{age.text}</span>}
                {r.forecast !== null && <span className="feed-fc small">Forecast {usd(r.forecast)}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <footer className="feed-foot muted small">
        <Icon name="shieldCheck" size={14} />
        <span>
          Weekend Guard prices a{' '}
          <a href={contractUrl(GUARD_V2.blendPool)} target="_blank" rel="noreferrer">
            Blend v2 pool
          </a>{' '}
          on testnet.{' '}
          <a href={contractUrl(GUARD_V2.id)} target="_blank" rel="noreferrer">
            Guard contract
          </a>
          . <a href="#/fake">Try to fake it ›</a>
        </span>
      </footer>
    </section>
  );
}
