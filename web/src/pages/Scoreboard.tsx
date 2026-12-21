import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { PythCredit } from '../components/PythCredit';
import { contractUrl, signedPct, txUrl } from '../lib/format';
import { parseScoreboard, summarise, type ParseResult, type ScoreboardMarket } from '../scoreboard/schema';
import { SAMPLE_SCOREBOARD } from '../scoreboard/sample';
import { DEPLOYMENT_FILES, loadDeployments } from '../lib/client';
import { botDirectory } from '../lib/bots';
import { Trader } from '../components/BotLabel';
import type { BotInfo, Deployments } from '../lib/types';

/** Bots per contract ID, from the main and sandbox deployment files (main's bots also traded its previous contract). */
function useBotsByContract(): { byContract: Map<string, Map<string, BotInfo>>; all: Map<string, BotInfo> } {
  const [deps, setDeps] = useState<(Deployments | null)[]>([]);
  useEffect(() => {
    let alive = true;
    void Promise.all([loadDeployments(DEPLOYMENT_FILES.main), loadDeployments(DEPLOYMENT_FILES.sandbox)]).then((d) => alive && setDeps(d));
    return () => {
      alive = false;
    };
  }, []);
  const byContract = new Map<string, Map<string, BotInfo>>();
  for (const d of deps) {
    if (!d) continue;
    const bots = botDirectory(d);
    if (!bots.size) continue;
    byContract.set(d.contractId, bots);
    if (d.previous?.contractId) byContract.set(d.previous.contractId, bots);
  }
  return { byContract, all: botDirectory(...deps) };
}

type Load = { state: 'loading' } | { state: 'missing' } | { state: 'ok'; result: ParseResult; sample: boolean };

