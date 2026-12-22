import { Avatar } from '../components/ui/Avatar';
import { PythCredit } from '../components/PythCredit';
import { displayName } from '../copy';
import { liveResults, useScoreboard } from '../lib/useScoreboard';
import type { ScoreboardMarket } from '../scoreboard/schema';

const missPct = (bps: number) => `${(Math.abs(bps) / 100).toFixed(2)}%`;
const day = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

/** The fixed scoring rule: |forecast − open| against |Friday close − open|, in % of the open. */
export function verdict(m: Pick<ScoreboardMarket, 'crowdErrorBps' | 'fridayErrorBps'>): 'forecast' | 'friday' | 'tie' {
  const a = Math.abs(m.crowdErrorBps);
  const b = Math.abs(m.fridayErrorBps);
  if (Math.abs(a - b) < 0.5) return 'tie';
  return a < b ? 'forecast' : 'friday';
}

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
  const weekends = new Set(all.map((m) => m.weekend)).size;
  const wins = all.filter((m) => verdict(m) === 'forecast').length;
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
        {rows.map((m) => {
          const v = verdict(m);
          return (
            <li key={`${m.contractId ?? ''}${m.marketId}`} className="proof-row">
              <span className="proof-name">
                <Avatar symbol={m.symbol} size="sm" />
                {displayName(m.symbol)}
              </span>
              <span className="proof-cell">
                <span className="muted small">Our forecast</span>
                <span className={`num ${v === 'forecast' ? 'up' : ''}`}>off {missPct(m.crowdErrorBps)}</span>
              </span>
              <span className="proof-cell">
                <span className="muted small">Friday close</span>
                <span className={`num ${v === 'friday' ? 'up' : ''}`}>off {missPct(m.fridayErrorBps)}</span>
              </span>
              <span className="proof-cell proof-note muted small">{m.trades === 0 ? 'No trades: forecast was the starting guess' : `${m.trades} trades`}</span>
            </li>
          );
        })}
      </ul>
      <footer className="proof-foot">
        <span className="muted small">
          So far: forecast closer in {wins} of {all.length} (n = {all.length} {all.length === 1 ? 'market' : 'markets'}, {weekends} {weekends === 1 ? 'weekend' : 'weekends'}).
        </span>
        <a className="btn-text small" href="#/developers?to=track">
          Track record ›
        </a>
      </footer>
      {!sample && <PythCredit what="Opening prices" real />}
    </section>
  );
}
