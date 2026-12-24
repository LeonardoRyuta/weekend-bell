import '../styles/developers.css';
import { useEffect, useState } from 'react';
import { useApp, useNow } from '../state';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';
import { PythCredit } from '../components/PythCredit';
import { displayName } from '../copy';
import { contractUrl, shortAddr, txUrl, usd } from '../lib/format';
import { markAge } from '../lib/markAge';
import { cliLine, markInfo, MOVE_BPS, rustSnippet, withLastVerified, type MarkInfo } from '../lib/markInfo';
import { DEPLOYMENT_FILES, loadDeployments } from '../lib/client';
import { localTime } from '../lib/rolling';
import { nyDate } from '../lib/format';
import type { Deployments, OracleView } from '../lib/types';
import type { ScoreboardMarket } from '../scoreboard/schema';
import { useLiveClient } from '../lib/useLiveClient';
import { useLiveStatus } from '../lib/useLiveStatus';
import { isFresh, statusWords } from '../lib/liveStatus';
import { liveResults, useScoreboard } from '../lib/useScoreboard';
import { LIVE_SYMBOLS, pickMarks } from '../marks/band';
import { GUARD_README_URL, LENDER_BORROW_TX, LENDER_ID, ORACLE_DOC_URL, REPO_URL, guardIdOf } from '../marks/onchain';
import { summarize, summaryText, verdict } from '../scoreboard/summary';
import { GRADER_README_URL } from '../lib/grader';
import { GraderCard } from '../scoreboard/GraderCard';
import type { WeekendBellClient } from '../lib/types';

const INTEGRATE_URL = `${REPO_URL}/blob/main/docs/INTEGRATE.md`;
const LENDER_DEPOSIT_TX = 'fc5fa18d0f27dc7437cf606cdb9d9e7bb27b761d23a8b6194e3d9ef58e57168d';
const SET_MARK_ORACLE_TX = '5de98e1041371b4bc5772069127aa5acd552cec60fab805810cba0c9f0ba6500';

interface MarkCostReader {
  markCost(id: number, moveBps: number): Promise<{ cost: bigint } | null>;
}
const canMarkCost = (c: unknown): c is MarkCostReader => typeof (c as MarkCostReader | null)?.markCost === 'function';

/**
 * One MarkInfo per live symbol, re-read every 20 s (not while the tab is hidden). A stock with no
 * price on this contract yet shows the previous contract's last verified open.
 */