async function fetchScoreboard(): Promise<unknown | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}scoreboard.json`, { cache: 'no-store' });
    // Dev servers answer unknown paths with index.html, so insist on JSON.
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const absPct = (bps: number) => `${(Math.abs(bps) / 100).toFixed(2)}%`;

/** How accurate was the weekend crowd, compared with just using Friday's close? */
export function ScoreboardPage() {
  const { client } = useApp();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const bots = useBotsByContract();

  useEffect(() => {
    let alive = true;
    void fetchScoreboard().then((raw) => {
      if (!alive) return;
      if (raw !== null) setLoad({ state: 'ok', result: parseScoreboard(raw), sample: false });
      else if (client.mode === 'mock') setLoad({ state: 'ok', result: parseScoreboard(SAMPLE_SCOREBOARD), sample: true });
      else setLoad({ state: 'missing' });
    });
    return () => {
      alive = false;
    };
  }, [client]);

  const markets = load.state === 'ok' ? (load.result.file?.markets ?? []) : [];
  const live = markets.filter((m) => m.oracle === 'pyth' && !m.replay);
  const replays = markets.filter((m) => m.oracle === 'pyth' && m.replay);
  const synthetic = markets.filter((m) => m.oracle === 'synthetic');

  return (
    <div className="page scoreboard">
      <a className="back" href="#/">
        All markets
      </a>
      <header className="score-head">
        <h1 className="display">Scoreboard</h1>
        <p className="lede">
          Every weekend, the market&rsquo;s odds add up to one forecast of Monday&rsquo;s opening price: the weekend mark. Was
          it closer to the real open than simply assuming Friday&rsquo;s close would hold?
        </p>
        <p className="muted small">
          &ldquo;Miss&rdquo; is how far each guess was from the verified opening price, as a percentage of that price. Smaller
          is better. The Brier score grades the whole set of odds: 0 is a perfect forecast, spreading the odds evenly over every
          range scores about 0.9, and 2 is confidently wrong.
        </p>
      </header>

      {load.state === 'loading' && <p className="muted loading">Reading the scoreboard…</p>}
      {load.state === 'missing' && (
        <div className="notice empty">
          <p>
            <strong>No weekends scored yet.</strong> The keeper publishes a score for each market after it settles on Monday
            at 09:30 New York time. Come back after the next bell, or look at the settled markets in the meantime.
          </p>
          <a href="#/">See the markets</a>
        </div>
      )}
      {load.state === 'ok' && load.result.error && <p className="notice notice-error">Could not read the scoreboard. {load.result.error}</p>}
      {load.state === 'ok' && load.sample && (
        <p className="notice credit-synth">
          <strong>Synthetic example.</strong> Mock mode has no scoreboard file, so this page shows invented numbers to explain
          the layout. Nothing here is real data.
        </p>
      )}
      {load.state === 'ok' && !load.result.error && markets.length === 0 && (
        <div className="notice empty">
          <p>
            <strong>No weekends scored yet.</strong> Scores appear here after the first market settles.
          </p>
        </div>
      )}
      {load.state === 'ok' && load.result.skipped > 0 && (
        <p className="muted small">{load.result.skipped} entries were skipped because they were incomplete.</p>
      )}

      {live.length > 0 && (
        <ScoreSection title="Live weekends, settled by Pyth" list={live} kind="pyth" sample={load.state === 'ok' && load.sample} bots={bots.byContract} />
      )}
      {replays.length > 0 && (
        <ScoreSection
          title="Replays of past weekends"
          note="Replays reopen an archived weekend. Traders could know the answer, so these grade the mechanics, not the crowd."
          list={replays}
          kind="pyth"
          bots={bots.byContract}
          sample={load.state === 'ok' && load.sample}
        />
      )}
      {synthetic.length > 0 && (
        <ScoreSection
          title="Sandbox markets (synthetic prices)"
          note="Practice markets settled on synthetic prices from a test key, not Pyth. They show the scoring, not real forecasting skill."
          list={synthetic}
          kind="synthetic"
          bots={bots.byContract}
          sample={load.state === 'ok' && load.sample}
        />
      )}
      {load.state === 'ok' && !load.sample && markets.length > 0 && bots.all.size > 0 && (
        <section className="group score-bots" aria-labelledby="bots-h">
          <h2 id="bots-h" className="group-title">
            Our labelled bots <span className="count">{bots.all.size}</span>
          </h2>
          <p className="muted small">
            Trade and trader counts include every address except the market&rsquo;s funder, so they include these test bots
            whenever they traded. Each runs a published strategy; none is an outside user.
          </p>
          <ul className="bot-list">
            {[...bots.all.values()].map((b) => (
              <li key={b.address}>
                <Trader address={b.address} bots={bots.all} />
                <span className="muted small">
                  {b.label}
                  {b.strategy ? `: ${b.strategy}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {load.state === 'ok' && load.result.file?.generatedAt && !load.sample && (
        <p className="muted small detail-foot">Scores computed by the keeper from on-chain data, {new Date(load.result.file.generatedAt).toUTCString()}.</p>
      )}
    </div>
  );
}

