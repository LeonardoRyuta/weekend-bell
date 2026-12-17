import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { contractUrl, usd } from '../lib/format';
import type { OracleView as View } from '../lib/types';

/** The weekend mark as other contracts see it: SEP-40 lastprice(Other(symbol)). */
export function OracleView({ symbol }: { symbol: string }) {
  const { client, version } = useApp();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      client.oracle(symbol).then(
        (v) => live && (setView(v), setError(null)),
        (e: Error) => live && setError(e.message),
      );
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [client, symbol, version]);

  const price = view?.price != null ? Number(view.price) / 10 ** view.decimals : null;
  return (
    <section className="panel oracle" aria-labelledby="oracle-h">
      <h2 id="oracle-h">Oracle view</h2>
      <p className="muted small">
        What another Stellar contract reads from this one through the SEP-40 price feed interface.
      </p>
      <dl className="oracle-rows">
        <div>
          <dt>
            <code>lastprice(Other(&quot;{symbol}&quot;))</code>
          </dt>
          <dd>
            {error ? (
              <span className="muted">unavailable</span>
            ) : !view ? (
              '…'
            ) : view.price === null ? (
              <span className="muted">None: no live {symbol} market is open (replays are excluded)</span>
            ) : (
              <>
                {usd(price!)} <span className="muted small">raw {view.price.toString()}</span>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>
            <code>decimals()</code>
          </dt>
          <dd>{view ? view.decimals : '…'}</dd>
        </div>
        {view?.timestamp != null && (
          <div>
            <dt>timestamp</dt>
            <dd>{new Date(Number(view.timestamp) * 1000).toISOString().replace('.000Z', 'Z')}</dd>
          </div>
        )}
      </dl>
      <p className="muted small">
        Lending and perp protocols can read a live weekend price for {symbol} here instead of Friday&rsquo;s stale close. It
        answers for the newest live {symbol} market while it is still open; replays of past weekends never feed it.
        {client.mode === 'testnet' && (
          <>
            {' '}
            <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
              Contract on stellar.expert
            </a>
          </>
        )}
      </p>
    </section>
  );
}
