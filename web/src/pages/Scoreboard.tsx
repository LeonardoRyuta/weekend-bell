import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { PythCredit } from '../components/PythCredit';
import { contractUrl, txUrl } from '../lib/format';
import { displayName } from '../copy';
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
      <header className="page-head">
        <div>
        <h1 className="question">How close was the crowd?</h1>
        <p className="page-dek">
          Every weekend, the market&rsquo;s odds add up to one forecast of Monday&rsquo;s opening price: the weekend mark. Was
          it closer to the real open than simply assuming Friday&rsquo;s close would hold?
        </p>
        <p className="muted">A miss is how far a guess was from the verified opening price, as a share of that price. Smaller is better.</p>
        </div>
      </header>

      {load.state === 'loading' && <p className="muted loading">Reading the scoreboard…</p>}
      {load.state === 'missing' && (
        <div className="empty">
          <p>
            <strong>No weekends scored yet.</strong> A score appears here for each market after it settles on Monday
            at 09:30 New York time. Come back after the next bell, or look at the settled markets in the meantime.
          </p>
          <a href="#/">See the markets</a>
        </div>
      )}
      {load.state === 'ok' && load.result.error && <p className="notice notice-error">Could not read the scoreboard. {load.result.error}</p>}
      {load.state === 'ok' && load.sample && (
        <p className="notice">
          <b>Invented example.</b> The offline demo has no scoreboard file, so this page shows invented numbers to explain
          the layout. Nothing here is real data.
        </p>
      )}
      {load.state === 'ok' && !load.result.error && markets.length === 0 && (
        <div className="empty">
          <p>
            <strong>No weekends scored yet.</strong> Scores appear here after the first market settles.
          </p>
        </div>
      )}
      {load.state === 'ok' && load.result.skipped > 0 && (
        <p className="muted small">{load.result.skipped} entries were skipped because they were incomplete.</p>
      )}

      {live.length > 0 && (
        <ScoreSection title="Real weekends, settled by Pyth" list={live} kind="pyth" sample={load.state === 'ok' && load.sample} bots={bots.byContract} />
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
          title="Practice rounds"
          note="Made-up prices. These show how the scoring works, not real forecasting skill."
          list={synthetic}
          kind="synthetic"
          bots={bots.byContract}
          sample={load.state === 'ok' && load.sample}
        />
      )}
      {load.state === 'ok' && !load.sample && markets.length > 0 && bots.all.size > 0 && (
        <section className="section score-bots" aria-labelledby="bots-h">
          <header className="section-head">
            <h2 id="bots-h">Our own test bots</h2>
          </header>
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
        <p className="muted small detail-foot">Scores worked out from on-chain data, {new Date(load.result.file.generatedAt).toUTCString()}.</p>
      )}
    </div>
  );
}

