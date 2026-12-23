import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { useBots } from '../components/BotLabel';
import { OFFICIAL_PYTH_VERIFIER, oracleKind } from '../lib/oracle';
import { TESTNET_LOG_URL, botKind } from '../lib/bots';
import { accountUrl, bucketRanges, contractUrl, shortAddr, toUsdc, txUrl, usd } from '../lib/format';
import { localTime } from '../lib/rolling';
import type { CopyMode } from '../copy';
import type { MarketSnapshot, Phase, TradeEvent } from '../lib/types';
import { rangeLabel, selectionLabel } from './words';
import { legsOf } from '../bets/position';

interface RulesProps {
  name: string;
  mode: CopyMode;
  /** "Mon 28 Dec, 09:30 ET" or "12:30" (practice, viewer's time). */
  when: string;
  /** "Mon 28 Dec, 16:00 ET" / "12:25": when trading stops. */
  closes: string;
  feeBps: number;
}

/** Two lines on how it pays, the rest behind Show more. */
export function Rules({ name, mode, when, closes, feeBps }: RulesProps) {
  const [more, setMore] = useState(false);
  const practice = mode === 'practice';
  const mock = mode === 'mock';
  const summary = practice
    ? `Each share pays $1 if ${name}'s practice price at ${when} is in your range, and $0 if not. Practice prices are Hyperliquid's live 24/7 perp price.`
    : mock
      ? `Each share pays $1 if ${name}'s simulated open is in your range, and $0 if not. Everything runs in this browser.`
      : `Each share pays $1 if ${name}'s Pyth price at ${when} is in your range, and $0 if not.`;
  return (
    <section className="card mk-sec" aria-labelledby="rules-h">
      <h2 id="rules-h" className="mk-sec-title">
        Rules
      </h2>
      <p className="mk-rules">{summary}</p>
      {more && (
        <ul className="mk-rules-more">
          {!practice && !mock && <li>The price is Pyth&rsquo;s signed price at exactly 09:30:00.000 New York time, checked on-chain before anyone is paid.</li>}
          {mode === 'replay' && <li>This is a replay of a past weekend, so the answer is already public.</li>}
          <li>If no valid price arrives within 72 hours, the market is called off and everyone is refunded at the last chances.</li>
          <li>Prices include a {feeBps / 100}% fee. Network fees are covered on testnet.</li>
          <li>Your max loss is what you pay. You can sell any time before trading closes at {closes}.</li>
          <li>Test dollars only. They have no value.</li>
        </ul>
      )}
      <button type="button" className="btn-text mk-more" aria-expanded={more} onClick={() => setMore((m) => !m)}>
        {more ? 'Show less' : 'Show more'}
      </button>
    </section>
  );
}

