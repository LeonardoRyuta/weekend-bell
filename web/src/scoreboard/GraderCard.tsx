// "Graded on chain" (For developers / #/scoreboard, under Track record): the forecast's report card as the admin-less wb_grader contract stores it.
// Read-only simulations on the live deployment's RPC (lib/contract.ts); nothing to sign.

import { useEffect, useState } from 'react';
import { useLiveClient } from '../lib/useLiveClient';
import { GRADER_README_URL, bpsPct, canGrade, gradeTxsOf, gradeVerdict, graderIdOf, graderSentence, loadGrader, withGradeTxs, type GraderReport } from '../lib/grader';
import { contractUrl, txUrl } from '../lib/format';
import { displayName } from '../copy';
import { Avatar } from '../components/ui/Avatar';
import { Icon } from '../components/ui/Icon';

export type GraderLoad = { state: 'loading' } | { state: 'error' } | { state: 'ok'; report: GraderReport };

const loads = new Map<string, Promise<GraderReport>>();

/** The grader's report, read once per page load. `null`: nothing to read (offline demo). */
export function useGrader(): { load: GraderLoad; graderId: string } | null {
  const { live, deployments, ready } = useLiveClient();
  const graderId = graderIdOf(deployments);
  const [load, setLoad] = useState<GraderLoad>({ state: 'loading' });
  const reader = canGrade(live) ? live : null;
  useEffect(() => {
    if (!reader) {
      if (ready) setLoad({ state: 'error' });
      return;
    }
    let alive = true;
    const txs = gradeTxsOf(deployments);
    let p = loads.get(graderId);
    if (!p) {
      p = loadGrader(reader, graderId, txs);
      loads.set(graderId, p);
      p.catch(() => loads.delete(graderId)); // retry on the next visit
    }
    p.then(
      (report) => {
        if (!alive) return;
        setLoad({ state: 'ok', report });
        // Then fill in grade transactions from events (no-op when all are known).
        void withGradeTxs(reader, report).then((r) => {
          if (!alive || r === report) return;
          loads.set(graderId, Promise.resolve(r));
          setLoad({ state: 'ok', report: r });
        });
      },
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [reader, graderId, deployments, ready]);
  if (ready && live && !reader) return null; // offline demo: no grader
  return { load, graderId };
}

const fridayLabel = (ms: number) =>
  new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/New_York' });

/** The card, from loaded state (render-tested in grader.render.test.ts). */
export function GraderCardView({ load, graderId }: { load: GraderLoad; graderId: string }) {
  const rec = load.state === 'ok' ? load.report.record : null;
  const grades = load.state === 'ok' ? load.report.grades : [];
  return (
    <section id="graded" className="card dev-sec grader" aria-labelledby="grader-h">
      <header className="grader-head">
        <div>
          <h2 id="grader-h" className="section-title">
            Graded on chain
          </h2>
          <p className="muted small">A contract with no admin grades each settled market against Monday&rsquo;s open. Anyone can run it.</p>
        </div>
        <a className="btn-text small" href={contractUrl(graderId)} target="_blank" rel="noreferrer">
          Grader contract <Icon name="external" size={12} />
        </a>
      </header>

      {load.state === 'loading' && <span className="skeleton" style={{ height: 56 }} aria-busy="true" />}
      {load.state === 'error' && (
        <p className="muted small">
          Couldn&rsquo;t read the grader right now. Check it on{' '}
          <a href={contractUrl(graderId)} target="_blank" rel="noreferrer">
            stellar.expert
          </a>{' '}
          or run <code>npm run grade -- --read</code>.
        </p>
      )}
      {rec && (
        <>
          <dl className="grader-stats">
            <div>
              <dt>Graded</dt>
              <dd className="num">{rec.graded}</dd>
            </div>
            <div>
              <dt>Scored</dt>
              <dd className="num">{rec.scored}</dd>
            </div>
            <div>
              <dt>Beat Friday&rsquo;s close</dt>
              <dd className="num">{rec.scored ? `${rec.wins} of ${rec.scored}` : '–'}</dd>
            </div>
            <div>
              <dt>Avg miss</dt>
              <dd className="num">{rec.scored ? `${bpsPct(rec.meanForecastErrBps)} vs ${bpsPct(rec.meanCloseErrBps)}` : '–'}</dd>
            </div>
          </dl>
          <p className="small">{graderSentence(rec)}</p>
          {grades.length > 0 && (
            <ul className="grader-rows">
              {grades.map((g) => (
                <li key={`${g.bell}:${g.marketId}`} className="grader-row">
                  <Avatar symbol={g.symbol} size="sm" />
                  <span className="grader-name">{displayName(g.symbol)}</span>
                  <span className="muted small">Weekend of {fridayLabel(g.refMs)}</span>
                  <span className={`grader-verdict small ${g.scored ? (g.beatClose ? 'score-better' : '') : 'muted'}`}>
                    {gradeVerdict(g)}
                    {g.scored && (
                      <span className="muted">
                        {' '}
                        ({bpsPct(g.forecastErrBps)} vs {bpsPct(g.closeErrBps)})
                      </span>
                    )}
                  </span>
                  <a
                    href={g.tx ? txUrl(g.tx) : contractUrl(graderId)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={g.tx ? `Grade transaction for ${displayName(g.symbol)}` : 'Grader contract'}
                    title={g.tx ? 'Grade transaction' : 'Grader contract'}
                  >
                    <Icon name="external" size={14} />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {rec.scored > 0 && (
            <p className="muted small">Weekend trades so far come from our house bots alice, bob and carol (test accounts we run, not users).</p>
          )}
        </>
      )}
      <p className="muted small">
        Miss = distance from Monday&rsquo;s open, as a share of Friday&rsquo;s close. A market that never traded is graded but not scored.{' '}
        <a href={GRADER_README_URL} target="_blank" rel="noreferrer">
          How grading works
        </a>
      </p>
    </section>
  );
}

/** The on-chain report card (For developers, under Track record); hidden in the offline demo. */
export function GraderCard() {
  const g = useGrader();
  return g ? <GraderCardView load={g.load} graderId={g.graderId} /> : null;
}
