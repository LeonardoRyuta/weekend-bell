import { Avatar } from '../components/ui/Avatar';
import { PythCredit } from '../components/PythCredit';
import { displayName } from '../copy';
import { liveResults, useScoreboard } from '../lib/useScoreboard';
import { summarize, summaryText, verdict } from '../scoreboard/summary';
import type { ScoreboardMarket } from '../scoreboard/schema';

const missPct = (bps: number) => `${(Math.abs(bps) / 100).toFixed(2)}%`;
const day = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

export { verdict };

/**
 * "Last weekend": per stock, how far our forecast and Friday's close each were from the actual open,
 * with the sample size. Misses only (no prices), from scoreboard.json.
 */
export function ProofStrip() {
  const { markets, sample } = useScoreboard();
  if (!markets) return null;
  const all = sample ? markets : liveResults(markets);
  if (!all.length) return null;
  const last = [...all].sort((a, b) => b.weekend.localeCompare(a.weekend))[0].weekend;
  const rows = all.filter((m) => m.weekend === last);
  const summary = summaryText(summarize(all));
  return (
    <section className="card proof" aria-labelledby="proof-h">
      <header className="proof-head">
        <div>
          <h2 id="proof-h" className="section-title">
            Last weekend ({day(last)})
          </h2>
          <p className="muted small">How far each guess was from the actual Monday open. Smaller is better.</p>
        </div>
        {sample && <span className="pill pill-practice">Example data</span>}
      </header>
      <ul className="proof-rows">
        {rows.map((m) => (
          <ProofRow key={`${m.contractId ?? ''}${m.marketId}`} m={m} />
        ))}
      </ul>
      <footer className="proof-foot">
        <span className="muted small">
          {summary}
        </span>
        <a className="btn-text small" href="#/developers?to=track">
          Track record ›
        </a>
      </footer>
      {!sample && <PythCredit what="Opening prices" real />}
    </section>
  );
}

/** One stock's result. With no trades there was no forecast (only the starting spread): "No trades", not scored. */
export function ProofRow({ m }: { m: ScoreboardMarket }) {
  const quiet = m.trades === 0;
  const v = quiet ? null : verdict(m);
  return (
    <li className={`proof-row${quiet ? ' proof-unscored' : ''}`}>
      <span className="proof-name">
        <Avatar symbol={m.symbol} size="sm" />
        {displayName(m.symbol)}
      </span>
      <span className="proof-cell">
        <span className="muted small">Forecast</span>
        {quiet ? <span className="muted">No trades</span> : <span className={`num ${v === 'forecast' ? 'up' : ''}`}>off {missPct(m.crowdErrorBps)}</span>}
      </span>
      <span className="proof-cell">
        <span className="muted small">Friday close</span>
        <span className={`num ${v === 'friday' ? 'up' : ''}`}>off {missPct(m.fridayErrorBps)}</span>
      </span>
      <span className="proof-cell proof-note muted small">{quiet ? 'Not scored' : `${m.trades} trades`}</span>
    </li>
  );
}