/** Recent buys and sells: time, who, what, how much. Our house bots are tagged "House bot". */
export function Activity({ snap }: { snap: MarketSnapshot }) {
  const { client, version, address } = useApp();
  const bots = useBots();
  const [trades, setTrades] = useState<TradeEvent[] | null>(null);
  const id = snap.market.id;
  const ranges = bucketRanges(snap.market);

  useEffect(() => {
    if (!client.recentTrades) return;
    let alive = true;
    const load = () => void client.recentTrades!(id, 10).then((t) => alive && setTrades(t), () => alive && setTrades([]));
    load();
    const t = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [client, id, version]);

  const what = (shares: bigint[]) => {
    // Higher / Lower bets read as such; exact ranges by their prices.
    const legs = legsOf(snap.market, shares);
    if (legs.length && legs.every((l) => l.kind !== 'range')) return legs.map((l) => l.short).join(' + ');
    const hit = shares.map((s, i) => (s > 0n ? i : -1)).filter((i) => i >= 0);
    if (hit.length === 1) return rangeLabel(ranges[hit[0]]);
    return selectionLabel(ranges, hit) || '–';
  };

  return (
    <section className="card mk-sec" aria-labelledby="act-h">
      <h2 id="act-h" className="mk-sec-title">
        Activity
      </h2>
      {!client.recentTrades ? (
        <p className="muted">No trades to show in the offline demo.</p>
      ) : trades === null ? (
        <p className="muted">Loading…</p>
      ) : trades.length === 0 ? (
        <p className="muted">No trades yet.</p>
      ) : (
        <>
          <table className="table mk-act">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Trader</th>
                <th scope="col">Range</th>
                <th scope="col" className="num">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {trades.map((t) => {
                const bot = bots.get(t.user);
                return (
                  <tr key={`${t.txHash}:${t.kind}:${t.user}`}>
                    <td className="muted">{t.at ? localTime(t.at) : ''}</td>
                    <td>
                      <a href={accountUrl(t.user)} target="_blank" rel="noreferrer" className="mono">
                        {shortAddr(t.user)}
                      </a>
                      {address === t.user && <span className="pill pill-muted mk-who">You</span>}
                      {bot && (
                        <span className="pill pill-muted mk-who" title={`Run by the Weekend Bell team, not a user: ${botKind(bot)}`}>
                          House bot
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={t.kind === 'buy' ? 'up' : 'down'}>{t.kind === 'buy' ? 'Buy' : 'Sell'}</span> {what(t.shares)}
                    </td>
                    <td className="num">
                      <a href={txUrl(t.txHash)} target="_blank" rel="noreferrer" aria-label={`${usd(toUsdc(t.amount))}, view transaction`}>
                        {usd(toUsdc(t.amount))}
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {bots.size > 0 && (
            <p className="muted small mk-note">
              Trades tagged House bot come from test accounts we run (wb-alice, bob and carol), not users. Each is listed in the{' '}
              <a href={TESTNET_LOG_URL} target="_blank" rel="noreferrer">
                testnet log
              </a>
              .
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** Ids and links for people who want to check: contract, verifier, settle transaction, price feed. */
export function Details({ snap, phase }: { snap: MarketSnapshot; phase: Phase }) {
  const { client } = useApp();
  const m = snap.market;
  const [settleHash, setSettleHash] = useState<string | null>(null);
  useEffect(() => {
    if (phase === 'Settled') void client.settleTxHash(m.id).then(setSettleHash);
  }, [client, m.id, phase]);
  const testnet = client.mode === 'testnet';
  const verifier = client.deployments?.pythVerifier ?? OFFICIAL_PYTH_VERIFIER;
  const pyth = oracleKind(client) === 'pyth';

  return (
    <section className="card mk-sec" aria-labelledby="det-h">
      <details className="mk-details">
        <summary>
          <h2 id="det-h" className="mk-sec-title">
            Details
          </h2>
        </summary>
        <dl className="mk-dl">
          <div>
            <dt>Market id</dt>
            <dd>{m.id}</dd>
          </div>
          <div>
            <dt>Symbol</dt>
            <dd className="mono">{m.symbol}</dd>
          </div>
          <div>
            <dt>Contract</dt>
            <dd>
              {testnet ? (
                <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer" className="mono">
                  {shortAddr(client.contractId)}
                </a>
              ) : (
                'In-browser demo'
              )}
            </dd>
          </div>
          {testnet && (
            <div>
              <dt>Price check</dt>
              <dd>
                <a href={contractUrl(verifier)} target="_blank" rel="noreferrer">
                  {pyth ? 'Pyth verifier' : 'Practice verifier (not Pyth)'}
                </a>
              </dd>
            </div>
          )}
          {testnet && phase === 'Settled' && (
            <div>
              <dt>Settlement</dt>
              <dd>
                {settleHash ? (
                  <a href={txUrl(settleHash)} target="_blank" rel="noreferrer">
                    View transaction
                  </a>
                ) : (
                  'Looking it up…'
                )}
              </dd>
            </div>
          )}
          <div>
            <dt>Liquidity</dt>
            <dd>{usd(toUsdc(m.b), 0)}</dd>
          </div>
          <div>
            <dt>Pool</dt>
            <dd>{usd(toUsdc(m.collateral))}</dd>
          </div>
          {m.min_publishers ? (
            <div>
              <dt>Min. Pyth publishers</dt>
              <dd>{m.min_publishers}</dd>
            </div>
          ) : null}
        </dl>
        <p className="small">
          <a href="#/developers">Read this price from another contract ›</a>
        </p>
      </details>
    </section>
  );
}