function ScoreSection({
  title,
  note,
  list,
  kind,
  sample,
  bots,
}: {
  title: string;
  note?: string;
  list: ScoreboardMarket[];
  kind: 'pyth' | 'synthetic';
  sample: boolean;
  /** Labelled bots per contract ID: trader counts on those contracts may include them. */
  bots?: Map<string, Map<string, BotInfo>>;
}) {
  const s = summarise(list)!;
  const maxMiss = Math.max(1, ...list.flatMap((m) => [Math.abs(m.crowdErrorBps), Math.abs(m.fridayErrorBps)]));
  return (
    <section className="group score-sec" aria-label={title}>
      <h2 className="group-title">
        {title} <span className="count">{list.length}</span>
      </h2>
      {note && <p className="muted small">{note}</p>}
      <div className="score-tiles">
        <div>
          <span className="score-big">
            {s.crowdCloser}
            <small> of {s.count}</small>
          </span>
          <span className="muted small">markets where the crowd beat Friday&rsquo;s close</span>
        </div>
        <div>
          <span className="score-big">{absPct(s.crowdMae)}</span>
          <span className="muted small">average miss of the weekend mark</span>
        </div>
        <div>
          <span className="score-big">{absPct(s.fridayMae)}</span>
          <span className="muted small">average miss of Friday&rsquo;s close</span>
        </div>
        <div>
          <span className="score-big">{s.meanBrier.toFixed(2)}</span>
          <span className="muted small">
            average Brier{s.meanPriorBrier !== null ? ` (starting odds: ${s.meanPriorBrier.toFixed(2)})` : ''}
          </span>
        </div>
      </div>

      <div className="score-legend small" aria-hidden="true">
        <span>
          <i className="sw sw-crowd" /> Weekend mark miss
        </span>
        <span>
          <i className="sw sw-friday" /> Friday close miss
        </span>
      </div>
      <div className="table-scroll">
        <table className="score-table">
          <thead>
            <tr>
              <th scope="col">Weekend</th>
              <th scope="col">Stock</th>
              <th scope="col">Miss: crowd vs Friday</th>
              <th scope="col">Opened in</th>
              <th scope="col" title="The odds the market gave the range that won, when trading closed">
                Odds of the winner
              </th>
              <th scope="col">Brier</th>
              <th scope="col">Trades</th>
              <th scope="col">Proof</th>
            </tr>
          </thead>
          <tbody>
            {list.map((m) => {
              const better = Math.abs(m.crowdErrorBps) < Math.abs(m.fridayErrorBps);
              return (
                <tr key={`${m.contractId ?? ''}:${m.marketId}`}>
                  <td>{m.weekend}</td>
                  <th scope="row">{m.symbol}</th>
                  <td className="score-bars">
                    <span className="sbar-row" title={`Weekend mark missed by ${signedPct(m.crowdErrorBps)}`}>
                      <span className="sbar sbar-crowd" style={{ width: `${(Math.abs(m.crowdErrorBps) / maxMiss) * 100}%` }} />
                      <span className="sbar-val">{absPct(m.crowdErrorBps)}</span>
                    </span>
                    <span className="sbar-row" title={`Friday close missed by ${signedPct(m.fridayErrorBps)}`}>
                      <span className="sbar sbar-friday" style={{ width: `${(Math.abs(m.fridayErrorBps) / maxMiss) * 100}%` }} />
                      <span className="sbar-val">{absPct(m.fridayErrorBps)}</span>
                    </span>
                    <span className={`small ${better ? 'up' : 'muted'}`}>{better ? 'Crowd closer' : Math.abs(m.crowdErrorBps) === Math.abs(m.fridayErrorBps) ? 'Tie' : 'Friday closer'}</span>
                  </td>
                  <td>{m.winningRange ?? `range ${m.winningBucket + 1} of ${m.bucketCount}`}</td>
                  <td>
                    {(m.winnerFinalOdds * 100).toFixed(1)}%
                    {m.winnerPriorOdds !== undefined && <span className="muted small"> from {(m.winnerPriorOdds * 100).toFixed(1)}%</span>}
                  </td>
                  <td>{m.brier.toFixed(2)}</td>
                  <td>
                    {m.trades}
                    {m.traders !== undefined && <span className="muted small"> by {m.traders}</span>}
                    {!sample && m.traders && m.contractId && bots?.get(m.contractId)?.size ? (
                      <span className="muted small" title="Counts include our labelled test bots when they traded; see the list below.">
                        {' '}
                        (may include labelled bots)
                      </span>
                    ) : null}
                  </td>
                  <td>
                    {m.settleTx && !sample ? (
                      <a href={txUrl(m.settleTx)} target="_blank" rel="noreferrer">
                        Settle tx
                      </a>
                    ) : m.contractId && !sample ? (
                      <a href={contractUrl(m.contractId)} target="_blank" rel="noreferrer">
                        Contract
                      </a>
                    ) : (
                      <span className="muted">–</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {kind === 'pyth' && !sample && <PythCredit what="Scores computed from Pyth-verified opening prices" real />}
      {kind === 'synthetic' && <p className="credit credit-synth">Synthetic prices: not Pyth data.</p>}
    </section>
  );
}
