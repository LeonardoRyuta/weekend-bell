import { useEffect, useState } from 'react';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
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

/** '2026-12-24' -> '24 Dec 2026' (the date as written, no time-zone shift). */
const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

const absPct = (bps: number) => `${(Math.abs(bps) / 100).toFixed(2)}%`;

type Kind = 'live' | 'replay' | 'practice';
const KIND_LABEL: Record<Kind, string> = { live: 'Live', replay: 'Replays', practice: 'Practice' };

/** How accurate was the weekend forecast, compared with just assuming no change? */
export function ScoreboardPage() {
  const { client } = useApp();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [picked, setPicked] = useState<Kind | null>(null);
  const bots = useBotsByContract();

  useEffect(() => {
    // The offline demo always shows the invented sample: the published file holds real settlement results.
    if (client.mode === 'mock') {
      setLoad({ state: 'ok', result: parseScoreboard(SAMPLE_SCOREBOARD), sample: true });
      return;
    }
    let alive = true;
    void fetchScoreboard().then((raw) => {
      if (!alive) return;
      setLoad(raw !== null ? { state: 'ok', result: parseScoreboard(raw), sample: false } : { state: 'missing' });
    });
    return () => {
      alive = false;
    };
  }, [client]);

  const markets = load.state === 'ok' ? (load.result.file?.markets ?? []) : [];
  const sample = load.state === 'ok' && load.sample;
  const byKind: Record<Kind, ScoreboardMarket[]> = {
    live: markets.filter((m) => m.oracle === 'pyth' && !m.replay),
    replay: markets.filter((m) => m.oracle === 'pyth' && m.replay),
    practice: markets.filter((m) => m.oracle === 'synthetic'),
  };
  const kinds = (Object.keys(byKind) as Kind[]).filter((k) => byKind[k].length > 0);
  const kind = picked && kinds.includes(picked) ? picked : (kinds[0] ?? null);
  const list = kind ? byKind[kind] : [];

  return (
    <div className="page leader">
      <header className="page-head">
        <div>
          <h1 className="page-title">How good is the forecast?</h1>
          <p className="page-sub">Was the market&rsquo;s guess closer to the real price than assuming no change?</p>
        </div>
        {sample && <span className="pill pill-practice">Example data</span>}
      </header>

      {load.state === 'loading' && (
        <div className="stat-grid" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card">
              <span className="skeleton" style={{ width: '50%', height: 12 }} />
              <span className="skeleton" style={{ width: '40%', height: 28, marginTop: 8 }} />
            </div>
          ))}
        </div>
      )}
      {(load.state === 'missing' || (load.state === 'ok' && !load.result.error && markets.length === 0)) && (
        <div className="empty">
          <p className="empty-title">No settled markets yet</p>
          <p>Scores appear here once a market settles.</p>
          <a className="btn btn-secondary btn-sm" href="#/">
            See markets
          </a>
        </div>
      )}
      {load.state === 'ok' && load.result.error && <p className="notice notice-error">Couldn&rsquo;t read the leaderboard. {load.result.error}</p>}

      {kinds.length > 1 && (
        <div className="segmented" role="tablist" aria-label="Which markets">
          {kinds.map((k) => (
            <button key={k} type="button" role="tab" className="seg" aria-selected={k === kind} onClick={() => setPicked(k)}>
              {KIND_LABEL[k]} <span className="muted num">{byKind[k].length}</span>
            </button>
          ))}
        </div>
      )}

      {kind && <ScoreSection list={list} kind={kind} sample={sample} bots={bots.byContract} />}

      {load.state === 'ok' && load.result.skipped > 0 && <p className="muted small">{load.result.skipped} incomplete entries skipped.</p>}

      {!sample && markets.length > 0 && bots.all.size > 0 && (
        <details className="details">
          <summary>House bots (run by us, not users)</summary>
          <ul className="bot-list small">
            {[...bots.all.values()].map((b) => (
              <li key={b.address}>
                <Trader address={b.address} bots={bots.all} />{' '}
                <span className="muted">
                  {b.label}
                  {b.strategy ? `: ${b.strategy}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {load.state === 'ok' && load.result.file?.generatedAt && !sample && (
        <p className="muted small">Updated {new Date(load.result.file.generatedAt).toUTCString()}</p>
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
      ? `This ${unit} had no trades, so its mark is just the starting odds. There is no forecast to score yet.`
      : `None of these ${list.length} ${unit}s had a trade, so their marks are just the starting odds. There is no forecast to score yet.`;
  const s = summarise(traded)!;
  return `The forecast (weekend trades so far are our house bots) was closer to the real price than ${list[0]?.oracle === 'synthetic' ? 'the start price' : 'Friday’s close'} in ${s.crowdCloser} of ${s.count} ${unit}${s.count === 1 ? '' : 's'} that had trades. Its average miss was ${absPct(s.crowdMae)}, against ${absPct(s.fridayMae)}.${quietText}`;
}

function ScoreSection({
  list,
  kind,
  sample,
  bots,
}: {
  list: ScoreboardMarket[];
  kind: Kind;
  sample: boolean;
  /** Labelled bots per contract ID: trader counts on those contracts may include them. */
  bots?: Map<string, Map<string, BotInfo>>;
}) {
  const traded = list.filter((m) => m.trades > 0);
  const s = summarise(traded);
  const practice = kind === 'practice';
  const ref = practice ? 'Start price' : 'Friday close';
  return (
    <section className="section" aria-label={KIND_LABEL[kind]}>
      <div className="stat-grid">
        <div className="card stat stat-card">
          <span className="stat-label">Markets settled</span>
          <span className="stat-value">{list.length}</span>
          <span className="stat-sub">{traded.length} with trades</span>
        </div>
        <div className="card stat stat-card">
          <span className="stat-label">Forecast beat &ldquo;no change&rdquo;</span>
          <span className="stat-value">{s ? `${Math.round((s.crowdCloser / s.count) * 100)}%` : '–'}</span>
          <span className="stat-sub">{s ? `${s.crowdCloser} of ${s.count} traded markets` : 'No trades yet'}</span>
        </div>
        <div className="card stat stat-card">
          <span className="stat-label">Avg forecast miss</span>
          <span className="stat-value">{s ? absPct(s.crowdMae) : '–'}</span>
          <span className="stat-sub">{s ? `vs ${absPct(s.fridayMae)} for no change` : 'No trades yet'}</span>
        </div>
      </div>
      {kind === 'replay' && <p className="muted small">Replays reopen a past weekend, so traders could know the answer.</p>}
      {practice && <p className="muted small">Fake prices: shows how scoring works, not forecasting skill.</p>}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Market</th>
              <th scope="col">Date</th>
              <th scope="col" className="r">
                Forecast miss
              </th>
              <th scope="col" className="r">
                No-change miss
              </th>
              <th scope="col" className="r" title="The chance the market gave the winning range when trading closed">
                Winner chance
              </th>
              <th scope="col" className="r">
                Trades
              </th>
              <th scope="col">
                <span className="sr-only">Proof</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((m) => {
              const crowd = Math.abs(m.crowdErrorBps);
              const fri = Math.abs(m.fridayErrorBps);
              const quiet = m.trades === 0;
              const mayBots = !sample && !!m.traders && !!m.contractId && !!bots?.get(m.contractId)?.size;
              return (
                <tr key={`${m.contractId ?? ''}:${m.marketId}`}>
                  <th scope="row">
                    <span className="score-cell-name">
                      <Avatar symbol={m.symbol} size="sm" />
                      {displayName(m.symbol)}
                    </span>
                  </th>
                  <td className="muted">{dayLabel(m.weekend)}</td>
                  <td className={`r ${!quiet && crowd < fri ? 'score-better' : ''}`}>{quiet ? <span className="muted">–</span> : absPct(crowd)}</td>
                  <td className="r">{absPct(fri)}</td>
                  <td className="r">{(m.winnerFinalOdds * 100).toFixed(1)}%</td>
                  <td className="r" title={mayBots ? 'May include trades by our house bots (test accounts we run, not users)' : undefined}>
                    {m.trades}
                    {mayBots ? '*' : ''}
                  </td>
                  <td>
                    {m.settleTx && !sample ? (
                      <a href={txUrl(m.settleTx)} target="_blank" rel="noreferrer" aria-label={`Settlement transaction for ${displayName(m.symbol)} ${m.weekend}`}>
                        <Icon name="external" size={16} />
                      </a>
                    ) : m.contractId && !sample ? (
                      <a href={contractUrl(m.contractId)} target="_blank" rel="noreferrer" aria-label="Contract">
                        <Icon name="external" size={16} />
                      </a>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Miss = distance from the real {practice ? 'final' : 'opening'} price. No change = {ref}. Smaller is better.
      </p>
      {kind !== 'practice' && !sample && <PythCredit what="Opening prices" real />}
    </section>
  );
}
