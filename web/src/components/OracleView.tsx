import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { contractUrl, refUsd, signedPct, toUsdc, usd } from '../lib/format';
import { isRolling } from '../lib/rolling';
import { siteMode } from '../copy';
import { markAge } from '../lib/markAge';
import { costToMoveMark } from '../trade/mark';
import type { MarketSnapshot, OracleView as View } from '../lib/types';

/** Contract v3 exposes mark_cost; older contracts and the mock client do not. */
interface MarkCostReader {
  markCost(id: number, moveBps: number): Promise<{ cost: bigint } | null>;
}
const canMarkCost = (c: unknown): c is MarkCostReader => typeof (c as MarkCostReader | null)?.markCost === 'function';

/** The weekend-guard contract ID, if the deployments file names one (weekendGuard: "C…" or { contractId }). */
function guardId(d: unknown): string | null {
  const g = (d as Record<string, unknown> | undefined)?.weekendGuard ?? (d as Record<string, unknown> | undefined)?.guard;
  if (typeof g === 'string' && g.startsWith('C')) return g;
  const id = (g as { contractId?: unknown } | undefined)?.contractId;
  return typeof id === 'string' && id.startsWith('C') ? id : null;
}

const MOVE_BPS = 100;

const GUARD_README_URL = 'https://github.com/LeonardoRyuta/weekend-bell/tree/main/contracts/weekend-guard';

/**
 * The weekend mark as other contracts see it: SEP-40 lastprice(Other(symbol)), what it
 * means, what it costs to push it around, and who reads it (the weekend guard).
 */
export function OracleView({ symbol, snap, live = true }: { symbol: string; snap?: MarketSnapshot; live?: boolean }) {
  const { client, version } = useApp();
  const now = Date.now();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chainCost, setChainCost] = useState<{ up: bigint | null; down: bigint | null } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      client.oracle(symbol).then(
        (v) => alive && (setView(v), setError(null)),
        (e: Error) => alive && setError(e.message),
      );
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [client, symbol, version]);

  const marketId = snap?.market.id;
  const hasPrice = view?.price != null;
  useEffect(() => {
    setChainCost(null);
    if (marketId === undefined || !live || !hasPrice || !canMarkCost(client)) return;
    let alive = true;
    void Promise.all([client.markCost(marketId, MOVE_BPS), client.markCost(marketId, -MOVE_BPS)]).then(([up, down]) => {
      if (alive && (up || down)) setChainCost({ up: up?.cost ?? null, down: down?.cost ?? null });
    });
    return () => {
      alive = false;
    };
  }, [client, marketId, live, version, hasPrice]);

  const price = view?.price != null ? Number(view.price) / 10 ** view.decimals : null;
  const m = snap?.market;
  const ref = m ? refUsd(m) : null;
  const local = m && live && view?.price != null ? { up: costToMoveMark(m, MOVE_BPS).cost, down: costToMoveMark(m, -MOVE_BPS).cost } : null;
  const guard = guardId(client.deployments);
  const fmtCost = (x: number) => (Number.isFinite(x) ? usd(x) : 'not possible (past the outer range)');

  return (
    <section className="oracle" aria-labelledby="oracle-h">
      <h3 id="oracle-h">The weekend mark, as other contracts read it</h3>
      <p className="muted small">
        While trading is open, this contract publishes one number per stock: the market&rsquo;s expected Monday opening price
        (the odds-weighted middle of every range). Other Stellar contracts read it through the standard SEP-40 price feed
        call, so a lending or perp protocol can see a live weekend price instead of Friday&rsquo;s stale close.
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
              <span className="muted">
                None: no live {symbol} market has traded or settled yet ({isRolling(client.deployments) ? 'practice rounds' : 'replays'} never feed it)
              </span>
            ) : (
              <>
                {usd(price!)}
                {ref !== null && <span className="muted small"> {signedPct(((price! - ref) / ref) * 10_000)} vs {siteMode(client) === 'practice' ? 'start' : 'Friday'}</span>}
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
            <dt title="The time of the last trade (or of settlement), not the time you read it.">timestamp = last trade</dt>
            <dd>
              {view.timestamp > 0n ? (
                <>
                  {new Date(Number(view.timestamp) * 1000).toISOString().replace('.000Z', 'Z')}{' '}
                  <span className="muted small">{markAge(Number(view.timestamp) * 1000, now).text}</span>
                  {markAge(Number(view.timestamp) * 1000, now).stale && <span className="label label-stale"> older than 24 h</span>}
                </>
              ) : (
                'no trades yet'
              )}
            </dd>
          </div>
        )}
        {(chainCost || local) && (
          <div className="mark-cost">
            <dt title="The cheapest buy that pushes the mark this far. Whoever does it holds shares that only pay off if the open really moves that way, so a false mark is expensive.">
              Cost to move the mark 1%
              {chainCost ? <span className="label"> from the contract&rsquo;s mark_cost</span> : <span className="label"> estimated</span>}
            </dt>
            <dd>
              {chainCost ? (
                <>
                  up {chainCost.up !== null ? usd(toUsdc(chainCost.up)) : 'out of reach'}, down{' '}
                  {chainCost.down !== null ? usd(toUsdc(chainCost.down)) : 'out of reach'}
                </>
              ) : (
                <>
                  up {fmtCost(local!.up)}, down {fmtCost(local!.down)}
                </>
              )}
            </dd>
          </div>
        )}
      </dl>
      {(chainCost || local) && (
        <p className="muted small">
          Moving the mark is not free: it means buying the ranges you push towards, at a loss if the open does not follow. Deeper
          liquidity (a bigger b) makes it dearer.
          {chainCost
            ? ' Computed by the contract (mark_cost): the cheapest single-range buy that moves the mark this far.'
            : ' Estimated in your browser from the market’s public state.'}
        </p>
      )}
      <p className="muted small">
        It answers for the newest live {symbol} market; replays of past weekends and practice rounds never feed it.
        Its <strong>timestamp is the last trade time</strong>, not the time you read it: lenders such as Blend reject marks
        older than about 24 hours, so a quiet weekend market goes stale. After a market settles, v3&rsquo;s{' '}
        <code>lastprice</code> returns the actual verified open.
      </p>
      <p className="muted small">
        The weekend guard shows a consumer: it reads this mark and refuses prices that are stale or too far from it.{' '}
        <a href={GUARD_README_URL} target="_blank" rel="noreferrer">
          Weekend-guard README on GitHub
        </a>
        {guard && (
          <>
            {'. '}
            <a href={contractUrl(guard)} target="_blank" rel="noreferrer">
              guard contract on stellar.expert (testnet)
            </a>
          </>
        )}
        .
        {client.mode === 'testnet' && (
          <>
            {' '}
            <a href={contractUrl(client.contractId)} target="_blank" rel="noreferrer">
              Weekend Bell contract on stellar.expert
            </a>
          </>
        )}
      </p>
    </section>
  );
}