function useMarks(live: WeekendBellClient | null, previous: WeekendBellClient | null, scores: ScoreboardMarket[] | null, symbols: string[]): MarkInfo[] | null {
  const [infos, setInfos] = useState<MarkInfo[] | null>(null);
  const key = symbols.join(',');
  useEffect(() => {
    if (!live) return;
    let alive = true;
    const load = async () => {
      const snaps = await live.listMarkets();
      const picks = pickMarks(snaps, symbols);
      const out = await Promise.all(
        picks.map(async (p) => {
          const snap = p.open ?? p.settled;
          const view = await live.oracle(p.symbol).catch(() => null);
          let cost: { up: bigint | null; down: bigint | null } | null = null;
          if (p.open && canMarkCost(live)) {
            const [up, down] = await Promise.all([live.markCost(p.open.market.id, MOVE_BPS), live.markCost(p.open.market.id, -MOVE_BPS)]);
            if (up || down) cost = { up: up?.cost ?? null, down: down?.cost ?? null };
          }
          return markInfo(p.symbol, snap, view, cost);
        }),
      );
      const prevSnaps = previous && out.some((i) => i.price === null) ? await previous.listMarkets().catch(() => []) : [];
      const tx = (c: string, id: number) => scores?.find((x) => x.marketId === id && (!x.contractId || x.contractId === c))?.settleTx ?? null;
      if (alive) setInfos(previous ? withLastVerified(out, { contractId: previous.contractId, snaps: prevSnaps }, tx) : out);
    };
    void load().catch(() => alive && setInfos((x) => x ?? []));
    const t = setInterval(() => document.visibilityState !== 'hidden' && void load().catch(() => undefined), 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, previous, scores, key]);
  return infos;
}

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
      aria-label={`Copy ${label}`}
    >
      <Icon name={done ? 'check' : 'copy'} size={14} />
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

export function DevelopersPage() {
  const { client } = useApp();
  const now = useNow(5000);
  const { live, previous, deployments, ready } = useLiveClient();
  const status = useLiveStatus();
  const { markets: scores } = useScoreboard();
  const mock = client.mode === 'mock';
  const symbols = mock ? [] : (deployments?.symbols?.map((s) => s.symbol) ?? LIVE_SYMBOLS);
  const infos = useMarks(live, mock ? null : previous, mock ? [] : scores, symbols);
  const contractId = live?.contractId ?? '';
  const guard = guardIdOf(deployments ?? undefined);
  const first = infos?.[0]?.symbol ?? 'TSLA';
  const statusLine = status && isFresh(status, now) ? statusWords(status) : null;

  useEffect(() => {
    if (!window.location.hash.includes('to=track')) return;
    const t = setTimeout(() => document.getElementById('track')?.scrollIntoView({ behavior: 'smooth' }), 300);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="page dev">
      <header className="page-head">
        <div>
          <h1 className="page-title">For developers</h1>
          <p className="page-sub">
            One price per stock on Stellar testnet, readable by any contract through the standard SEP-40 price feed. While stocks are closed it
            is the market&rsquo;s forecast of the next open, with a likely range and a cost to move it. After the open it is the verified open.
          </p>
          <p className="page-sub">
            24/7 feeds tell you where tokens traded. Weekend Bell also tells you what it costs to fake, and grades itself at Monday&rsquo;s open:
            one more source a guard or a 24/7 feed can be checked against.
          </p>
        </div>
        <a className="btn btn-secondary btn-sm" href={INTEGRATE_URL} target="_blank" rel="noreferrer">
          Integration guide <Icon name="external" size={14} />
        </a>
      </header>

      {mock && <p className="notice small">Offline demo: these tiles are simulated in your browser. The contract links below are the real testnet ones.</p>}

      <nav className="dev-try" aria-label="Test it like a lender">
        <a className="card dev-try-card" href="#/lab">
          <Icon name="shield" />
          <span>
            <strong>Lender lab</strong>
            <span className="muted small">What 318 past weekends would have cost a lender, with and without the guard</span>
          </span>
          <Icon name="arrowRight" size={16} />
        </a>
        <a className="card dev-try-card" href="#/fake">
          <Icon name="target" />
          <span>
            <strong>Try to fake it</strong>
            <span className="muted small">Pick a push, see its cost on the contract and what the guard lets through</span>
          </span>
          <Icon name="arrowRight" size={16} />
        </a>
        <a className="card dev-try-card" href="#/verify">
          <Icon name="check" />
          <span>
            <strong>Verify it yourself</strong>
            <span className="muted small">Every claim in the README, read now from testnet, with its transaction</span>
          </span>
          <Icon name="arrowRight" size={16} />
        </a>
      </nav>

      <section aria-labelledby="tiles-h">
        <h2 id="tiles-h" className="section-title">
          Prices now
        </h2>
        <div className="dev-tiles">
          {!ready || (live && !infos)
            ? [0, 1, 2].map((i) => (
                <div key={i} className="card dev-tile" aria-hidden="true">
                  <span className="skeleton" style={{ height: 18, width: '40%' }} />
                  <span className="skeleton" style={{ height: 32, width: '60%' }} />
                  <span className="skeleton" style={{ height: 60 }} />
                </div>
              ))
            : (infos ?? []).map((i) => <Tile key={i.symbol} i={i} now={now} status={statusLine} keyOk={status?.keyOk ?? null} />)}
          {ready && !live && <p className="muted">The live deployment file is missing, so there are no prices to show.</p>}
        </div>
        <PythCredit what="Reference and opening prices" real={!mock} />
        {!mock && <PracticeFeed now={now} />}
      </section>

      <section className="card dev-sec" aria-labelledby="read-h">
        <h2 id="read-h" className="section-title">
          Read it
        </h2>
        <p className="muted">
          Contract{' '}
          {contractId ? (
            <a href={contractUrl(contractId)} target="_blank" rel="noreferrer" className="mono">
              {shortAddr(contractId)}
            </a>
          ) : (
            '…'
          )}
          {contractId && <Copy text={contractId} label="contract id" />} · method <code>lastprice(Asset)</code> · <code>decimals()</code> = 7 ·
          timestamp = last trade or the verified open
        </p>
        <div className="dev-code">
          <div className="dev-code-head">
            <span>Stellar CLI</span>
            <Copy text={cliLine(contractId || 'C…', first)} label="CLI command" />
          </div>
          <pre className="code">
            <code>{cliLine(contractId || 'C…', first)}</code>
          </pre>
        </div>
        <div className="dev-code">
          <div className="dev-code-head">
            <span>Rust (Soroban)</span>
            <Copy text={rustSnippet(contractId || 'C…', first)} label="Rust snippet" />
          </div>
          <pre className="code">
            <code>{rustSnippet(contractId || 'C…', first)}</code>
          </pre>
        </div>
        <p className="small">
          <a href={ORACLE_DOC_URL} target="_blank" rel="noreferrer">
            How the price is made and settled <Icon name="external" size={12} />
          </a>
        </p>
      </section>

      <section className="card dev-sec" aria-labelledby="used-h">
        <h2 id="used-h" className="section-title">
          Used by
        </h2>
        <ul className="dev-used">
          <li>
            <strong>Weekend Guard</strong> <span className="muted">(a SEP-40 oracle for lenders)</span>: reads the forecast while stocks are closed,
            refuses stale prices and caps each move at 3% per 5 minutes.{' '}
            <a href={contractUrl(guard)} target="_blank" rel="noreferrer">
              {shortAddr(guard)}
            </a>{' '}
            ·{' '}
            <a href={GUARD_README_URL} target="_blank" rel="noreferrer">
              README
            </a>{' '}
            ·{' '}
            <a href={txUrl(SET_MARK_ORACLE_TX)} target="_blank" rel="noreferrer">
              pointed at this contract (tx)
            </a>
          </li>
          <li>
            <strong>Demo lender</strong> <span className="muted">(50% loan-to-value on test TSLA)</span>: values collateral at the guard&rsquo;s price.{' '}
            <a href={contractUrl(LENDER_ID)} target="_blank" rel="noreferrer">
              {shortAddr(LENDER_ID)}
            </a>{' '}
            ·{' '}
            <a href={txUrl(LENDER_DEPOSIT_TX)} target="_blank" rel="noreferrer">
              deposit (tx)
            </a>{' '}
            ·{' '}
            <a href={txUrl(LENDER_BORROW_TX)} target="_blank" rel="noreferrer">
              borrow (tx)
            </a>
          </li>
        </ul>
        <p className="muted small">Practice rounds publish to a separate sandbox contract that no lender reads.</p>
      </section>

      <TrackRecord />
      {client.mode !== 'mock' && <GraderCard />}
    </div>
  );
}

function Tile({ i, now, status, keyOk }: { i: MarkInfo; now: number; status: string | null; keyOk: boolean | null }) {
  const name = displayName(i.symbol);
  const kindText = i.previous ? 'Last verified open' : i.kind === 'forecast' ? 'Forecast of the next open' : i.kind === 'verified-open' ? 'Verified open' : 'No price yet';
  const state = i.previous ? 'No market open yet on this contract' : status ?? (keyOk === false ? 'Paused: no settlement key' : i.kind === 'forecast' ? (i.closeAt && now < i.closeAt ? 'Trading' : 'Waiting for the open') : i.kind === 'verified-open' ? 'Settled' : 'Closed');
  const pct = (x: number | null) => (x !== null && i.ref ? `${x >= i.ref ? '+' : '−'}${Math.abs(((x - i.ref) / i.ref) * 100).toFixed(2)}%` : '');
  return (
    <article className="card dev-tile">
      <header className="dev-tile-head">
        <Avatar symbol={i.symbol} size="sm" />
        <h3 className="dev-tile-name">
          {name} {name !== i.symbol && <span className="muted small">{i.symbol}</span>}
        </h3>
        <span className={`pill ${i.kind === 'forecast' ? 'pill-brand' : i.kind === 'verified-open' ? 'pill-live' : 'pill-muted'}`}>{kindText}</span>
      </header>
      <p className="dev-tile-price num">
        {i.price !== null ? usd(i.price) : '–'} {i.kind === 'forecast' && i.price !== null && <span className="muted small">{pct(i.price)} vs ref</span>}
      </p>
      <dl className="dev-rows">
        <div>
          <dt>Reference (Friday close)</dt>
          <dd className="num">{i.ref !== null ? usd(i.ref) : '–'}</dd>
        </div>
        {i.kind === 'forecast' && (
          <>
            <div>
              <dt>Likely range (p10–p90)</dt>
              <dd className="num">{i.p10 !== null && i.p90 !== null ? `${usd(i.p10)} – ${usd(i.p90)}` : '–'}</dd>
            </div>
            <div>
              <dt title="The cheapest buy that pushes the forecast this far. Whoever does it loses money if the open doesn't follow.">
                Cost to move ±1% <span className="muted">({i.costSource === 'contract' ? 'mark_cost' : 'estimate'})</span>
              </dt>
              <dd className="num">
                {i.costUp !== null ? usd(i.costUp) : 'out of reach'} / {i.costDown !== null ? usd(i.costDown) : 'out of reach'}
              </dd>
            </div>
          </>
        )}
        {i.previous ? (
          <div>
            <dt>Opened</dt>
            <dd>
              {i.openAt ? nyDate(new Date(i.openAt), { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) + ' ET' : '–'}
              {i.previous.settleTx && (
                <>
                  {' · '}
                  <a href={txUrl(i.previous.settleTx)} target="_blank" rel="noreferrer">
                    settle tx <Icon name="external" size={12} />
                  </a>
                </>
              )}
            </dd>
          </div>
        ) : (
          <div>
            <dt>Updated</dt>
            <dd>{i.ts ? markAge(i.ts * 1000, now).text : '–'}</dd>
          </div>
        )}
        <div>
          <dt>Status</dt>
          <dd>{state}</dd>
        </div>
      </dl>
      {i.previous && <p className="muted small">From the previous contract (weekend 1). lastprice on this contract returns nothing until its next weekend market opens.</p>}
    </article>
  );
}

interface PracticeRow {
  symbol: string;
  label: string;
  view: OracleView | null;
}

/** The practice sandbox's lastprice per symbol, read every 20 s: clearly a test feed, never Pyth. */
function usePracticeFeed(): { d: Deployments | null; rows: PracticeRow[] | null } {
  const { client } = useApp();
  const [v, setV] = useState<{ d: Deployments | null; rows: PracticeRow[] | null }>({ d: null, rows: null });
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setInterval> | undefined;
    void (async () => {
      const d = client.deployments?.rolling ? client.deployments : await loadDeployments(DEPLOYMENT_FILES.sandbox);
      if (!d) return alive && setV({ d: null, rows: [] });
      const { StellarClient } = await import('../lib/contract');
      const sb = client.contractId === d.contractId ? client : new StellarClient(d);
      const syms = d.symbols ?? [];
      const load = async () => {
        const rows = await Promise.all(syms.map(async (s) => ({ symbol: s.symbol, label: typeof s.label === 'string' ? s.label : s.symbol, view: await sb.oracle(s.symbol).catch(() => null) })));
        if (alive) setV({ d, rows });
      };
      await load();
      t = setInterval(() => document.visibilityState !== 'hidden' && void load(), 20_000);
    })();
    return () => {
      alive = false;
      if (t) clearInterval(t);
    };
  }, [client]);
  return v;
}

function PracticeFeed({ now }: { now: number }) {
  const { d, rows } = usePracticeFeed();
  if (rows !== null && rows.length === 0) return null;
  return (
    <article className="card dev-practice" aria-labelledby="practice-feed-h">
      <header className="dev-tile-head">
        <h3 id="practice-feed-h" className="dev-tile-name">
          Practice feed (live now)
        </h3>
        <span className="pill pill-practice">Practice · test key</span>
      </header>
      <p className="muted small">
        The same <code>lastprice</code> call on the practice sandbox{' '}
        {d && (
          <a href={contractUrl(d.contractId)} target="_blank" rel="noreferrer" className="mono">
            {shortAddr(d.contractId)}
          </a>
        )}
        : Hyperliquid perp prices, signed by our test key, in 30-minute rounds. For trying the call now; no lender reads it, and it is not Pyth.
      </p>
      <dl className="dev-rows">
        {(rows ?? [{ symbol: '…', label: 'Loading', view: null }]).map((r) => {
          const price = r.view?.price != null ? Number(r.view.price) / 10 ** r.view.decimals : null;
          const ts = r.view?.timestamp != null && r.view.timestamp > 0n ? Number(r.view.timestamp) * 1000 : null;
          return (
            <div key={r.symbol}>
              <dt>{r.label}</dt>
              <dd className="num">
                {rows === null ? <span className="skeleton" style={{ display: 'inline-block', width: 90, height: 14 }} /> : price !== null ? usd(price) : 'between rounds'}
                {ts && <span className="muted small"> · {markAge(ts, now).text} ({localTime(ts)})</span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </article>
  );
}

function TrackRecord() {
  const { markets, sample } = useScoreboard();
  const rows = markets ? (sample ? markets : liveResults(markets)) : null;
  const summary = rows ? summarize(rows) : null;
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return (
    <section id="track" className="card dev-sec" aria-labelledby="track-h">
      <h2 id="track-h" className="section-title">
        Track record
      </h2>
      <p className="muted">
        The rule, fixed before weekend 2: for each stock, compare |forecast at trading close − actual open| with |Friday close − actual open|. The
        smaller miss wins. We report every market and the sample size; there is no accuracy percentage.
        {sample && ' Offline demo: invented example data.'}
      </p>
      <p className="small">
        Grade any settled market yourself: <code>npm run grade</code>{' '}
        <a href={GRADER_README_URL} target="_blank" rel="noreferrer">
          (on-chain grader, no admin)
        </a>
      </p>
      {rows === null ? (
        <span className="skeleton" style={{ height: 80 }} />
      ) : rows.length === 0 ? (
        <p className="muted">No settled weekend yet.</p>
      ) : (
        <>
          <p>
            {summary && summary.counted > 0 ? (
              <>
                <strong>
                  Forecast closer in {summary.wins} of {summary.counted}
                </strong>{' '}
                <span className="muted">{summaryText(summary).replace(/^So far: forecast closer in \d+ of \d+ /, '')}</span>
              </>
            ) : (
              summary && <strong>{summaryText(summary)}</strong>
            )}
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Weekend of</th>
                  <th>Stock</th>
                  <th className="num">Forecast miss</th>
                  <th className="num">Friday close miss</th>
                  <th>Closer</th>
                  <th className="num">Trades</th>
                  <th>Settled</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const v = verdict(r);
                  return (
                    <tr key={`${r.contractId ?? ''}${r.marketId}`}>
                      <td>{day(r.weekend)}</td>
                      <td>{displayName(r.symbol)}</td>
                      <td className="num">{(Math.abs(r.crowdErrorBps) / 100).toFixed(2)}%</td>
                      <td className="num">{(Math.abs(r.fridayErrorBps) / 100).toFixed(2)}%</td>
                      <td>{v === 'forecast' ? 'Forecast' : v === 'friday' ? 'Friday close' : 'Tie'}</td>
                      <td className="num">{r.trades}</td>
                      <td>
                        {r.settleTx ? (
                          <a href={txUrl(r.settleTx)} target="_blank" rel="noreferrer">
                            tx <Icon name="external" size={12} />
                          </a>
                        ) : (
                          '–'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">Weekend markets with no trades keep their starting guess, so their forecast says little. All weekend trades so far come from our house bots (test accounts we run, labelled).</p>
        </>
      )}
      {!sample && <PythCredit what="Opening prices" real />}
    </section>
  );
}