/** The scoreboard's lead sentence. Markets with no trades are counted apart: their mark is just the starting odds. */
export function scoreSentence(list: ScoreboardMarket[], unit: string): string {
  const traded = list.filter((m) => m.trades > 0);
  const quiet = list.length - traded.length;
  const quietText = quiet ? ` ${quiet} more had no trades, so their mark is just the starting odds and isn’t counted.` : '';
  if (!traded.length)
    return list.length === 1
      ? `This ${unit} had no trades, so its mark is just the starting odds. There is no crowd to score yet.`
      : `None of these ${list.length} ${unit}s had a trade, so their marks are just the starting odds. There is no crowd to score yet.`;
  const s = summarise(traded)!;
  return `The crowd was closer to the real price than ${list[0]?.oracle === 'synthetic' ? 'the start price' : 'Friday’s close'} in ${s.crowdCloser} of ${s.count} ${unit}${s.count === 1 ? '' : 's'} that had trades. Its average miss was ${absPct(s.crowdMae)}, against ${absPct(s.fridayMae)}.${quietText}`;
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
  const maxMiss = Math.max(1, ...list.flatMap((m) => [Math.abs(m.crowdErrorBps), Math.abs(m.fridayErrorBps)]));
  const ref = kind === 'synthetic' ? 'Start price' : 'Friday’s close';
  const unit = kind === 'synthetic' ? 'round' : 'weekend';
  return (
    <section className="section score-sec" aria-label={title}>
      <header className="section-head">
        <h2>{title}</h2>
        <span className="section-count">
          {list.length} {unit}
          {list.length === 1 ? '' : 's'}
        </span>
      </header>
      <p className="lede">{scoreSentence(list, unit)}</p>
      {note && <p className="muted">{note}</p>}

      <p className="dotplot-key" aria-hidden="true">
        <span>Bronze dot: the crowd&rsquo;s miss</span>
        <span>Hollow dot: {kind === 'synthetic' ? 'the start price' : 'Friday’s close'}, if nothing moved</span>
      </p>
      <ul className="dotplot" aria-label={`How far each guess missed. Bronze: the crowd. Hollow: ${ref}.`}>
        {list.map((m) => {
          const crowd = Math.abs(m.crowdErrorBps);
          const fri = Math.abs(m.fridayErrorBps);
          const quiet = m.trades === 0;
          return (
            <li key={`${m.contractId ?? ''}:${m.marketId}`} className={quiet ? 'is-quiet' : undefined}>
              <span className="dotplot-name">
                {displayName(m.symbol)} <span className="muted">{m.weekend}</span>
              </span>
              <span className="dotplot-track" aria-hidden="true">
                <span className="dotplot-dot is-ref" style={{ ['--x' as string]: `${(fri / maxMiss) * 100}%` }} />
                <span className="dotplot-dot is-crowd" style={{ ['--x' as string]: `${(crowd / maxMiss) * 100}%` }} />
              </span>
              <span className="sr-only">
                {quiet
                  ? `No trades. The starting odds missed by ${absPct(crowd)}.`
                  : crowd < fri
                    ? `Crowd missed by ${absPct(crowd)}, ${kind === 'synthetic' ? 'the start price' : 'Friday’s close'} by ${absPct(fri)}.`
                    : crowd === fri
                      ? `Both missed by ${absPct(crowd)}.`
                      : `${ref} was closer: ${absPct(fri)} against the crowd’s ${absPct(crowd)}.`}
              </span>
            </li>
          );
        })}
      </ul>

      <details className="details">
        <summary>The full table, with proof links</summary>
        <div className="table-scroll">
          <table className="score-table">
            <thead>
              <tr>
                <th scope="col">{kind === 'synthetic' ? 'Round' : 'Weekend'}</th>
                <th scope="col">Stock</th>
                <th scope="col">Crowd missed by</th>
                <th scope="col">{ref} missed by</th>
                <th scope="col">Ended in</th>
                <th scope="col" title="The odds the market gave the range that won, when trading closed">
                  Chance it gave the winner
                </th>
                <th scope="col" title="0 is a perfect forecast; spreading the odds evenly scores about 0.9">
                  Brier score
                </th>
                <th scope="col">Trades</th>
                <th scope="col">Proof</th>
              </tr>
            </thead>
            <tbody>
              {list.map((m) => (
                <tr key={`${m.contractId ?? ''}:${m.marketId}`}>
                  <td>{m.weekend}</td>
                  <th scope="row">{displayName(m.symbol)}</th>
                  <td className="fig">{absPct(m.crowdErrorBps)}</td>
                  <td className="fig">{absPct(m.fridayErrorBps)}</td>
                  <td className="fig">{m.winningRange ?? `range ${m.winningBucket + 1} of ${m.bucketCount}`}</td>
                  <td className="fig">
                    {(m.winnerFinalOdds * 100).toFixed(1)}%
                    {m.winnerPriorOdds !== undefined && <span className="muted"> from {(m.winnerPriorOdds * 100).toFixed(1)}%</span>}
                  </td>
                  <td className="fig">{m.brier.toFixed(2)}</td>
                  <td className="fig">
                    {m.trades === 0 ? 'none' : m.trades}
                    {m.trades > 0 && m.traders !== undefined && <span className="muted"> by {m.traders}</span>}
                    {!sample && m.traders && m.contractId && bots?.get(m.contractId)?.size ? (
                      <span className="muted" title="Counts include our labelled test bots when they traded; see the list below.">
                        {' '}
                        (may include our bots)
                      </span>
                    ) : null}
                  </td>
                  <td>
                    {m.settleTx && !sample ? (
                      <a href={txUrl(m.settleTx)} target="_blank" rel="noreferrer">
                        Settlement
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
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {kind === 'pyth' && !sample && <PythCredit what="Scores computed from Pyth-verified opening prices" real />}
    </section>
  );
}
